'use strict';
// VideoAudioStudio tests. Fake provider only: no network, no paid calls. ffmpeg/ffprobe are faked too,
// except one test that uses the real ffmpeg when it is installed.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable, Writable } = require('node:stream');
const { execFileSync } = require('node:child_process');
const VS = require('../videoStudio.js');

const MP3 = Buffer.concat([Buffer.from('ID3'), Buffer.alloc(2000, 7)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(500, 1)]);
const MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(5000, 9)]);
const ME = { 'x-forwarded-email': 'michael@example.com' };
const OTHER = { 'x-forwarded-email': 'other@example.com' };
const MODELS = { data: [
  { id: 'heygen/heygen-avatar-6-turbo', name: 'Turbo', supported_resolutions: ['1080p', '2K'], pricing_skus: { duration_seconds_1080p: 0.05, duration_seconds_2k: 0.0875 } },
  { id: 'google/veo-3.1', name: 'Veo', supported_resolutions: ['1080p'], pricing_skus: { duration_seconds_1080p: 0.4 } },
] };

function world(over = {}) {
  const dir = over.dir || fs.mkdtempSync(path.join(os.tmpdir(), 'vs-'));
  const w = over.w || { dir, posts: [], gets: [], submit: 'ok', status: { status: 'in_progress', progress: 40 }, content: MP4, models: JSON.parse(JSON.stringify(MODELS)), audioSeconds: 200, t: 1800000000000, pushes: [] };
  const resp = (status, body) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body), arrayBuffer: async () => body });
  const fetch = async (url, opt = {}) => {
    if ((opt.method || 'GET') === 'POST') {
      w.posts.push({ url, body: JSON.parse(opt.body) });
      if (w.submit === 'timeout') throw new Error('The operation was aborted due to timeout');
      if (w.submit === '500') return resp(502, { error: 'bad gateway' });
      if (w.submit === '400') return resp(400, { error: { message: 'unsupported audio' } });
      return resp(202, { id: 'gen-vid-1-' + 'a'.repeat(20), status: 'pending', polling_url: '/api/v1/videos/x' });
    }
    w.gets.push(url);
    if (url.endsWith('/videos/models')) return w.models ? resp(200, w.models) : resp(500, {});
    if (url.includes('/content')) return w.content ? resp(200, w.content) : resp(500, {});
    return resp(200, w.status);
  };
  const run = async (bin, args) => {
    const file = args[args.length - 1];
    if (bin === 'ffprobe') return (file.includes(path.sep + 'clips' + path.sep) ? w.clipSeconds : w.audioSeconds) + '\n';
    w.clipSeconds = Number(args[args.indexOf('-t') + 1]);
    fs.writeFileSync(file, MP3);
    return '';
  };
  // most tests identify users by header (two users are needed for the ownership checks); the production default is tested separately
  const config = Object.assign({ public_input_enabled: true, public_base: 'https://michael1986.com', require_gateway_token: false, trust_email_header: true }, over.config || {});
  const S = VS.create({ dataDir: dir, apiKey: 'test-key', fetch, run, now: () => w.t, push: async (p) => { w.pushes.push(p); }, readToken: over.readToken, config });
  return { S, w, dir };
}
function call(S, method, url, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const buf = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const req = Readable.from(buf.length ? [buf] : []);
    Object.assign(req, { method, url, headers: Object.assign({}, headers) });
    const chunks = [];
    const res = new Writable({ write(c, _e, cb) { chunks.push(c); cb(); } });
    const out = { status: 0, headers: {}, handled: null, req };
    const done = () => { out.buf = Buffer.concat(chunks); try { out.json = JSON.parse(out.buf.toString()); } catch (_) { out.json = null; } resolve(out); };
    res.writeHead = (s, h) => { out.status = s; out.headers = h || {}; };
    res.on('finish', done);
    const send = (r, status, text) => { out.status = status; r.end(text); };
    S.handle(req, res, send).then((h) => { out.handled = h; if (!h) done(); }, reject);
  });
}
async function uploads(S, h = ME) {
  const a = await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'audio/mpeg' }, h), MP3);
  const i = await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'image/png' }, h), PNG);
  assert.equal(a.status, 201); assert.equal(i.status, 201);
  return { a: a.json.upload_id, i: i.json.upload_id };
}
const body = (u, o = {}) => Object.assign({ model: 'heygen/heygen-avatar-6-turbo', prompt: 'sings and plays guitar', resolution: '1080p', idempotency_key: 'key-00000001',
  audio_clip: Object.assign({ upload_id: u.a, start_seconds: 30, duration_seconds: 10, is_full: false }, o.audio_clip || {}), visual_image: { upload_id: u.i } }, o.top || {});
