'use strict';
// VideoAudioStudio: music clips from one image + one audio file, through the OpenRouter video API.
// Own SQLite file, own folders. Does not touch the legacy /api/videos relay: handle() returns false for
// anything it does not own, and the caller continues with the old code.
//
// Money rules (enforced here, not in the browser):
//  - a job row is committed BEFORE the provider is called;
//  - the provider is called at most once per job (atomic status gate);
//  - a timeout / 5xx / unreadable answer on submit becomes "uncertain" and is NEVER resent;
//  - nothing is submitted without a server-checked confirmation of the server's own estimate;
//  - an estimate above the cap is refused before a job exists.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const { DatabaseSync } = require('node:sqlite');

const OR = 'https://openrouter.ai/api/v1';
const DEFAULTS = {
  enabled: true,
  public_input_enabled: false,          // true only after the reverse-proxy exception for /api/videos/input/* exists
  public_base: '',                      // e.g. https://michael1986.com (https, public host)
  single_owner_id: '',                  // explicit opt-in: the one owner of all jobs (the gateway sends no user identity)
  require_gateway_token: true,          // a request counts as authenticated only with the server's gateway secret in X-MCP-Token
  trust_email_header: false,            // true only if the gateway itself sets (and overwrites) X-Forwarded-Email
  allowed_models: ['heygen/heygen-avatar-6-turbo', 'heygen/heygen-avatar-6'],
  default_model: 'heygen/heygen-avatar-6-turbo',
  default_resolution: '1080p',
  trial_default_seconds: 10,
  min_seconds: 2,
  max_seconds: 300,
  cap_trial_usd: 1,
  cap_full_usd: 20,
  max_active_jobs: 2,
  max_audio_bytes: 50 * 1024 * 1024,
  max_image_bytes: 10 * 1024 * 1024,
  upload_ttl_min: 24 * 60,
  quote_ttl_min: 30,
  input_link_ttl_min: 6 * 60,
  poll_max_min: 6 * 60,
  poll_every_ms: 15000,
  catalog_ttl_ms: 10 * 60 * 1000,
  submit_timeout_ms: 60000,
};
const ACTIVE = ['submitting', 'processing', 'saving'];
const TERMINAL = ['completed', 'failed', 'uncertain', 'cancelled', 'quote_expired'];
const MIME = { 'audio/mpeg': ['audio', 'mp3'], 'audio/mp3': ['audio', 'mp3'], 'audio/wav': ['audio', 'wav'], 'audio/x-wav': ['audio', 'wav'], 'audio/wave': ['audio', 'wav'], 'image/jpeg': ['image', 'jpg'], 'image/png': ['image', 'png'] };

const rid = (p, n) => p + crypto.randomBytes(n).toString('hex');
const cents = (x) => Math.ceil(x * 100 - 1e-9) / 100;
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);