async function quoted(S, o) { const u = await uploads(S); const r = await call(S, 'POST', '/api/videos', ME, body(u, o)); assert.equal(r.status, 201, JSON.stringify(r.json)); return { u, job: r.json }; }
const confirmIt = (S, job, h = ME) => call(S, 'POST', '/api/videos/' + job.id + '/confirm', h, { confirm_estimated_cost: job.usage.estimated_cost });

test('no verified identity: nothing is created', async () => {
  const { S, w } = world();
  for (const [m, u] of [['POST', '/api/videos/uploads'], ['GET', '/api/videos']]) assert.equal((await call(S, m, u, { 'content-type': 'audio/mpeg' }, MP3)).status, 401);
  const r = await call(S, 'POST', '/api/videos', {}, { audio_clip: {}, idempotency_key: 'key-00000001' });
  assert.equal(r.status, 401); assert.equal(r.json.error, 'identity_required');
  assert.equal((await call(S, 'POST', '/api/videos', { 'x-forwarded-email': 'not an email' }, { audio_clip: {} })).status, 401);
  assert.equal(S._db.prepare('SELECT COUNT(*) n FROM jobs').get().n, 0); assert.equal(w.posts.length, 0);
});

test('production default: only a request with the gateway secret is a user; identity headers alone are refused', async () => {
  const SECRET = 's'.repeat(40);
  const prod = { require_gateway_token: true, trust_email_header: false, single_owner_id: 'owner' };
  const { S, w } = world({ config: prod, readToken: () => SECRET + '\n' });
  const T = { 'x-mcp-token': SECRET };
  assert.equal((await call(S, 'GET', '/api/videos')).status, 401);
  assert.equal((await call(S, 'GET', '/api/videos', ME)).status, 401, 'a typed identity header is not proof');
  for (const bad of ['', 'x', SECRET.slice(1), SECRET + 's', SECRET.toUpperCase()]) assert.equal((await call(S, 'GET', '/api/videos', { 'x-mcp-token': bad })).status, 401);
  assert.equal((await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'audio/mpeg' }, ME), MP3)).status, 401);
  const a = await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'audio/mpeg' }, T), MP3);
  const i = await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'image/png' }, T), PNG);
  const r = await call(S, 'POST', '/api/videos', Object.assign({}, T, OTHER), body({ a: a.json.upload_id, i: i.json.upload_id }));
  assert.equal(r.status, 201);
  assert.equal(S._db.prepare('SELECT owner FROM jobs').get().owner, 'owner', 'the header does not choose the owner');
  assert.equal((await call(S, 'GET', '/api/videos/' + r.json.id, ME)).status, 401);
  assert.equal((await call(S, 'POST', '/api/videos/' + r.json.id + '/confirm', ME, { confirm_estimated_cost: 0.5 })).status, 401);
  assert.equal(w.posts.length, 0);
  assert.ok(!JSON.stringify((await call(S, 'GET', '/api/videos', T)).json).includes(SECRET));
  for (const rt of [() => '', () => 'short', () => { throw new Error('no file'); }]) { // secret missing or too short: closed for everyone
    const c = world({ config: prod, readToken: rt });
    assert.equal((await call(c.S, 'GET', '/api/videos', { 'x-mcp-token': 'short' })).status, 401);
    assert.equal((await call(c.S, 'GET', '/api/videos', { 'x-mcp-token': '' })).status, 401);
  }
  const noOwner = world({ config: { require_gateway_token: true, trust_email_header: false }, readToken: () => SECRET });
  assert.equal((await call(noOwner.S, 'GET', '/api/videos', T)).status, 401, 'no owner configured: nothing is created');
  assert.equal(VS.DEFAULTS.require_gateway_token, true); assert.equal(VS.DEFAULTS.trust_email_header, false); assert.equal(VS.DEFAULTS.single_owner_id, '');
});

test('single-owner mode works only when set explicitly, and an unsafe config file is refused', async () => {
  const { S } = world({ config: { single_owner_id: 'owner' } });
  assert.equal((await call(S, 'GET', '/api/videos')).status, 200);
  const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vsc-')), 'c.json');
  fs.writeFileSync(f, '{"single_owner_id":"owner"}'); fs.chmodSync(f, 0o666);
  assert.throws(() => VS.loadConfig(f), /writable/);
  fs.chmodSync(f, 0o600); assert.equal(VS.loadConfig(f).single_owner_id, 'owner');
  assert.deepEqual(VS.loadConfig(f + '.missing'), {});
});

test('uploads: type must match the real content, size is limited', async () => {
  const { S, dir } = world({ config: { max_image_bytes: 300 } });
  assert.equal((await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'audio/mpeg' }, ME), PNG)).json.error, 'content_does_not_match_type');
  assert.equal((await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'image/png' }, ME), PNG)).status, 413);
  assert.equal((await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'application/x-sh' }, ME), PNG)).status, 415);
  assert.equal((await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'audio/mpeg' }, ME), MP3)).status, 201);
  assert.equal(fs.readdirSync(path.join(dir, 'uploads')).length, 1, 'rejected files leave nothing on disk');
});

test('quote: 10 seconds at 1080p is $0.50, stored before anything is sent', async () => {
  const { S, w } = world();
  const { job } = await quoted(S, { top: { aspect_ratio: '16:9' } });
  assert.equal(job.status, 'awaiting_confirmation'); assert.equal(job.usage.estimated_cost, 0.5); assert.equal(job.usage.actual_cost, null);
  assert.equal(job.audio_clip.start_seconds, 30); assert.equal(job.audio_clip.duration_seconds, 10);
  assert.deepEqual(job.ignored_parameters, ['aspect_ratio']);
  assert.equal(w.posts.length, 0, 'no provider call for a quote');
});

test('budget caps block before a job exists', async () => {
  const { S, w } = world({ config: { max_seconds: 300 } });
  const u = await uploads(S);
  let r = await call(S, 'POST', '/api/videos', ME, body(u, { audio_clip: { duration_seconds: 30 } }));
  assert.equal(r.status, 422); assert.equal(r.json.error, 'over_budget_cap'); assert.equal(r.json.estimated_cost, 1.5); assert.equal(r.json.cap, 1);
  w.audioSeconds = 300;
  const u2 = await uploads(S);
  r = await call(S, 'POST', '/api/videos', ME, body(u2, { top: { resolution: '2K', idempotency_key: 'key-00000002' }, audio_clip: { is_full: true } }));
  assert.equal(r.json.error, 'over_budget_cap'); assert.equal(r.json.estimated_cost, 26.25); assert.equal(r.json.cap, 20);
  r = await call(S, 'POST', '/api/videos', ME, body(u2, { top: { idempotency_key: 'key-00000003' }, audio_clip: { is_full: true } }));
  assert.equal(r.status, 201); assert.equal(r.json.usage.estimated_cost, 15);
  w.audioSeconds = 400;
  const u3 = await uploads(S);
  r = await call(S, 'POST', '/api/videos', ME, body(u3, { top: { idempotency_key: 'key-00000004' }, audio_clip: { is_full: true } }));
  assert.equal(r.json.error, 'clip_too_long');
  assert.equal(S._db.prepare('SELECT COUNT(*) n FROM jobs').get().n, 1); assert.equal(w.posts.length, 0);
});

test('idempotency: same key gives the same job, also when two requests race', async () => {
  const { S } = world();
  const u = await uploads(S);
  const [a, b] = await Promise.all([call(S, 'POST', '/api/videos', ME, body(u)), call(S, 'POST', '/api/videos', ME, body(u))]);
  assert.equal(a.json.id, b.json.id);
  const c = await call(S, 'POST', '/api/videos', ME, body(u));
  assert.equal(c.json.id, a.json.id); assert.equal(c.json.idempotent_replay, true);
  const d = await call(S, 'POST', '/api/videos', ME, body(u, { audio_clip: { duration_seconds: 12 } }));
  assert.equal(d.status, 409);
  assert.equal(S._db.prepare('SELECT COUNT(*) n FROM jobs').get().n, 1);
  assert.equal((await call(S, 'POST', '/api/videos', ME, body(u, { top: { idempotency_key: 'x' } }))).json.error, 'idempotency_key_required');
});