function sniff(buf) { // magic bytes: do not trust the declared type
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WAVE') return 'wav';
  if (buf.length >= 3 && buf.toString('latin1', 0, 3) === 'ID3') return 'mp3';
  if (buf.length >= 2 && buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return 'mp3';
  return '';
}
function publicBaseOk(u) { // never hand the provider a local or private address
  let x; try { x = new URL(u); } catch (_) { return false; }
  if (x.protocol !== 'https:' || x.username || x.password || (x.pathname !== '/' && x.pathname !== '')) return false;
  const h = x.hostname.toLowerCase();
  if (h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.')) return false;
  if (/^[\d.]+$/.test(h) || h.includes(':') || h.startsWith('[')) return false; // raw IPv4 / IPv6
  return true;
}
function defaultRun(bin, args, timeout) {
  return new Promise((resolve, reject) => {
    execFile(bin, args, { timeout: timeout || 300000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
      if (err) reject(new Error(String(stderr || err.message).slice(-300))); else resolve(String(stdout || ''));
    });
  });
}
function loadConfig(file) { // a group/world-writable config is ignored: it could switch identity checks off
  if (!file) return {};
  let st; try { st = fs.statSync(file); } catch (_) { return {}; }
  if (st.mode & 0o022) throw new Error('video studio config must not be group/world writable: ' + file);
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

function create(deps) {
  const cfg = Object.assign({}, DEFAULTS, deps.config || {});
  const dir = deps.dataDir;
  const dirs = { up: path.join(dir, 'uploads'), clip: path.join(dir, 'clips'), out: path.join(dir, 'outputs') };
  for (const d of [dir, dirs.up, dirs.clip, dirs.out]) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const dbFile = deps.dbFile || path.join(dir, 'video-jobs.db');
  const db = new DatabaseSync(dbFile);
  try { fs.chmodSync(dbFile, 0o600); } catch (_) { /* best effort */ }
  const fetchFn = deps.fetch || globalThis.fetch;
  const run = deps.run || defaultRun;
  const now = deps.now || (() => Date.now());
  const push = deps.push || (async () => {});
  const apiKey = () => (typeof deps.apiKey === 'function' ? deps.apiKey() : deps.apiKey) || '';
  const auth = () => ({ Authorization: 'Bearer ' + apiKey() });

  db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
    CREATE TABLE IF NOT EXISTS uploads (id TEXT PRIMARY KEY, owner TEXT NOT NULL, kind TEXT NOT NULL, ext TEXT NOT NULL, bytes INTEGER NOT NULL,
      duration REAL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS jobs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, idem_key TEXT NOT NULL, req_hash TEXT NOT NULL, status TEXT NOT NULL,
      model TEXT NOT NULL, prompt TEXT NOT NULL, resolution TEXT NOT NULL, audio_upload TEXT NOT NULL, image_upload TEXT NOT NULL,
      start_s REAL NOT NULL, dur_s REAL NOT NULL, is_full INTEGER NOT NULL, clip_seconds REAL NOT NULL, unit_price REAL NOT NULL,
      est_cost REAL NOT NULL, cap REAL NOT NULL, confirmed_at INTEGER, submit_started_at INTEGER, provider_job_id TEXT, provider_status TEXT,
      progress INTEGER, actual_cost REAL, error TEXT, out_bytes INTEGER, tok_audio TEXT, tok_image TEXT, in_expires INTEGER, save_tries INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner, idem_key));
    CREATE INDEX IF NOT EXISTS jobs_owner ON jobs(owner, created_at);
    CREATE INDEX IF NOT EXISTS jobs_status ON jobs(status);`);
  const q = (sql) => db.prepare(sql);
  const getJob = (id) => q('SELECT * FROM jobs WHERE id=?').get(id);
  const setJob = (id, o) => {
    const k = Object.keys(o);
    q('UPDATE jobs SET ' + k.map((x) => x + '=?').join(',') + ',updated_at=? WHERE id=?').run(...k.map((x) => o[x]), now(), id);
  };
  const upFile = (u) => path.join(dirs.up, u.id + '.' + u.ext);
  const clipFile = (id) => path.join(dirs.clip, id + '.mp3');
  const outFile = (id) => path.join(dirs.out, id + '.mp4');
  const rm = (f) => { try { fs.unlinkSync(f); } catch (_) { /* already gone */ } };

  // ---------- identity ----------
  // Proof that a request came through the logged-in gateway: the same secret the /api/team write guard uses. The reverse
  // proxy adds it to /api/* only after its login check; a caller that reaches the port directly does not have it.
  // An identity header alone is never proof (anyone can type one). Fail closed when the secret is missing or short.
  const readToken = deps.readToken || (() => fs.readFileSync(process.env.MAI_API_WRITE_TOKEN_FILE || '/opt/michael-ai/api-write.token', 'utf8'));
  function viaGateway(req) {
    let tok = ''; try { tok = String(readToken() || '').trim(); } catch (_) { tok = ''; }
    if (tok.length < 32) return false;
    const A = Buffer.from(String((req.headers || {})['x-mcp-token'] || '')), B = Buffer.from(tok);
    return A.length === B.length && crypto.timingSafeEqual(A, B);
  }
  function ownerOf(req) {
    if (cfg.require_gateway_token && !viaGateway(req)) return null;
    const h = req.headers || {};
    const v = cfg.trust_email_header ? String(h['x-forwarded-email'] || h['x-auth-request-email'] || '').trim().toLowerCase() : '';
    if (v) return /^[a-z0-9._%+-]{1,64}@[a-z0-9.-]{1,80}$/.test(v) ? v : null;
    const s = String(cfg.single_owner_id || '').trim().toLowerCase();
    return /^[a-z0-9._@-]{3,80}$/.test(s) ? s : null;
  }

  // ---------- catalog and prices (always from the provider, never guessed) ----------
  let cat = null; // { at, raw, models }
  async function catalog() {
    if (cat && now() - cat.at < cfg.catalog_ttl_ms) return cat;
    try {
      const r = await fetchFn(OR + '/videos/models', { headers: auth(), signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const raw = await r.json();
      const models = {};
      for (const m of Array.isArray(raw.data) ? raw.data : []) {
        if (!m || !cfg.allowed_models.includes(m.id)) continue;
        const sk = Object.assign({}, ...(Array.isArray(m.pricing_skus) ? m.pricing_skus : [m.pricing_skus || {}]));
        const prices = {};
        for (const res of Array.isArray(m.supported_resolutions) ? m.supported_resolutions : []) {
          const p = Number(sk['duration_seconds_' + String(res).toLowerCase()]);
          if (Number.isFinite(p) && p > 0) prices[res] = p;
        }
        if (Object.keys(prices).length) models[m.id] = { id: m.id, name: m.name || m.id, prices };
      }
      cat = { at: now(), raw, models, stale: false };
    } catch (e) {
      if (!cat) throw new Error('catalog_unavailable');
      cat = Object.assign({}, cat, { stale: true }); // keep the old list for display; quoting refuses stale prices
    }
    return cat;
  }
  async function priceOf(model, resolution) {
    const c = await catalog();
    if (c.stale) throw new Error('catalog_unavailable');
    const m = c.models[model];
    if (!m) throw new Error('model_not_available');
    if (!(resolution in m.prices)) throw new Error('resolution_not_supported');
    return m.prices[resolution];
  }
  function studioInfo(c) {
    return {
      models: Object.values(c.models).map((m) => ({
        id: m.id, name: m.name, driven_by: 'audio', resolutions: Object.keys(m.prices), price_per_second_usd: m.prices,
        supports_aspect_ratio: false, min_seconds: cfg.min_seconds, max_seconds: cfg.max_seconds,
      })),
      defaults: { model: cfg.default_model, resolution: cfg.default_resolution, trial_seconds: cfg.trial_default_seconds },
      caps_usd: { trial: cfg.cap_trial_usd, full: cfg.cap_full_usd },
      limits: { audio_types: ['audio/mpeg', 'audio/wav'], image_types: ['image/jpeg', 'image/png'], max_audio_bytes: cfg.max_audio_bytes, max_image_bytes: cfg.max_image_bytes },
      generation_enabled: !!(cfg.enabled && cfg.public_input_enabled && publicBaseOk(cfg.public_base)),
      prices_fetched_at: new Date(c.at).toISOString(), prices_stale: !!c.stale,
    };
  }

  // ---------- views ----------
  function view(j) {
    const done = j.status === 'completed';
    return {
      id: j.id, status: j.status, model: j.model, resolution: j.resolution, prompt: j.prompt,
      audio_clip: { start_seconds: j.start_s, duration_seconds: j.clip_seconds, is_full: !!j.is_full },
      created_at: new Date(j.created_at).toISOString(), updated_at: new Date(j.updated_at).toISOString(),
      progress: j.progress == null ? null : j.progress, provider_status: j.provider_status || null,
      usage: { currency: 'USD', estimated_cost: j.est_cost, actual_cost: j.actual_cost == null ? null : j.actual_cost, actual_cost_verified: j.actual_cost != null, cap: j.cap },
      error: j.error || null,
      file_url: done ? '/api/videos/' + j.id + '/file' : null, file_bytes: done ? j.out_bytes : null,
      needs_confirmation: j.status === 'awaiting_confirmation',
    };
  }
  const J = (send, res, code, o) => { send(res, code, JSON.stringify(o)); return true; };
  const err = (send, res, code, e, extra) => J(send, res, code, Object.assign({ error: e }, extra || {}));

  // ---------- body readers ----------
  function readJson(req, max) {
    return new Promise((resolve, reject) => {
      let d = '', n = 0;
      const t = setTimeout(() => reject(new Error('body_timeout')), 20000);
      req.on('data', (c) => { n += c.length; if (n > max) { clearTimeout(t); reject(new Error('body_too_large')); } else d += c; });
      req.on('end', () => { clearTimeout(t); try { const o = JSON.parse(d || '{}'); resolve(o && typeof o === 'object' ? o : {}); } catch (_) { reject(new Error('bad_json')); } });
      req.on('error', (e) => { clearTimeout(t); reject(e); });
    });
  }
  function readText(req, max) {
    return new Promise((resolve, reject) => {
      let d = '';
      const t = setTimeout(() => reject(new Error('body_timeout')), 20000);
      req.on('data', (c) => { d += c; if (d.length > max) { clearTimeout(t); reject(new Error('body_too_large')); } });
      req.on('end', () => { clearTimeout(t); resolve(d); });
      req.on('error', (e) => { clearTimeout(t); reject(e); });
    });
  }
  function readToFile(req, file, max) { // streams to disk; over the limit the partial file is removed
    return new Promise((resolve, reject) => {
      const ws = fs.createWriteStream(file, { mode: 0o600 });
      let n = 0, dead = false, head = Buffer.alloc(0);
      let t = null;
      const fail = (e) => { // remove the partial file only after the stream has really closed (it may not even be open yet)
        if (dead) return; dead = true; clearTimeout(t);
        ws.once('close', () => { rm(file); reject(e); });
        ws.destroy();
      };
      t = setTimeout(() => fail(new Error('body_timeout')), 180000);
      req.on('data', (c) => {
        if (dead) return;
        n += c.length;
        if (n > max) return fail(new Error('body_too_large'));
        if (head.length < 16) head = Buffer.concat([head, c]).subarray(0, 16);
        ws.write(c);
      });
      req.on('end', () => { if (dead) return; clearTimeout(t); ws.end(() => resolve({ bytes: n, head })); });
      req.on('error', (e) => { clearTimeout(t); fail(e); });
      ws.on('error', (e) => { clearTimeout(t); fail(e); });
    });
  }

  // ---------- routes ----------
  async function upload(req, res, send, owner) {
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const m = MIME[ct];
    if (!m) return err(send, res, 415, 'unsupported_type', { allowed: Object.keys(MIME) });
    const [kind, ext] = m;
    const max = kind === 'audio' ? cfg.max_audio_bytes : cfg.max_image_bytes;
    if (Number(req.headers['content-length'] || 0) > max) return err(send, res, 413, 'file_too_large', { max_bytes: max });
    const id = rid('up_', 12);
    const u = { id, ext };
    let got;
    try { got = await readToFile(req, upFile(u), max); } catch (e) {
      return err(send, res, e.message === 'body_too_large' ? 413 : 400, e.message === 'body_too_large' ? 'file_too_large' : 'upload_failed', { max_bytes: max });
    }
    const real = sniff(got.head);
    if (!got.bytes || real !== ext) { rm(upFile(u)); return err(send, res, 415, 'content_does_not_match_type'); }
    let duration = null;
    if (kind === 'audio') {
      try { duration = parseFloat(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', upFile(u)], 30000)); } catch (_) { duration = NaN; }
      if (!Number.isFinite(duration) || duration <= 0) { rm(upFile(u)); return err(send, res, 422, 'audio_not_readable'); }
    }
    const t = now();
    q('INSERT INTO uploads (id,owner,kind,ext,bytes,duration,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?)').run(id, owner, kind, ext, got.bytes, duration, t, t + cfg.upload_ttl_min * 60000);
    return J(send, res, 201, { upload_id: id, kind, bytes: got.bytes, duration_seconds: duration, expires_at: new Date(t + cfg.upload_ttl_min * 60000).toISOString() });
  }

  async function createJob(d, res, send, owner) {
    const key = String(d.idempotency_key || '');
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) return err(send, res, 400, 'idempotency_key_required');
    const model = String(d.model || cfg.default_model);
    const resolution = String(d.resolution || cfg.default_resolution);
    const prompt = String(d.prompt || '').trim().slice(0, 1200);
    const ac = d.audio_clip && typeof d.audio_clip === 'object' ? d.audio_clip : {};
    const vi = d.visual_image && typeof d.visual_image === 'object' ? d.visual_image : {};
    const aId = String(ac.upload_id || ''), iId = String(vi.upload_id || '');
    const isFull = ac.is_full === true;
    const start = isFull ? 0 : (num(ac.start_seconds) == null ? 0 : ac.start_seconds);
    const want = isFull ? null : (num(ac.duration_seconds) == null ? cfg.trial_default_seconds : ac.duration_seconds);
    const reqHash = crypto.createHash('sha256').update(JSON.stringify([model, resolution, prompt, aId, iId, isFull, start, want])).digest('hex');

    const prev = q('SELECT * FROM jobs WHERE owner=? AND idem_key=?').get(owner, key);
    if (prev) { // same key: return the same job, never a second one
      if (prev.req_hash !== reqHash) return err(send, res, 409, 'idempotency_key_reused_with_different_request', { id: prev.id });
      return J(send, res, 200, Object.assign(view(prev), { idempotent_replay: true }));
    }
    if (!cfg.allowed_models.includes(model)) return err(send, res, 400, 'model_not_allowed', { allowed: cfg.allowed_models });
    if (!prompt) return err(send, res, 400, 'prompt_required');
    // only ids of this user's own uploads are accepted: no URLs and no paths ever come from the browser
    if (!/^up_[a-f0-9]{24}$/.test(aId) || !/^up_[a-f0-9]{24}$/.test(iId)) return err(send, res, 400, 'upload_ids_required');
    const a = q('SELECT * FROM uploads WHERE id=? AND owner=? AND kind=?').get(aId, owner, 'audio');
    const im = q('SELECT * FROM uploads WHERE id=? AND owner=? AND kind=?').get(iId, owner, 'image');
    if (!a || !im || a.expires_at < now() || im.expires_at < now() || !fs.existsSync(upFile(a)) || !fs.existsSync(upFile(im))) return err(send, res, 404, 'upload_not_found');
    if (start < 0 || start >= a.duration) return err(send, res, 422, 'start_out_of_range', { audio_seconds: a.duration });
    const dur = isFull ? a.duration : Math.min(want, a.duration - start);
    if (!(dur >= cfg.min_seconds)) return err(send, res, 422, 'clip_too_short', { min_seconds: cfg.min_seconds });
    if (dur > cfg.max_seconds + 0.05) return err(send, res, 422, 'clip_too_long', { max_seconds: cfg.max_seconds, requested_seconds: dur });

    let unit;
    try { unit = await priceOf(model, resolution); } catch (e) { return err(send, res, e.message === 'catalog_unavailable' ? 503 : 400, e.message); }
    const cap = isFull ? cfg.cap_full_usd : cfg.cap_trial_usd;
    const pre = cents(dur * unit);
    if (pre > cap) return err(send, res, 422, 'over_budget_cap', { estimated_cost: pre, cap, currency: 'USD' }); // refused before any file work

    const id = rid('vs_', 12);
    try { // the provider is billed by audio length, so the exact clip is cut here and measured again
      await run('ffmpeg', ['-y', '-v', 'error', '-ss', String(start), '-t', String(dur), '-i', upFile(a), '-vn', '-map_metadata', '-1', '-ac', '2', '-ar', '44100', '-c:a', 'libmp3lame', '-b:a', '192k', clipFile(id)], 300000);
    } catch (e) { rm(clipFile(id)); return err(send, res, 422, 'audio_cut_failed'); }
    let secs; try { secs = parseFloat(await run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', clipFile(id)], 30000)); } catch (_) { secs = NaN; }
    if (!Number.isFinite(secs) || secs <= 0) { rm(clipFile(id)); return err(send, res, 422, 'audio_cut_failed'); }
    if (secs > cfg.max_seconds + 1) { rm(clipFile(id)); return err(send, res, 422, 'clip_too_long', { max_seconds: cfg.max_seconds }); }
    const est = cents(secs * unit);
    if (est > cap) { rm(clipFile(id)); return err(send, res, 422, 'over_budget_cap', { estimated_cost: est, cap, currency: 'USD' }); }

    const t = now();
    try {
      q(`INSERT INTO jobs (id,owner,idem_key,req_hash,status,model,prompt,resolution,audio_upload,image_upload,start_s,dur_s,is_full,clip_seconds,unit_price,est_cost,cap,created_at,updated_at)
         VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, owner, key, reqHash, 'awaiting_confirmation', model, prompt, resolution, aId, iId, start, dur, isFull ? 1 : 0, secs, unit, est, cap, t, t);
    } catch (e) { // two identical requests raced: the UNIQUE(owner, idem_key) constraint lets only one in
      rm(clipFile(id));
      const w = q('SELECT * FROM jobs WHERE owner=? AND idem_key=?').get(owner, key);
      if (w) return w.req_hash === reqHash ? J(send, res, 200, Object.assign(view(w), { idempotent_replay: true })) : err(send, res, 409, 'idempotency_key_reused_with_different_request', { id: w.id });
      throw e;
    }
    const ignored = d.aspect_ratio ? ['aspect_ratio'] : [];
    return J(send, res, 201, Object.assign(view(getJob(id)), { ignored_parameters: ignored }));
  }

  async function confirm(j, d, res, send) {
    if (j.status !== 'awaiting_confirmation') return J(send, res, j.status === 'quote_expired' ? 409 : 200, Object.assign(view(j), { already_confirmed: j.status !== 'quote_expired' }));
    if (!cfg.enabled) return err(send, res, 409, 'generation_disabled');
    if (!cfg.public_input_enabled || !publicBaseOk(cfg.public_base)) return err(send, res, 409, 'input_links_not_public', { detail: 'The provider cannot fetch the files yet. Nothing was sent and nothing was charged.' });
    if (!apiKey()) return err(send, res, 500, 'provider_key_missing');
    if (now() - j.created_at > cfg.quote_ttl_min * 60000) { setJob(j.id, { status: 'quote_expired' }); rm(clipFile(j.id)); return err(send, res, 409, 'quote_expired'); }
    const said = num(d.confirm_estimated_cost);
    if (said == null || Math.abs(said - j.est_cost) > 0.0051) return err(send, res, 409, 'confirmation_mismatch', { estimated_cost: j.est_cost });
    let unit; try { unit = await priceOf(j.model, j.resolution); } catch (e) { return err(send, res, 503, e.message); }
    if (Math.abs(unit - j.unit_price) > 1e-9) { // price moved since the quote: show the new estimate, do not charge on the old approval
      const est = cents(j.clip_seconds * unit);
      setJob(j.id, { unit_price: unit, est_cost: est });
      return err(send, res, 409, 'price_changed', { estimated_cost: est, over_cap: est > j.cap });
    }
    if (j.est_cost > j.cap) return err(send, res, 422, 'over_budget_cap', { estimated_cost: j.est_cost, cap: j.cap });
    const active = q(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ('submitting','processing','saving')`).get().n;
    if (active >= cfg.max_active_jobs) return err(send, res, 429, 'too_many_active_jobs', { max: cfg.max_active_jobs });
    if (!fs.existsSync(clipFile(j.id))) return err(send, res, 409, 'clip_missing');
    const im = q('SELECT * FROM uploads WHERE id=?').get(j.image_upload);
    if (!im || !fs.existsSync(upFile(im))) return err(send, res, 409, 'image_missing');

    // THE GATE: exactly one caller moves the row out of awaiting_confirmation. Committed before the provider call.
    const t = now();
    const tokA = rid('', 32), tokI = rid('', 32);
    const g = q(`UPDATE jobs SET status='submitting', confirmed_at=?, submit_started_at=?, tok_audio=?, tok_image=?, in_expires=?, updated_at=? WHERE id=? AND status='awaiting_confirmation'`)
      .run(t, t, tokA, tokI, t + cfg.input_link_ttl_min * 60000, t, j.id);
    if (g.changes !== 1) return J(send, res, 200, Object.assign(view(getJob(j.id)), { already_confirmed: true }));

    const base = cfg.public_base.replace(/\/+$/, '');
    const payload = {
      model: j.model, prompt: j.prompt, resolution: j.resolution,
      input_references: [
        { type: 'image_url', image_url: { url: base + '/api/videos/input/' + tokI } },
        { type: 'audio_url', audio_url: { url: base + '/api/videos/input/' + tokA } },
      ],
    };
    let r, body = null;
    try {
      r = await fetchFn(OR + '/videos', { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, auth()), body: JSON.stringify(payload), signal: AbortSignal.timeout(cfg.submit_timeout_ms) });
      try { body = JSON.parse(await r.text()); } catch (_) { body = null; }
    } catch (e) { // timeout / connection lost: the job may or may not exist at the provider
      setJob(j.id, { status: 'uncertain', error: 'submit_no_answer: the provider did not answer. It was NOT sent again. Check the OpenRouter activity page before trying a new job.' });
      return J(send, res, 202, view(getJob(j.id)));
    }
    if (r.status >= 200 && r.status < 300 && body && typeof body.id === 'string' && /^[A-Za-z0-9_.:-]{4,120}$/.test(body.id)) {
      setJob(j.id, { status: 'processing', provider_job_id: body.id, provider_status: String(body.status || 'pending').slice(0, 30) });
      return J(send, res, 202, view(getJob(j.id)));
    }
    if (r.status >= 400 && r.status < 500 && r.status !== 408 && r.status !== 429) { // rejected by the provider: documented as not billed
      const msg = body && (body.error && (body.error.message || body.error) || body.message);
      setJob(j.id, { status: 'failed', error: ('provider_rejected ' + r.status + ': ' + String(typeof msg === 'string' ? msg : 'request refused')).slice(0, 300), tok_audio: null, tok_image: null });
      return J(send, res, 200, view(getJob(j.id)));
    }
    setJob(j.id, { status: 'uncertain', error: 'submit_unclear (HTTP ' + r.status + '): it was NOT sent again. Check the OpenRouter activity page before trying a new job.' });
    return J(send, res, 202, view(getJob(j.id)));
  }

  function serveFile(req, res, file, type, name, download) {
    let size; try { size = fs.statSync(file).size; } catch (_) { return false; }
    const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ''));
    let start = 0, end = size - 1, code = 200;
    if (range && (range[1] || range[2])) {
      if (range[1]) { start = parseInt(range[1], 10); if (range[2]) end = Math.min(parseInt(range[2], 10), size - 1); }
      else start = Math.max(0, size - parseInt(range[2], 10));
      if (start > end || start >= size) { res.writeHead(416, { 'Content-Range': 'bytes */' + size }); res.end(); return true; }
      code = 206;
    }
    const h = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1, 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' };
    if (name) h['Content-Disposition'] = (download ? 'attachment' : 'inline') + '; filename="' + name + '"';
    if (code === 206) h['Content-Range'] = 'bytes ' + start + '-' + end + '/' + size;
    res.writeHead(code, h);
    if (req.method === 'HEAD') { res.end(); return true; }
    fs.createReadStream(file, { start, end }).pipe(res);
    return true;
  }

  function serveInput(req, res, send, tok) { // public by design (the provider has no login): random, GET only, time limited, one file per link
    if (req.method !== 'GET' && req.method !== 'HEAD') return err(send, res, 405, 'method_not_allowed');
    if (!/^[a-f0-9]{64}$/.test(tok)) return err(send, res, 404, 'not_found');
    const j = q('SELECT * FROM jobs WHERE tok_audio=? OR tok_image=?').get(tok, tok);
    if (!j || !j.in_expires || j.in_expires < now() || !['submitting', 'processing', 'uncertain'].includes(j.status)) return err(send, res, 404, 'not_found');
    let file, type;
    if (j.tok_audio === tok) { file = clipFile(j.id); type = 'audio/mpeg'; }
    else { const im = q('SELECT * FROM uploads WHERE id=?').get(j.image_upload); if (!im) return err(send, res, 404, 'not_found'); file = upFile(im); type = im.ext === 'png' ? 'image/png' : 'image/jpeg'; }
    return serveFile(req, res, file, type, '', false) || err(send, res, 404, 'not_found');
  }

  // Returns true when the request was answered here; false means "not mine" and the legacy relay continues.
  async function handle(req, res, send) {
    const url = new URL(req.url, 'http://x');
    const parts = url.pathname.split('/').filter(Boolean);
    if (parts[0] !== 'api' || parts[1] !== 'videos') return false;
    const m = req.method;
    try {
      if (parts[2] === 'input' && parts.length === 4) return serveInput(req, res, send, parts[3]);
      if (parts[2] === 'edit') { // video editing (videoEdit.js): same identity rule as every other studio route
        if (!edit) return err(send, res, 404, 'not_found');
        const eo = ownerOf(req);
        if (!eo) return err(send, res, 401, 'identity_required');
        return await edit.handle(req, res, send, url, parts, eo);
      }
      const isJob = parts.length >= 3 && /^vs_[a-f0-9]{24}$/.test(parts[2]);
      const mine = (m === 'GET' && parts.length === 2) || (parts[2] === 'uploads' && parts.length === 3 && m === 'POST') || isJob || (m === 'GET' && parts.length === 3 && parts[2] === 'models');
      let d = null;
      if (m === 'POST' && parts.length === 2) { // new-style job only when it carries audio_clip; the old text/image-to-video call stays on the legacy relay
        // The body can only be read once, so the text is kept on req.vsRaw for the legacy code (same 15 MB limit and same error as before).
        let text;
        try { text = await readText(req, 15e6); } catch (_) { send(res, 502, JSON.stringify({ error: 'Video request failed' })); return true; }
        let o = null; try { o = JSON.parse(text || '{}'); } catch (_) { o = null; }
        if (!o || typeof o !== 'object' || !o.audio_clip) { req.vsRaw = text; return false; }
        if (text.length > 64 * 1024) return err(send, res, 413, 'body_too_large');
        d = o;
      } else if (!mine) return false;

      if (m === 'GET' && parts[2] === 'models') { // additive: the provider's own answer plus a "studio" block
        let c; try { c = await catalog(); } catch (_) { return false; }
        return J(send, res, 200, Object.assign({}, c.raw, { studio: studioInfo(c) }));
      }
      const owner = ownerOf(req);
      if (!owner) return err(send, res, 401, 'identity_required');
      if (d) return await createJob(d, res, send, owner);
      if (parts[2] === 'uploads') return await upload(req, res, send, owner);
      if (m === 'GET' && parts.length === 2) {
        const lim = Math.min(100, Math.max(1, parseInt(url.searchParams.get('limit'), 10) || 30));
        const rows = q('SELECT * FROM jobs WHERE owner=? ORDER BY created_at DESC LIMIT ?').all(owner, lim);
        return J(send, res, 200, { jobs: rows.map(view) });
      }
      const j = getJob(parts[2]);
      if (!j || j.owner !== owner) return err(send, res, 404, 'not_found'); // same answer for "missing" and "not yours"
      if (m === 'GET' && parts.length === 3) return J(send, res, 200, view(j));
      if (m === 'POST' && parts[3] === 'confirm' && parts.length === 4) return await confirm(j, await readJson(req, 4096).catch(() => ({})), res, send);
      if (m === 'POST' && parts[3] === 'cancel' && parts.length === 4) {
        const g = q(`UPDATE jobs SET status='cancelled', updated_at=? WHERE id=? AND status='awaiting_confirmation'`).run(now(), j.id);
        if (g.changes === 1) rm(clipFile(j.id));
        return g.changes === 1 ? J(send, res, 200, view(getJob(j.id))) : err(send, res, 409, 'cannot_cancel_after_confirmation', { status: j.status });
      }
      if ((m === 'GET' || m === 'HEAD') && parts[3] === 'file' && parts.length === 4) {
        if (j.status !== 'completed') return err(send, res, 409, 'not_ready', { status: j.status });
        return serveFile(req, res, outFile(j.id), 'video/mp4', 'clip-' + j.id.slice(3, 11) + '.mp4', url.searchParams.get('download') === '1') || err(send, res, 404, 'file_missing');
      }
      return err(send, res, 404, 'not_found');
    } catch (e) {
      console.error('video studio error:', e && e.message);
      return err(send, res, 500, 'request_failed');
    }
  }

  // ---------- background work: survives a closed browser and a restart ----------
  async function saveOutput(j) { // GETs only: safe to repeat
    const tmp = outFile(j.id) + '.part';
    try {
      const r = await fetchFn(OR + '/videos/' + encodeURIComponent(j.provider_job_id) + '/content?index=0', { headers: auth(), signal: AbortSignal.timeout(300000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      if (buf.length < 1000 || buf.toString('latin1', 4, 8) !== 'ftyp') throw new Error('not an mp4');
      fs.writeFileSync(tmp, buf, { mode: 0o600 });
      fs.renameSync(tmp, outFile(j.id));
      setJob(j.id, { status: 'completed', out_bytes: buf.length, progress: 100, error: null, tok_audio: null, tok_image: null });
      rm(clipFile(j.id));
      await push({ source: 'video', title: '🎬 הקליפ מוכן', body: j.prompt.slice(0, 80), url: '/video', tag: j.id });
    } catch (e) {
      rm(tmp);
      const n = j.save_tries + 1;
      if (n >= 40) { setJob(j.id, { status: 'failed', save_tries: n, error: 'download_failed: the video was generated (and may be billed) but could not be saved: ' + String(e.message).slice(0, 120) }); await push({ source: 'video', title: '⚠️ הקליפ לא נשמר', body: j.prompt.slice(0, 80), url: '/video', tag: j.id }); }
      else setJob(j.id, { save_tries: n });
    }
  }
  async function pollOne(j) {
    if (j.status === 'saving') return saveOutput(j);
    if (now() - j.submit_started_at > cfg.poll_max_min * 60000) return setJob(j.id, { status: 'uncertain', error: 'poll_timeout: no final status from the provider. Check the OpenRouter activity page.' });
    let s;
    try {
      const r = await fetchFn(OR + '/videos/' + encodeURIComponent(j.provider_job_id), { headers: auth(), signal: AbortSignal.timeout(20000) });
      if (!r.ok) return; // try again on the next tick
      s = await r.json();
    } catch (_) { return; }
    const st = String(s.status || '');
    const cost = s.usage ? num(s.usage.cost) : null;
    if (st === 'completed') {
      setJob(j.id, { status: 'saving', provider_status: st, actual_cost: cost });
      return saveOutput(getJob(j.id));
    }
    if (['failed', 'cancelled', 'expired'].includes(st)) {
      setJob(j.id, { status: 'failed', provider_status: st, actual_cost: cost, error: ('provider_' + st + ': ' + String(typeof s.error === 'string' ? s.error : 'no details')).slice(0, 300), tok_audio: null, tok_image: null });
      rm(clipFile(j.id));
      return push({ source: 'video', title: '⚠️ הקליפ נכשל', body: j.prompt.slice(0, 80), url: '/video', tag: j.id });
    }
    setJob(j.id, { provider_status: (st || 'pending').slice(0, 30), progress: num(s.progress) == null ? j.progress : Math.round(s.progress) });
  }
  function cleanup() {
    const t = now();
    for (const j of q(`SELECT id FROM jobs WHERE status='awaiting_confirmation' AND created_at < ?`).all(t - cfg.quote_ttl_min * 60000)) { setJob(j.id, { status: 'quote_expired' }); rm(clipFile(j.id)); }
    // input links of an uncertain job stay alive until they expire, so a late fetch by the provider still works
    for (const j of q(`SELECT id FROM jobs WHERE status='uncertain' AND tok_audio IS NOT NULL AND in_expires < ?`).all(t)) { setJob(j.id, { tok_audio: null, tok_image: null }); rm(clipFile(j.id)); }
    for (const u of q(`SELECT * FROM uploads WHERE expires_at < ?`).all(t)) {
      const busy = q(`SELECT COUNT(*) AS n FROM jobs WHERE (audio_upload=? OR image_upload=?) AND (status IN ('awaiting_confirmation','submitting','processing','saving') OR (status='uncertain' AND tok_image IS NOT NULL))`).get(u.id, u.id).n;
      if (busy) continue;
      rm(upFile(u)); q('DELETE FROM uploads WHERE id=?').run(u.id);
    }
  }
  let ticking = false;
  async function tick() {
    if (ticking) return; ticking = true;
    try {
      for (const j of q(`SELECT * FROM jobs WHERE status IN ('processing','saving') ORDER BY created_at`).all()) { try { await pollOne(j); } catch (e) { console.error('video studio poll:', e && e.message); } }
      cleanup();
      if (edit) { edit.cleanup(); void edit.tick(); }
    } finally { ticking = false; }
  }
  function recover() { // after a restart: a submit that was cut in the middle is unknown, and is never resent
    if (edit) edit.recover();
    const n = q(`UPDATE jobs SET status='uncertain', error='restart_during_submit: the server stopped while sending. It was NOT sent again. Check the OpenRouter activity page.', updated_at=? WHERE status='submitting'`).run(now()).changes;
    for (const f of fs.readdirSync(dirs.out)) if (f.endsWith('.part')) rm(path.join(dirs.out, f));
    return { uncertain: n, resumed: q(`SELECT COUNT(*) AS n FROM jobs WHERE status IN ('processing','saving')`).get().n };
  }
  let timer = null;
  function start() { const r = recover(); if (!timer) { timer = setInterval(() => { void tick(); }, cfg.poll_every_ms); if (timer.unref) timer.unref(); } return r; }
  function close() { if (timer) clearInterval(timer); timer = null; db.close(); }

  // Video editing module. If it cannot load, the rest of the studio keeps working and /api/videos/edit answers 404.
  let edit = null;
  try {
    edit = require('./videoEdit').create({
      cfg, db, run, now, push, J, err, serveFile, readJson, readToFile, dataDir: dir,
      studioOutput: (id, owner) => { const j = getJob(id); if (!j || j.owner !== owner || j.status !== 'completed') return null; return fs.existsSync(outFile(id)) ? outFile(id) : null; },
      studioClips: (owner) => q(`SELECT * FROM jobs WHERE owner=? AND status='completed' ORDER BY created_at DESC LIMIT 30`).all(owner)
        .filter((j) => fs.existsSync(outFile(j.id))).map((j) => ({ job_id: j.id, prompt: String(j.prompt).slice(0, 80), seconds: j.clip_seconds, created_at: new Date(j.created_at).toISOString() })),
    });
    console.log('Video edit ready');
  } catch (e) { console.error('video edit disabled:', e && e.message); }

  return { handle, tick, recover, start, close, config: cfg, _db: db, _edit: () => edit };
}

// One shared instance for server.js. If it cannot start it stays off (null) and the old /api/videos relay keeps working unchanged.
let shared; // undefined = not tried yet, null = failed to start
function forServer(deps) {
  if (shared !== undefined) return shared;
  try {
    const dataDir = process.env.MAI_VIDEO_STUDIO_DIR || '/opt/michael-ai/video-studio';
    shared = create(Object.assign({ dataDir, config: loadConfig(path.join(dataDir, 'config.json')) }, deps));
    console.log('Video studio ready:', JSON.stringify(shared.start()));
  } catch (e) {
    shared = null;
    console.error('Video studio disabled:', e && e.message);
  }
  return shared;
}

module.exports = { forServer, create, loadConfig, publicBaseOk, sniff, cents, DEFAULTS, ACTIVE, TERMINAL };