test('confirmation is checked on the server; nothing is sent without it', async () => {
  const { S, w } = world();
  const { job } = await quoted(S);
  assert.equal((await call(S, 'POST', '/api/videos/' + job.id + '/confirm', ME, {})).json.error, 'confirmation_mismatch');
  assert.equal((await call(S, 'POST', '/api/videos/' + job.id + '/confirm', ME, { confirm_estimated_cost: 0.1 })).json.error, 'confirmation_mismatch');
  assert.equal(w.posts.length, 0);
  const off = world({ config: { public_input_enabled: false } });
  const q2 = await quoted(off.S);
  const r = await confirmIt(off.S, q2.job);
  assert.equal(r.status, 409); assert.equal(r.json.error, 'input_links_not_public'); assert.equal(off.w.posts.length, 0);
  assert.equal((await call(off.S, 'GET', '/api/videos/' + q2.job.id, ME)).json.status, 'awaiting_confirmation');
});

test('confirm sends exactly once, also when pressed twice at the same moment', async () => {
  const { S, w } = world();
  const { job } = await quoted(S);
  const [a, b] = await Promise.all([confirmIt(S, job), confirmIt(S, job)]);
  await confirmIt(S, job);
  assert.equal(w.posts.length, 1);
  assert.ok([a, b].some((x) => x.json.status === 'processing'));
  const p = w.posts[0].body;
  assert.equal(p.model, 'heygen/heygen-avatar-6-turbo'); assert.equal(p.resolution, '1080p');
  assert.ok(!('duration' in p) && !('aspect_ratio' in p));
  const urls = p.input_references.map((x) => (x.image_url || x.audio_url).url);
  assert.deepEqual(p.input_references.map((x) => x.type), ['image_url', 'audio_url']);
  for (const u of urls) assert.match(u, /^https:\/\/michael1986\.com\/api\/videos\/input\/[a-f0-9]{64}$/);
  assert.ok(!JSON.stringify(p).includes('test-key'));
});

test('timeout on submit becomes "uncertain" and is never sent again', async () => {
  const { S, w } = world(); w.submit = 'timeout';
  const { job } = await quoted(S);
  const r = await confirmIt(S, job);
  assert.equal(r.json.status, 'uncertain'); assert.match(r.json.error, /NOT sent again/);
  w.submit = 'ok';
  await confirmIt(S, job); await S.tick(); await S.tick(); S.recover();
  assert.equal(w.posts.length, 1);
  assert.equal((await call(S, 'POST', '/api/videos', ME, body({ a: 'x', i: 'y' }))).json.id, job.id, 'the same key still points at the same job');
});

test('5xx is uncertain (no resend); 4xx is a clean failure', async () => {
  const a = world(); a.w.submit = '500';
  const qa = await quoted(a.S);
  assert.equal((await confirmIt(a.S, qa.job)).json.status, 'uncertain');
  await a.S.tick(); assert.equal(a.w.posts.length, 1);
  const b = world(); b.w.submit = '400';
  const qb = await quoted(b.S);
  const r = await confirmIt(b.S, qb.job);
  assert.equal(r.json.status, 'failed'); assert.match(r.json.error, /unsupported audio/);
  await confirmIt(b.S, qb.job); await b.S.tick(); assert.equal(b.w.posts.length, 1);
});

test('browser closed and server restarted: the job is still followed, saved and priced', async () => {
  const first = world();
  const { job } = await quoted(first.S);
  await confirmIt(first.S, job);
  await first.S.tick();
  assert.equal((await call(first.S, 'GET', '/api/videos/' + job.id, ME)).json.progress, 40);
  first.S.close();
  const second = world({ dir: first.dir, w: first.w });
  assert.deepEqual(second.S.recover(), { uncertain: 0, resumed: 1 });
  first.w.status = { status: 'completed', usage: { cost: 0.5 } };
  await second.S.tick();
  const j = (await call(second.S, 'GET', '/api/videos/' + job.id, ME)).json;
  assert.equal(j.status, 'completed'); assert.equal(j.usage.actual_cost, 0.5); assert.equal(j.usage.actual_cost_verified, true);
  assert.equal(j.file_url, '/api/videos/' + job.id + '/file'); assert.equal(j.file_bytes, MP4.length);
  assert.ok(first.w.gets.some((u) => u.endsWith('/content?index=0')));
  assert.equal(first.w.posts.length, 1); assert.equal(first.w.pushes.length, 1);
  assert.equal(fs.readdirSync(path.join(first.dir, 'clips')).length, 0, 'the cut clip is removed after completion');
});

test('restart in the middle of sending: marked uncertain, not resent', async () => {
  const { S, w, dir } = world();
  const { job } = await quoted(S);
  S._db.prepare(`UPDATE jobs SET status='submitting', submit_started_at=? WHERE id=?`).run(w.t, job.id);
  S.close();
  const again = world({ dir, w });
  assert.equal(again.S.recover().uncertain, 1);
  await again.S.tick(); await confirmIt(again.S, job);
  assert.equal(w.posts.length, 0);
  assert.equal((await call(again.S, 'GET', '/api/videos/' + job.id, ME)).json.status, 'uncertain');
});

test('download problems are retried (free GETs); the provider failing is reported', async () => {
  const { S, w } = world();
  const { job } = await quoted(S);
  await confirmIt(S, job);
  w.status = { status: 'completed', usage: { cost: 0.5 } }; w.content = null;
  await S.tick();
  assert.equal((await call(S, 'GET', '/api/videos/' + job.id, ME)).json.status, 'saving');
  w.content = Buffer.from('<html>error</html>' + 'x'.repeat(2000)); await S.tick();
  assert.equal((await call(S, 'GET', '/api/videos/' + job.id, ME)).json.status, 'saving', 'a non-mp4 answer is not accepted as the video');
  w.content = MP4; await S.tick();
  assert.equal((await call(S, 'GET', '/api/videos/' + job.id, ME)).json.status, 'completed');
  assert.equal(w.posts.length, 1);
  const b = world();
  const qb = await quoted(b.S); await confirmIt(b.S, qb.job);
  b.w.status = { status: 'failed', error: 'moderation' }; await b.S.tick();
  const j = (await call(b.S, 'GET', '/api/videos/' + qb.job.id, ME)).json;
  assert.equal(j.status, 'failed'); assert.equal(j.usage.actual_cost, null); assert.equal(j.usage.actual_cost_verified, false); assert.match(j.error, /moderation/);
});

test('price change between quote and confirm needs a new approval', async () => {
  const { S, w } = world({ config: { catalog_ttl_ms: 0 } });
  const { job } = await quoted(S);
  w.models.data[0].pricing_skus.duration_seconds_1080p = 0.08;
  const r = await confirmIt(S, job);
  assert.equal(r.json.error, 'price_changed'); assert.equal(r.json.estimated_cost, 0.8); assert.equal(w.posts.length, 0);
  assert.equal((await call(S, 'POST', '/api/videos/' + job.id + '/confirm', ME, { confirm_estimated_cost: 0.8 })).json.status, 'processing');
  const b = world({ config: { catalog_ttl_ms: 0 } });
  const qb = await quoted(b.S); b.w.models = null;
  assert.equal((await confirmIt(b.S, qb.job)).status, 503); assert.equal(b.w.posts.length, 0);
});

test('old quotes expire; a quote can be cancelled; a sent job cannot', async () => {
  const { S, w } = world();
  const { job } = await quoted(S);
  w.t += 31 * 60000;
  assert.equal((await confirmIt(S, job)).json.error, 'quote_expired'); assert.equal(w.posts.length, 0);
  const b = world();
  const qb = await quoted(b.S);
  assert.equal((await call(b.S, 'POST', '/api/videos/' + qb.job.id + '/cancel', ME)).json.status, 'cancelled');
  assert.equal((await confirmIt(b.S, qb.job)).json.status, 'cancelled'); assert.equal(b.w.posts.length, 0);
  const c = world();
  const qc = await quoted(c.S); await confirmIt(c.S, qc.job);
  assert.equal((await call(c.S, 'POST', '/api/videos/' + qc.job.id + '/cancel', ME)).status, 409);
});

test('ownership: another user cannot see, confirm, download or reuse anything', async () => {
  const { S, w } = world();
  const { u, job } = await quoted(S);
  for (const [m, p] of [['GET', ''], ['GET', '/file'], ['POST', '/confirm'], ['POST', '/cancel']]) {
    const r = await call(S, m, '/api/videos/' + job.id + p, OTHER, { confirm_estimated_cost: 0.5 });
    assert.equal(r.status, 404, m + ' ' + p);
  }
  assert.equal((await call(S, 'GET', '/api/videos', OTHER)).json.jobs.length, 0);
  assert.equal((await call(S, 'GET', '/api/videos', ME)).json.jobs.length, 1);
  assert.equal((await call(S, 'POST', '/api/videos', OTHER, body(u))).json.error, 'upload_not_found');
  assert.equal(w.posts.length, 0);
});

test('only upload ids are accepted: no URLs, no paths', async () => {
  const { S } = world();
  const u = await uploads(S);
  for (const bad of ['http://169.254.169.254/latest', 'file:///etc/passwd', '../../etc/passwd', 'up_../../x', '/opt/michael-ai/.env']) {
    assert.equal((await call(S, 'POST', '/api/videos', ME, body(u, { audio_clip: { upload_id: bad } }))).json.error, 'upload_ids_required');
    assert.equal((await call(S, 'POST', '/api/videos', ME, body({ a: u.a, i: bad }))).json.error, 'upload_ids_required');
  }
  for (const p of ['/api/videos/..%2F..%2Fetc/file', '/api/videos/vs_zz/file', '/api/videos/input/..%2Fvideo-jobs.db']) {
    const r = await call(S, 'GET', p, ME);
    assert.ok(r.handled === false || r.status === 404, p);
  }
  for (const b of ['http://michael1986.com', 'https://localhost', 'https://127.0.0.1', 'https://172.17.0.1:3001', 'https://[::1]', 'https://srv', 'https://a.internal', 'https://u:p@michael1986.com', 'https://michael1986.com/x']) assert.equal(VS.publicBaseOk(b), false, b);
  assert.equal(VS.publicBaseOk('https://michael1986.com'), true);
  const local = world({ config: { public_base: 'https://localhost' } });
  const q = await quoted(local.S);
  assert.equal((await confirmIt(local.S, q.job)).json.error, 'input_links_not_public'); assert.equal(local.w.posts.length, 0);
});

test('input links: random, GET only, one file each, closed after the job ends', async () => {
  const { S, w } = world();
  const { job } = await quoted(S);
  await confirmIt(S, job);
  const [img, aud] = w.posts[0].body.input_references.map((x) => new URL((x.image_url || x.audio_url).url).pathname);
  const a = await call(S, 'GET', aud); // no identity header: this is what the provider sends
  assert.equal(a.status, 200); assert.equal(a.headers['Content-Type'], 'audio/mpeg'); assert.ok(a.buf.equals(MP3));
  const i = await call(S, 'GET', img);
  assert.equal(i.headers['Content-Type'], 'image/png'); assert.ok(i.buf.equals(PNG));
  assert.equal((await call(S, 'HEAD', aud)).status, 200);
  for (const m of ['POST', 'PUT', 'DELETE']) assert.equal((await call(S, m, aud)).status, 405);
  assert.equal((await call(S, 'GET', '/api/videos/input/' + 'a'.repeat(64))).status, 404);
  assert.equal((await call(S, 'GET', aud + '/../x')).status, 404);
  w.t += 60 * 60000; await S.tick();
  assert.equal((await call(S, 'GET', aud)).status, 200, 'a late fetch by the provider still works');
  w.status = { status: 'completed', usage: { cost: 0.5 } }; await S.tick();
  assert.equal((await call(S, 'GET', aud)).status, 404); assert.equal((await call(S, 'GET', img)).status, 404);
});

test('input links of an uncertain job stay open until they expire, then are cleaned', async () => {
  const { S, w, dir } = world(); w.submit = 'timeout';
  const { job } = await quoted(S);
  await confirmIt(S, job);
  const aud = new URL(w.posts[0].body.input_references[1].audio_url.url).pathname;
  await S.tick();
  assert.equal((await call(S, 'GET', aud)).status, 200);
  w.t += 6 * 60 * 60000 + 1000; await S.tick();
  assert.equal((await call(S, 'GET', aud)).status, 404);
  assert.equal(fs.readdirSync(path.join(dir, 'clips')).length, 0);
  w.t += 24 * 60 * 60000; await S.tick();
  assert.equal(fs.readdirSync(path.join(dir, 'uploads')).length, 0, 'expired uploads are removed');
  assert.equal(w.posts.length, 1);
});

test('uploads in use are not cleaned while a job still needs them', async () => {
  const { S, w, dir } = world({ config: { upload_ttl_min: 1, input_link_ttl_min: 600 } });
  const { job } = await quoted(S);
  await confirmIt(S, job);
  w.t += 5 * 60000; await S.tick();
  assert.equal(fs.readdirSync(path.join(dir, 'uploads')).length, 2);
  const img = new URL(w.posts[0].body.input_references[0].image_url.url).pathname;
  assert.equal((await call(S, 'GET', img)).status, 200);
});

test('finished video: owner-only download with Range support', async () => {
  const { S, w } = world();
  const { job } = await quoted(S);
  await confirmIt(S, job);
  assert.equal((await call(S, 'GET', '/api/videos/' + job.id + '/file', ME)).json.error, 'not_ready');
  w.status = { status: 'completed', usage: { cost: 0.5 } }; await S.tick();
  const full = await call(S, 'GET', '/api/videos/' + job.id + '/file', ME);
  assert.equal(full.status, 200); assert.ok(full.buf.equals(MP4)); assert.equal(full.headers['Accept-Ranges'], 'bytes'); assert.match(full.headers['Content-Disposition'], /^inline/);
  const part = await call(S, 'GET', '/api/videos/' + job.id + '/file?download=1', Object.assign({ range: 'bytes=100-199' }, ME));
  assert.equal(part.status, 206); assert.equal(part.headers['Content-Range'], 'bytes 100-199/' + MP4.length); assert.ok(part.buf.equals(MP4.subarray(100, 200)));
  assert.match(part.headers['Content-Disposition'], /^attachment/);
  const tail = await call(S, 'GET', '/api/videos/' + job.id + '/file', Object.assign({ range: 'bytes=-10' }, ME));
  assert.ok(tail.buf.equals(MP4.subarray(MP4.length - 10)));
  assert.equal((await call(S, 'GET', '/api/videos/' + job.id + '/file', Object.assign({ range: 'bytes=999999-' }, ME))).status, 416);
  assert.equal((await call(S, 'GET', '/api/videos/' + job.id + '/file', {})).status, 401);
});

test('existing routes keep working: old requests are passed through untouched', async () => {
  const { S, w } = world();
  const old = { model: 'google/veo-3.1', prompt: 'a cat', duration: 8 };
  const r = await call(S, 'POST', '/api/videos', {}, old);
  assert.equal(r.handled, false); assert.deepEqual(JSON.parse(r.req.vsRaw), old);
  assert.equal((await call(S, 'GET', '/api/videos/gen-vid-1700000000-' + 'A'.repeat(20))).handled, false);
  assert.equal((await call(S, 'GET', '/api/video-merge/abc')).handled, false);
  assert.equal((await call(S, 'GET', '/api/team')).handled, false);
  const m = await call(S, 'GET', '/api/videos/models');
  assert.equal(m.json.data.length, 2, 'the provider list is returned as before');
  assert.deepEqual(m.json.studio.models.map((x) => x.id), ['heygen/heygen-avatar-6-turbo']);
  assert.deepEqual(m.json.studio.models[0].price_per_second_usd, { '1080p': 0.05, '2K': 0.0875 });
  assert.equal(m.json.studio.generation_enabled, true);
  w.models = null;
  const none = world({ config: {} }); none.w.models = null;
  assert.equal((await call(none.S, 'GET', '/api/videos/models')).handled, false, 'if the catalog cannot be read the legacy relay answers');
  assert.equal(w.posts.length, 0);
});

test('limits: clip bounds, model allow-list, active jobs', async () => {
  const { S } = world({ config: { max_active_jobs: 1 } });
  const u = await uploads(S);
  assert.equal((await call(S, 'POST', '/api/videos', ME, body(u, { audio_clip: { start_seconds: 500 } }))).json.error, 'start_out_of_range');
  assert.equal((await call(S, 'POST', '/api/videos', ME, body(u, { audio_clip: { duration_seconds: 1 } }))).json.error, 'clip_too_short');
  assert.equal((await call(S, 'POST', '/api/videos', ME, body(u, { top: { model: 'google/veo-3.1' } }))).json.error, 'model_not_allowed');
  assert.equal((await call(S, 'POST', '/api/videos', ME, body(u, { top: { resolution: '4K' } }))).json.error, 'resolution_not_supported');
  const near = await call(S, 'POST', '/api/videos', ME, body(u, { audio_clip: { start_seconds: 195 } }));
  assert.equal(near.json.audio_clip.duration_seconds, 5, 'a clip that runs past the end is shortened, never padded');
  const a = await call(S, 'POST', '/api/videos', ME, body(u, { top: { idempotency_key: 'key-0000000a' } }));
  const b = await call(S, 'POST', '/api/videos', ME, body(u, { top: { idempotency_key: 'key-0000000b' } }));
  assert.equal((await confirmIt(S, a.json)).json.status, 'processing');
  assert.equal((await confirmIt(S, b.json)).json.error, 'too_many_active_jobs');
});

test('real ffmpeg: the cut clip has the requested length', { skip: (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return false; } catch (_) { return 'ffmpeg is not installed here'; } })() }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vsr-'));
  const src = path.join(dir, 'song.mp3');
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=40', '-b:a', '64k', src]);
  const w = { t: 1800000000000, posts: [] };
  const fetch = async (url, opt = {}) => { if (opt.method === 'POST') w.posts.push(1); return { ok: true, status: 200, json: async () => MODELS, text: async () => '{}' }; };
  const S = VS.create({ dataDir: dir, apiKey: 'k', fetch, now: () => w.t, config: { public_input_enabled: true, public_base: 'https://michael1986.com', require_gateway_token: false, trust_email_header: true } });
  const a = await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'audio/mpeg' }, ME), fs.readFileSync(src));
  assert.equal(a.status, 201); assert.ok(Math.abs(a.json.duration_seconds - 40) < 0.5);
  const i = await call(S, 'POST', '/api/videos/uploads', Object.assign({ 'content-type': 'image/png' }, ME), PNG);
  const r = await call(S, 'POST', '/api/videos', ME, body({ a: a.json.upload_id, i: i.json.upload_id }, { audio_clip: { start_seconds: 12, duration_seconds: 10 } }));
  assert.equal(r.status, 201, JSON.stringify(r.json));
  assert.ok(Math.abs(r.json.audio_clip.duration_seconds - 10) < 0.2, 'clip is ' + r.json.audio_clip.duration_seconds);
  assert.ok(r.json.usage.estimated_cost >= 0.5 && r.json.usage.estimated_cost <= 0.51);
  assert.equal(w.posts.length, 0);
  S.close();
});

test('forServer: a start failure switches the studio off instead of breaking the old routes', () => {
  const blocker = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vsf-')), 'not-a-dir');
  fs.writeFileSync(blocker, 'x');
  const old = process.env.MAI_VIDEO_STUDIO_DIR; process.env.MAI_VIDEO_STUDIO_DIR = path.join(blocker, 'studio');
  const log = console.error; console.error = () => {};
  try { assert.equal(VS.forServer({ apiKey: 'k' }), null); assert.equal(VS.forServer({ apiKey: 'k' }), null); }
  finally { console.error = log; if (old === undefined) delete process.env.MAI_VIDEO_STUDIO_DIR; else process.env.MAI_VIDEO_STUDIO_DIR = old; }
});

test('server.js wiring: one hook at the top of the /api/videos block, old code left in place', { skip: fs.existsSync(path.join(__dirname, '..', 'server.js')) ? false : 'server.js is not next to this test' }, () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');
  const count = (s) => src.split(s).length - 1;
  const block = 'if (req.url && req.url.startsWith("/api/videos")) {\n';
  assert.equal(count(block), 1);
  assert.ok(src.slice(src.indexOf(block) + block.length).trimStart().startsWith('{ const vs = videoStudio(); if (vs && await vs.handle(req, res, send)) return; }'));
  assert.equal(count('typeof req.vsRaw === "string" ? req.vsRaw : await new Promise('), 1);
  assert.equal(count('const videoStudio = () => require("./videoStudio").forServer('), 1);
  for (const old of ['return relay(await fetch("https://openrouter.ai/api/v1/videos/models"', 'watchVideoJob(vj.id', '/^gen-vid-\\d+-[0-9A-Za-z]{20}$/.test(parts[2])', 'req.url.startsWith("/api/video-merge")']) assert.equal(count(old), 1, old);
});
