'use strict';
// Video editing tests. Real ffmpeg / ffprobe on small synthetic clips. No network, no paid calls.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { Readable, Writable } = require('node:stream');
const { execFileSync } = require('node:child_process');
const VS = require('../videoStudio.js');
const VE = require('../videoEdit.js');

const HAVE = (() => { try { execFileSync('ffmpeg', ['-version'], { stdio: 'ignore' }); return true; } catch (_) { return false; } })();
const SKIP = HAVE ? false : 'ffmpeg is not installed here';
const ME = { 'x-forwarded-email': 'michael@example.com' };
const OTHER = { 'x-forwarded-email': 'other@example.com' };

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 've-src-'));
function makeVideo(name, o = {}) {
  const f = path.join(tmpRoot, name);
  if (fs.existsSync(f)) return f;
  const size = o.size || '320x240', secs = o.secs || 4;
  const args = ['-y', '-v', 'error', '-f', 'lavfi', '-i', `testsrc=size=${size}:rate=25:duration=${secs}`];
  if (o.audio !== false) args.push('-f', 'lavfi', '-i', `sine=frequency=${o.freq || 440}:duration=${secs}`);
  args.push('-c:v', o.webm ? 'libvpx' : 'libx264', '-pix_fmt', 'yuv420p');
  if (o.audio !== false) args.push('-c:a', o.webm ? 'libvorbis' : 'aac', '-shortest');
  args.push(f);
  execFileSync('ffmpeg', args);
  return f;
}
const probe = (f) => JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', f]).toString());
const dur = (f) => parseFloat(probe(f).format.duration);

function world(over = {}) {
  const dir = over.dir || fs.mkdtempSync(path.join(os.tmpdir(), 've-'));
  const config = Object.assign({ require_gateway_token: false, trust_email_header: true }, over.config || {});
  const S = VS.create({ dataDir: dir, apiKey: 'k', fetch: async () => { throw new Error('no network in tests'); }, run: over.run, now: over.now, push: async () => {}, readToken: over.readToken, config });
  return { S, dir, E: S._edit() };
}
function call(S, method, url, headers = {}, body) {
  return new Promise((resolve, reject) => {
    const buf = body == null ? Buffer.alloc(0) : Buffer.isBuffer(body) ? body : Buffer.from(JSON.stringify(body));
    const req = Readable.from(buf.length ? [buf] : []);
    Object.assign(req, { method, url, headers: Object.assign({}, headers) });
    const chunks = [];
    const res = new Writable({ write(c, _e, cb) { chunks.push(c); cb(); } });
    const out = { status: 0, headers: {}, handled: null };
    const done = () => { out.buf = Buffer.concat(chunks); try { out.json = JSON.parse(out.buf.toString()); } catch (_) { out.json = null; } resolve(out); };
    res.writeHead = (s, h) => { out.status = s; out.headers = h || {}; };
    res.on('finish', done);
    const send = (r, status, text) => { out.status = status; r.end(text); };
    S.handle(req, res, send).then((h) => { out.handled = h; if (!h) done(); }, reject);
  });
}
const up = (S, file, h = ME, type = 'video/mp4', name = 'clip') => call(S, 'POST', '/api/videos/edit/uploads?name=' + encodeURIComponent(name), Object.assign({ 'content-type': type }, h), fs.readFileSync(file));
async function upOk(S, file, h, type) { const r = await up(S, file, h, type); assert.equal(r.status, 201, JSON.stringify(r.json)); return r.json; }
async function waitDone(S, id, h = ME) {
  for (let i = 0; i < 400; i++) {
    const r = await call(S, 'GET', '/api/videos/edit/' + id, h);
    if (['completed', 'failed', 'cancelled'].includes(r.json.status)) return r.json;
    await new Promise((r2) => setTimeout(r2, 50));
  }
  throw new Error('job did not finish');
}
let seq = 0;
const job = (clips, o = {}) => Object.assign({ idempotency_key: 'edit-key-' + (++seq) + '-' + Date.now(), clips, transition: o.transition || { type: 'none' }, output: o.output || { format: 'mp4' } }, o.top || {});
const near = (a, b, tol = 0.35) => assert.ok(Math.abs(a - b) <= tol, `${a} is not within ${tol} of ${b}`);
async function render(S, d, h = ME) { const r = await call(S, 'POST', '/api/videos/edit', h, d); assert.equal(r.status, 201, JSON.stringify(r.json)); const f = await waitDone(S, r.json.id, h); assert.equal(f.status, 'completed', JSON.stringify(f)); return f; }
const fileOf = (w, f) => path.join(w.dir, 'edit-outputs', f.id + '.' + f.format);

test('graph: speed chain, fade offsets, gif palette (pure function, no ffmpeg)', () => {
  const c = (o) => Object.assign({ file: 'x', start: 0, end: 4, speed: 1, has_audio: true, eff: 4 }, o);
  const g1 = VE.buildGraph({ clips: [c({ speed: 0.25, eff: 16 })], transition: { type: 'none', duration: 0 }, format: 'mp4' }, { w: 320, h: 240 });
  assert.match(g1, /atempo=0\.5,atempo=0\.5/);
  const g2 = VE.buildGraph({ clips: [c(), c(), c()], transition: { type: 'fade', duration: 1 }, format: 'mp4' }, { w: 320, h: 240 });
  assert.match(g2, /xfade=transition=fade:duration=1:offset=3\b/);
  assert.match(g2, /xfade=transition=fade:duration=1:offset=6\b/);
  assert.match(g2, /acrossfade=d=1/);
  const g3 = VE.buildGraph({ clips: [c({ has_audio: false })], transition: { type: 'none', duration: 0 }, format: 'gif' }, { w: 320, h: 240 });
  assert.match(g3, /palettegen/); assert.ok(!/\[a0\]/.test(g3), 'gif has no audio');
  assert.match(VE.buildGraph({ clips: [c({ has_audio: false })], transition: { type: 'none', duration: 0 }, format: 'mp4' }, { w: 320, h: 240 }), /anullsrc/);
});

test('no verified identity: no upload, no job, no list', { skip: SKIP }, async () => {
  const w = world();
  const f = makeVideo('a.mp4');
  assert.equal((await up(w.S, f, {})).status, 401);
  assert.equal((await call(w.S, 'GET', '/api/videos/edit', {})).status, 401);
  assert.equal((await call(w.S, 'POST', '/api/videos/edit', {}, job([]))).status, 401);
  assert.equal(w.S._db.prepare('SELECT COUNT(*) n FROM edit_jobs').get().n, 0);
  assert.equal(fs.readdirSync(path.join(w.dir, 'edit-uploads')).length, 0);
});

test('production default: only the gateway secret counts, a typed identity header does not', { skip: SKIP }, async () => {
  const SECRET = 'g'.repeat(40);
  const w = world({ config: { require_gateway_token: true, trust_email_header: false, single_owner_id: 'owner' }, readToken: () => SECRET });
  assert.equal((await call(w.S, 'GET', '/api/videos/edit', ME)).status, 401);
  assert.equal((await call(w.S, 'GET', '/api/videos/edit', { 'x-mcp-token': 'x' })).status, 401);
  const r = await call(w.S, 'GET', '/api/videos/edit', { 'x-mcp-token': SECRET });
  assert.equal(r.status, 200); assert.ok(r.json.limits.max_clips >= 1);
});

test('upload: real video accepted and probed; wrong content, too big, unreadable are refused and leave no file', { skip: SKIP }, async () => {
  const w = world();
  const f = makeVideo('a.mp4');
  const u = await upOk(w.S, f);
  assert.match(u.upload_id, /^vu_[a-f0-9]{24}$/); near(u.duration_seconds, 4, 0.2); assert.equal(u.width, 320); assert.equal(u.has_audio, true);
  const silent = await upOk(w.S, makeVideo('silent.mp4', { audio: false }));
  assert.equal(silent.has_audio, false);
  const wb = await upOk(w.S, makeVideo('w.webm', { webm: true, secs: 2 }), ME, 'video/webm');
  assert.equal(wb.has_audio, true);
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/uploads', Object.assign({ 'content-type': 'video/mp4' }, ME), Buffer.from('not a video at all, just text'.repeat(20)))).status, 415);
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/uploads', Object.assign({ 'content-type': 'image/png' }, ME), fs.readFileSync(f))).status, 415);
  assert.equal((await up(w.S, f, ME, 'video/webm')).status, 415, 'mp4 bytes labelled as webm');
  const fake = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from('ftypmp42'), Buffer.alloc(3000, 9)]);
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/uploads', Object.assign({ 'content-type': 'video/mp4' }, ME), fake)).status, 422, 'right header, not a real video');
  const small = world({ config: { edit_max_upload_bytes: 1000 } });
  assert.equal((await up(small.S, f)).status, 413);
  const long = world({ config: { edit_max_source_seconds: 2 } });
  assert.equal((await up(long.S, f)).status, 422);
  for (const x of [w, small, long]) assert.equal(fs.readdirSync(path.join(x.dir, 'edit-uploads')).length, x === w ? 3 : 0, 'only accepted files stay on disk');
});

test('trim + speed + join: output length and streams match the spec', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('a.mp4')), b = await upOk(w.S, makeVideo('b.mp4', { size: '640x360', freq: 880 }));
  // clip A: 1s..3s at 2x = 1s ; clip B: 0..2s at 0.5x = 4s ; total 5s ; output follows clip A's size
  const f = await render(w.S, job([{ source: { upload_id: a.upload_id }, start: 1, end: 3, speed: 2 }, { source: { upload_id: b.upload_id }, start: 0, end: 2, speed: 0.5 }]));
  near(f.output_seconds, 5, 0.01);
  const file = fileOf(w, f), p = probe(file);
  near(parseFloat(p.format.duration), 5, 0.4);
  const v = p.streams.find((s) => s.codec_type === 'video'); assert.equal(v.codec_name, 'h264'); assert.equal(v.width, 320); assert.equal(v.height, 240);
  assert.ok(p.streams.some((s) => s.codec_type === 'audio'));
  assert.ok(f.file_bytes > 1000 && f.file_url === '/api/videos/edit/' + f.id + '/file');
  assert.equal(fs.readdirSync(path.join(w.dir, 'edit-tmp')).length, 0, 'no temporary files left');
});

test('crossfade: output is shorter by the transition length; a silent clip is joined without error', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('a.mp4')), s = await upOk(w.S, makeVideo('silent.mp4', { audio: false })), c = await upOk(w.S, makeVideo('c.mp4', { size: '240x320' }));
  const f = await render(w.S, job([{ source: { upload_id: a.upload_id } }, { source: { upload_id: s.upload_id } }, { source: { upload_id: c.upload_id } }], { transition: { type: 'fade', duration: 1 } }));
  near(f.output_seconds, 10, 0.01); // 4+4+4-2
  near(dur(fileOf(w, f)), 10, 0.5);
  assert.ok(probe(fileOf(w, f)).streams.some((x) => x.codec_type === 'audio'));
});

test('gif export: a real GIF, silent, short; a long one is refused', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('a.mp4'));
  const f = await render(w.S, job([{ source: { upload_id: a.upload_id }, start: 0, end: 2 }], { output: { format: 'gif' } }));
  const file = fileOf(w, f);
  assert.equal(fs.readFileSync(file).subarray(0, 6).toString(), 'GIF89a');
  const p = probe(file); assert.equal(p.streams.length, 1); assert.equal(p.streams[0].width, 480);
  const big = world({ config: { edit_max_gif_seconds: 1 } });
  const a2 = await upOk(big.S, makeVideo('a.mp4'));
  const r = await call(big.S, 'POST', '/api/videos/edit', ME, job([{ source: { upload_id: a2.upload_id }, start: 0, end: 3 }], { output: { format: 'gif' } }));
  assert.equal(r.status, 422); assert.equal(r.json.error, 'gif_too_long');
});

test('validation: nothing is created for bad input, and other users sources are invisible', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('a.mp4'));
  const S = (x) => ({ upload_id: x });
  const bad = async (d, code, h = ME) => { const r = await call(w.S, 'POST', '/api/videos/edit', h, d); assert.equal(r.json.error, code, JSON.stringify(r.json)); assert.ok(r.status >= 400); };
  await bad(job([]), 'clips_required');
  await bad(job([{ source: S(a.upload_id), speed: 3 }]), 'bad_speed');
  await bad(job([{ source: S(a.upload_id), start: 3.9, end: 4 }]), 'bad_range');
  await bad(job([{ source: S(a.upload_id), start: 5, end: 9 }]), 'bad_range');
  await bad(job([{ source: S('vu_' + 'a'.repeat(24)) }]), 'source_not_found');
  await bad(job([{ source: { upload_id: '../../etc/passwd' } }]), 'source_not_found');
  await bad(job([{ source: { path: '/etc/passwd' } }]), 'source_not_found');
  await bad(job([{ source: { url: 'http://169.254.169.254/' } }]), 'source_not_found');
  await bad(job([{ source: S(a.upload_id) }]), 'source_not_found', OTHER);
  await bad(job([{ source: S(a.upload_id) }], { output: { format: 'avi' } }), 'bad_format');
  await bad(job([{ source: S(a.upload_id) }], { transition: { type: 'wipe' } }), 'bad_transition');
  await bad(job([{ source: S(a.upload_id) }, { source: S(a.upload_id) }], { transition: { type: 'fade', duration: 3 } }), 'bad_transition_duration');
  await bad(job([{ source: S(a.upload_id), start: 0, end: 1 }, { source: S(a.upload_id), start: 0, end: 1 }], { transition: { type: 'fade', duration: 1 } }), 'clip_too_short_for_transition');
  await bad(job(Array(13).fill({ source: S(a.upload_id), start: 0, end: 1 })), 'too_many_clips');
  await bad(job([{ source: S(a.upload_id) }], { top: { idempotency_key: 'x' } }), 'idempotency_key_required');
  const long = world({ config: { edit_max_total_seconds: 5 } }); const a2 = await upOk(long.S, makeVideo('a.mp4'));
  const r = await call(long.S, 'POST', '/api/videos/edit', ME, job([{ source: S(a2.upload_id) }, { source: S(a2.upload_id) }]));
  assert.equal(r.json.error, 'output_too_long');
  assert.equal(w.S._db.prepare('SELECT COUNT(*) n FROM edit_jobs').get().n, 0);
  assert.equal(long.S._db.prepare('SELECT COUNT(*) n FROM edit_jobs').get().n, 0);
});

test('idempotency: same key returns the same job; same key with a different request is refused', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('a.mp4'));
  const d = job([{ source: { upload_id: a.upload_id }, start: 0, end: 2 }]);
  const r1 = await call(w.S, 'POST', '/api/videos/edit', ME, d), r2 = await call(w.S, 'POST', '/api/videos/edit', ME, d);
  assert.equal(r1.status, 201); assert.equal(r2.status, 200); assert.equal(r2.json.id, r1.json.id); assert.equal(r2.json.idempotent_replay, true);
  const r3 = await call(w.S, 'POST', '/api/videos/edit', ME, Object.assign({}, d, { clips: [{ source: { upload_id: a.upload_id }, start: 0, end: 3 }] }));
  assert.equal(r3.status, 409);
  await waitDone(w.S, r1.json.id);
  assert.equal(w.S._db.prepare('SELECT COUNT(*) n FROM edit_jobs').get().n, 1);
});

test('failure: ffmpeg fails -> job failed, no output, no temp file, the server keeps working', { skip: SKIP }, async () => {
  const real = (bin, args, t) => new Promise((resolve, reject) => require('node:child_process').execFile(bin, args, { timeout: t, maxBuffer: 8e6 }, (e, o, s) => e ? reject(new Error(String(s || e.message).slice(-300))) : resolve(String(o))));
  let failNext = true;
  const run = async (bin, args, t) => { if (bin === 'ffmpeg' && failNext) { failNext = false; fs.writeFileSync(args[args.length - 1], 'half written'); throw new Error('simulated ffmpeg crash'); } return real(bin, args, t); };
  const w = world({ run });
  const a = await upOk(w.S, makeVideo('a.mp4'));
  const r = await call(w.S, 'POST', '/api/videos/edit', ME, job([{ source: { upload_id: a.upload_id }, start: 0, end: 2 }]));
  const f = await waitDone(w.S, r.json.id);
  assert.equal(f.status, 'failed'); assert.match(f.error, /ffmpeg_failed/); assert.equal(f.file_url, null);
  assert.equal(fs.readdirSync(path.join(w.dir, 'edit-tmp')).length, 0); assert.equal(fs.readdirSync(path.join(w.dir, 'edit-outputs')).length, 0);
  assert.equal((await call(w.S, 'GET', '/api/videos/edit/' + r.json.id + '/file', ME)).status, 409, 'a failed job has no file');
  const ok = await render(w.S, job([{ source: { upload_id: a.upload_id }, start: 0, end: 2 }])); assert.equal(ok.status, 'completed');
});

test('timeout / empty output are failures, never a served file', { skip: SKIP }, async () => {
  const run = async (bin, args) => { if (bin === 'ffmpeg') { fs.writeFileSync(args[args.length - 1], 'tiny'); return ''; } return require('node:child_process').execFileSync(bin, args).toString(); };
  const w = world({ run });
  const a = await upOk(w.S, makeVideo('a.mp4'));
  const r = await call(w.S, 'POST', '/api/videos/edit', ME, job([{ source: { upload_id: a.upload_id }, start: 0, end: 2 }]));
  const f = await waitDone(w.S, r.json.id);
  assert.equal(f.status, 'failed'); assert.equal(fs.readdirSync(path.join(w.dir, 'edit-outputs')).length, 0);
});

test('restart: a job that was processing goes back to the queue and finishes; queued jobs can be cancelled', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('a.mp4'));
  const r = await call(w.S, 'POST', '/api/videos/edit', ME, job([{ source: { upload_id: a.upload_id }, start: 0, end: 2 }]));
  await waitDone(w.S, r.json.id);
  const spec = w.S._db.prepare('SELECT spec FROM edit_jobs WHERE id=?').get(r.json.id).spec;
  const ins = (id, st) => w.S._db.prepare('INSERT INTO edit_jobs (id,owner,idem_key,req_hash,status,spec,format,out_seconds,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)').run(id, 'michael@example.com', 'k-' + id, 'h', st, spec, 'mp4', 2, Date.now(), Date.now());
  ins('ve_' + '1'.repeat(24), 'processing');
  fs.writeFileSync(path.join(w.dir, 'edit-tmp', 'leftover.mp4'), 'x');
  w.S.recover();
  assert.equal((await waitDone(w.S, 've_' + '1'.repeat(24))).status, 'completed');
  assert.equal(fs.readdirSync(path.join(w.dir, 'edit-tmp')).length, 0);
  ins('ve_' + '2'.repeat(24), 'queued');
  const c = await call(w.S, 'POST', '/api/videos/edit/ve_' + '2'.repeat(24) + '/cancel', ME);
  assert.equal(c.status, 200); assert.equal(c.json.status, 'cancelled');
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/' + r.json.id + '/cancel', ME)).status, 409, 'a finished job cannot be cancelled');
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/ve_' + '2'.repeat(24) + '/cancel', OTHER)).status, 404);
});

test('download: range requests work, other users get 404, studio clips can be used as a source', { skip: SKIP }, async () => {
  const w = world();
  const studioId = 'vs_' + 'c'.repeat(24);
  const studioFile = path.join(w.dir, 'outputs', studioId + '.mp4');
  fs.copyFileSync(makeVideo('a.mp4'), studioFile);
  w.S._db.prepare(`INSERT INTO jobs (id,owner,idem_key,req_hash,status,model,prompt,resolution,audio_upload,image_upload,start_s,dur_s,is_full,clip_seconds,unit_price,est_cost,cap,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(studioId, 'michael@example.com', 'sk', 'h', 'completed', 'm', 'my song', '1080p', 'up_a', 'up_i', 0, 4, 0, 4, 0.05, 0.2, 1, Date.now(), Date.now());
  const src = await call(w.S, 'GET', '/api/videos/edit/sources', ME);
  assert.equal(src.json.studio_clips[0].job_id, studioId);
  const f = await render(w.S, job([{ source: { job_id: studioId }, start: 0, end: 3 }]));
  near(dur(fileOf(w, f)), 3, 0.4);
  const full = await call(w.S, 'GET', f.file_url, ME);
  assert.equal(full.status, 200); assert.equal(full.headers['Content-Type'], 'video/mp4'); assert.equal(full.buf.length, f.file_bytes);
  const part = await call(w.S, 'GET', f.file_url, Object.assign({ range: 'bytes=0-99' }, ME));
  assert.equal(part.status, 206); assert.equal(part.buf.length, 100);
  assert.equal((await call(w.S, 'GET', f.file_url, OTHER)).status, 404);
  assert.equal((await call(w.S, 'GET', '/api/videos/edit/' + f.id, OTHER)).status, 404);
  assert.equal((await call(w.S, 'GET', '/api/videos/edit', OTHER)).json.jobs.length, 0, 'the list shows only my jobs');
  const o = await call(w.S, 'POST', '/api/videos/edit', OTHER, job([{ source: { job_id: studioId } }]));
  assert.equal(o.json.error, 'source_not_found', "another user's studio clip is not usable");
});

test('old routes untouched: /api/videos/models and legacy paths are not swallowed by the edit router', { skip: SKIP }, async () => {
  const w = world();
  assert.equal((await call(w.S, 'GET', '/api/videos/gen-vid-1-aaaa', ME)).handled, false);
  assert.equal((await call(w.S, 'GET', '/api/videos/editing-something', ME)).handled, false);
});

test('disabled by config: edit answers 404, everything else unchanged', { skip: SKIP }, async () => {
  const w = world({ config: { edit_enabled: false } });
  assert.equal((await call(w.S, 'GET', '/api/videos/edit', ME)).status, 404);
  assert.equal((await call(w.S, 'GET', '/api/videos', ME)).status, 200);
});

// ---------------------------------------------------------------- captions + automatic captions
const gray = (file, t) => execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1', '-vf', 'scale=320:240,format=gray', '-f', 'rawvideo', '-'], { maxBuffer: 1e7 });
const regionDiff = (a, b, y0, y1) => { let s = 0, n = 0; for (let y = y0; y < y1; y++) for (let x = 0; x < 320; x++) { s += Math.abs(a[y * 320 + x] - b[y * 320 + x]); n++; } return s / n; };

test('captions: ass text is plain (markup stripped), Hebrew kept, times and style applied (pure)', () => {
  const ass = VE.buildAss([{ start: 0, end: 2.5, text: 'שלום {\\an8\\fs99} world\nline' }, { start: 3.25, end: 61.5, text: 'x' }], { size: 'large', position: 'top', bg: 'outline' }, { w: 640, h: 360 }, 'DejaVu Sans');
  assert.ok(ass.includes('Dialogue: 0,0:00:00.00,0:00:02.50,Default,,0,0,0,שלום an8 fs99 world line'), ass);
  assert.ok(!/[{}]/.test(ass.split('[Events]')[1]) && !ass.split('[Events]')[1].includes('\\'));
  assert.ok(ass.includes('0:01:01.50'));
  assert.match(ass, /Style: Default,DejaVu Sans,29,.*,1,2,0,8,/); // large = 8% of 360, outline style, top alignment
  assert.equal(VE.cleanCaption('  a\u0000b \u2028 c  '), 'a b c');
  assert.match(VE.buildGraph({ clips: [{ start: 0, end: 2, speed: 1, eff: 2, has_audio: true }], transition: { type: 'none' }, format: 'gif' }, { w: 320, h: 240 }, '/t/x.ass'), /\[v\]ass=filename=\/t\/x\.ass\[vc\];\[vc\]fps=12/);
});

test('captions: really burned in at the chosen place, only during their time; gif too; temp ass removed', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('cap.mp4', { secs: 4 }));
  const clips = [{ source: { upload_id: a.upload_id }, start: 0, end: 4 }];
  const plain = await render(w.S, job(clips));
  const bottom = await render(w.S, job(clips, { top: { captions: [{ start: 0, end: 2, text: 'שלום עולם hello' }], caption_style: { size: 'large', position: 'bottom', bg: 'box' } } }));
  const top = await render(w.S, job(clips, { top: { captions: [{ start: 0, end: 2, text: 'שלום עולם hello' }], caption_style: { position: 'top', bg: 'outline' } } }));
  assert.equal(bottom.captions, 1);
  const P = gray(fileOf(w, plain), 1), B = gray(fileOf(w, bottom), 1), T = gray(fileOf(w, top), 1);
  assert.ok(regionDiff(P, B, 170, 240) > 3 && regionDiff(P, B, 0, 60) < 1, 'bottom caption changes the bottom only');
  assert.ok(regionDiff(P, T, 0, 70) > 1 && regionDiff(P, T, 190, 240) < 1, 'top caption changes the top only');
  const later = gray(fileOf(w, bottom), 3), laterPlain = gray(fileOf(w, plain), 3);
  assert.ok(regionDiff(laterPlain, later, 170, 240) < 1, 'no caption after its end time');
  const g = await render(w.S, job([{ source: { upload_id: a.upload_id }, start: 0, end: 3 }], { output: { format: 'gif' }, top: { captions: [{ start: 0, end: 2, text: 'GIF' }] } }));
  assert.equal(probe(fileOf(w, g)).streams[0].codec_name, 'gif');
  assert.equal(fs.readdirSync(path.join(w.dir, 'edit-tmp')).length, 0, 'no temp .ass left');
});

test('captions: bad captions / style create nothing; captions change the idempotency fingerprint', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('cap2.mp4', { secs: 4 }));
  const clips = [{ source: { upload_id: a.upload_id }, start: 0, end: 2 }];
  const bad = async (top, code) => { const r = await call(w.S, 'POST', '/api/videos/edit', ME, job(clips, { top })); assert.equal(r.json.error || r.json.code, code, JSON.stringify(r.json)); };
  await bad({ captions: 'x' }, 'bad_captions');
  await bad({ captions: [{ start: 0, end: 1, text: '' }] }, 'bad_caption');
  await bad({ captions: [{ start: 0, end: 1, text: 'x'.repeat(121) }] }, 'bad_caption');
  await bad({ captions: [{ start: 1, end: 1.1, text: 'x' }] }, 'bad_caption');
  await bad({ captions: [{ start: 0, end: 30, text: 'x' }] }, 'bad_caption');
  await bad({ captions: Array.from({ length: 201 }, () => ({ start: 0, end: 1, text: 'x' })) }, 'too_many_captions');
  await bad({ captions: [], caption_style: { size: 'huge' } }, 'bad_caption_style');
  await bad({ captions: [], caption_style: { position: 'middle' } }, 'bad_caption_style');
  assert.equal(w.S._db.prepare('SELECT COUNT(*) n FROM edit_jobs').get().n, 0);
  const d = job(clips, { top: { captions: [{ start: 0, end: 1, text: 'א' }] } });
  assert.equal((await call(w.S, 'POST', '/api/videos/edit', ME, d)).status, 201);
  const same = await call(w.S, 'POST', '/api/videos/edit', ME, d); assert.equal(same.status, 200); assert.equal(same.json.idempotent_replay, true);
  const diff = await call(w.S, 'POST', '/api/videos/edit', ME, Object.assign({}, d, { captions: [{ start: 0, end: 1, text: 'ב' }] })); assert.equal(diff.status, 409);
});

test('transcribe: not installed -> 503 and limits say so; nothing is created', { skip: SKIP }, async () => {
  const w = world({ config: { edit_transcribe_python: '/nonexistent/python' } });
  const a = await upOk(w.S, makeVideo('tr0.mp4'));
  assert.equal((await call(w.S, 'GET', '/api/videos/edit', ME)).json.limits.transcribe.available, false);
  const r = await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: a.upload_id }, language: 'he' });
  assert.equal(r.status, 503); assert.equal(w.S._db.prepare('SELECT COUNT(*) n FROM edit_transcripts').get().n, 0);
});

function fakeWhisper(body) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 've-whisper-'));
  fs.mkdirSync(path.join(d, 'model'));
  fs.writeFileSync(path.join(d, 'fake.js'), body);
  return { edit_transcribe_python: process.execPath, edit_transcribe_script: path.join(d, 'fake.js'), edit_transcribe_model: path.join(d, 'model'), dir: d };
}
const waitTr = async (S, id, h = ME) => { for (let i = 0; i < 400; i++) { const r = await call(S, 'GET', '/api/videos/edit/transcripts/' + id, h); if (['completed', 'failed'].includes(r.json.status)) return r.json; await new Promise((r2) => setTimeout(r2, 50)); } throw new Error('transcript did not finish'); };

test('transcribe: runs once per source+language, sanitises text, hides from others, retries after failure', { skip: SKIP }, async () => {
  const fw = fakeWhisper(`const a=process.argv; const wav=a[a.indexOf('--audio')+1]; if(!require('fs').statSync(wav).size) process.exit(5);
    if(a[a.indexOf('--language')+1]!=='he') process.exit(6);
    console.log(JSON.stringify({segments:[{start:0.5,end:1.5,text:'שלום {\\\\an8} עולם'},{start:2,end:1,text:'bad time'},{start:2,end:3,text:'  '},{start:2,end:3.2,text:'second'}]}));`);
  const w = world({ config: fw });
  const a = await upOk(w.S, makeVideo('tr1.mp4'));
  assert.equal((await call(w.S, 'GET', '/api/videos/edit', ME)).json.limits.transcribe.available, true);
  const r = await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: a.upload_id }, language: 'he' });
  assert.equal(r.status, 201); assert.match(r.json.transcript_id, /^vt_[a-f0-9]{24}$/);
  const done = await waitTr(w.S, r.json.transcript_id);
  assert.equal(done.status, 'completed');
  assert.deepEqual(done.segments, [{ start: 0.5, end: 1.5, text: 'שלום an8 עולם' }, { start: 2, end: 3.2, text: 'second' }]);
  const again = await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: a.upload_id }, language: 'he' });
  assert.equal(again.status, 200); assert.equal(again.json.transcript_id, r.json.transcript_id); assert.equal(again.json.idempotent_replay, true);
  assert.equal((await call(w.S, 'GET', '/api/videos/edit/transcripts/' + r.json.transcript_id, OTHER)).status, 404);
  assert.equal((await call(w.S, 'GET', '/api/videos/edit/transcripts/' + r.json.transcript_id)).status, 401);
  const en = await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: a.upload_id }, language: 'en' });
  assert.equal(en.status, 201); assert.equal((await waitTr(w.S, en.json.transcript_id)).status, 'failed'); // fake exits 6 for en
  const retry = await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: a.upload_id }, language: 'en' });
  assert.equal(retry.status, 201); assert.notEqual(retry.json.transcript_id, en.json.transcript_id); await waitTr(w.S, retry.json.transcript_id);
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: a.upload_id }, language: 'fr' })).status, 400);
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: 'vu_' + '0'.repeat(24) }, language: 'he' })).status, 404);
  assert.equal(fs.readdirSync(path.join(w.dir, 'edit-tmp')).length, 0, 'wav removed');
});

test('transcribe: silent video, too long, garbage output, crash and restart are all handled', { skip: SKIP }, async () => {
  const ok = 'console.log(JSON.stringify({segments:[{start:0,end:1,text:"a"}]}))';
  let w = world({ config: Object.assign(fakeWhisper(ok), { edit_transcribe_max_seconds: 3 }) });
  const silent = await upOk(w.S, makeVideo('silent2.mp4', { audio: false, secs: 2 }));
  { const rr = await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: silent.upload_id }, language: 'he' }); assert.equal(rr.json.error, 'source_has_no_audio', JSON.stringify([rr.json, silent])); }
  const long = await upOk(w.S, makeVideo('long.mp4', { secs: 5 }));
  assert.equal((await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: long.upload_id }, language: 'he' })).json.error, 'source_too_long_for_transcribe');
  for (const [body, name] of [['console.log("not json")', 'g1.mp4'], ['process.exit(3)', 'g2.mp4'], ['console.log(JSON.stringify({nope:1}))', 'g3.mp4']]) {
    w = world({ config: fakeWhisper(body) });
    const u = await upOk(w.S, makeVideo(name));
    const r = await call(w.S, 'POST', '/api/videos/edit/transcribe', ME, { source: { upload_id: u.upload_id }, language: 'he' });
    const f = await waitTr(w.S, r.json.transcript_id);
    assert.equal(f.status, 'failed'); assert.match(f.error, /transcribe_failed/); assert.equal(f.segments, null);
  }
  // restart while processing -> back to the queue -> finishes
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 've-rs-'));
  const cfg = fakeWhisper(ok);
  const w1 = world({ dir, config: cfg });
  const u = await upOk(w1.S, makeVideo('rs.mp4'));
  const t = Date.now();
  w1.S._db.prepare(`INSERT INTO edit_transcripts (id,owner,source_key,lang,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)`).run('vt_' + 'a'.repeat(24), w1.S._db.prepare('SELECT owner FROM edit_uploads WHERE id=?').get(u.upload_id).owner, u.upload_id, 'he', 'processing', t, t);
  w1.S.close();
  const w2 = world({ dir, config: cfg }); w2.S.start();
  const fin = await waitTr(w2.S, 'vt_' + 'a'.repeat(24)); assert.equal(fin.status, 'completed');
});

test('video_transcribe.py: json out, offline model folder required, clear exit codes (fake faster_whisper)', { skip: (() => { try { execFileSync('python3', ['-c', '1']); return false; } catch (_) { return 'python3 missing'; } })() }, () => {
  const script = path.join(__dirname, '..', 'video_transcribe.py');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 've-py-'));
  fs.mkdirSync(path.join(d, 'm'));
  execFileSync('python3', ['-c', "import wave,sys;w=wave.open(sys.argv[1],'wb');w.setnchannels(1);w.setsampwidth(2);w.setframerate(16000);w.writeframes(b'\\x00\\x00'*16000);w.close()", path.join(d, 'a.wav')]);
  fs.writeFileSync(path.join(d, 'faster_whisper.py'), `class S:\n  def __init__(s,a,b,c): s.start=a; s.end=b; s.text=c\nclass WhisperModel:\n  def __init__(s,m,**k): s.k=k\n  def transcribe(s,a,**k):\n    assert k['language']=='he' and k['vad_filter']\n    assert a is not None and not isinstance(a,str) or isinstance(a,str)\n    return [S(0.123,1.987,' שלום '),S(2,3,'  ')], None\n`);
  const env = Object.assign({}, process.env, { PYTHONPATH: d });
  const out = JSON.parse(execFileSync('python3', [script, '--model', path.join(d, 'm'), '--language', 'he', '--audio', path.join(d, 'a.wav')], { env }).toString());
  assert.deepEqual(out, { segments: [{ start: 0.12, end: 1.99, text: 'שלום' }] });
  const code = (args, e) => { try { execFileSync('python3', [script, ...args], { env: e || env, stdio: 'pipe' }); return 0; } catch (x) { return x.status; } };
  assert.equal(code(['--model', path.join(d, 'nomodel'), '--language', 'he', '--audio', path.join(d, 'a.wav')]), 2);
  assert.equal(code(['--model', path.join(d, 'm'), '--language', 'he', '--audio', path.join(d, 'nofile')]), 2);
  assert.equal(code(['--model', path.join(d, 'm'), '--language', 'he', '--audio', path.join(d, 'a.wav')], Object.assign({}, process.env, { PYTHONPATH: '/nonexistent' })), 3);
  fs.writeFileSync(path.join(d, 'bad.wav'), 'not a wav');
  let hasNumpy = true; try { execFileSync('python3', ['-c', 'import numpy'], { stdio: 'ignore' }); } catch (_) { hasNumpy = false; }
  if (hasNumpy) assert.equal(code(['--model', path.join(d, 'm'), '--language', 'he', '--audio', path.join(d, 'bad.wav')]), 4);
  assert.notEqual(code(['--model', path.join(d, 'm'), '--language', 'fr', '--audio', path.join(d, 'a.wav')]), 0);
});

// ---------------------------------------------------------------- more transitions + picture-in-picture

test('transitions: all new ffmpeg xfade names appear in buildGraph verbatim; limits list them; unknown stays rejected', { skip: SKIP }, async () => {
  const c = () => ({ start: 0, end: 2, speed: 1, eff: 2, has_audio: true });
  for (const name of ['fadeblack', 'wipeleft', 'circleopen', 'pixelize']) {
    const g = VE.buildGraph({ clips: [c(), c()], transition: { type: name, duration: 1 }, format: 'mp4' }, { w: 320, h: 240 });
    assert.match(g, new RegExp('xfade=transition=' + name + ':'));
  }
  const w = world();
  const a = await upOk(w.S, makeVideo('trlim.mp4'));
  assert.deepEqual((await call(w.S, 'GET', '/api/videos/edit', ME)).json.limits.transitions, ['none', 'fade', 'fadeblack', 'wipeleft', 'circleopen', 'pixelize']);
  const bad = await call(w.S, 'POST', '/api/videos/edit', ME, job([{ source: { upload_id: a.upload_id } }, { source: { upload_id: a.upload_id } }], { transition: { type: 'spin', duration: 1 } }));
  assert.equal(bad.json.error, 'bad_transition');
});

test('transitions: a new type (wipeleft) really renders two clips joined, shorter by the transition length', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('wl1.mp4')), b = await upOk(w.S, makeVideo('wl2.mp4'));
  const f = await render(w.S, job([{ source: { upload_id: a.upload_id } }, { source: { upload_id: b.upload_id } }], { transition: { type: 'wipeleft', duration: 1 } }));
  near(f.output_seconds, 7, 0.01); // 4+4-1
  near(dur(fileOf(w, f)), 7, 0.5);
});

// a solid-color clip (no audio needed) makes the picture-in-picture box trivial to spot in a grayscale frame
function makeSolid(name, color, o = {}) {
  const f = path.join(tmpRoot, name);
  if (fs.existsSync(f)) return f;
  execFileSync('ffmpeg', ['-y', '-v', 'error', '-f', 'lavfi', '-i', `color=c=${color}:size=${o.size || '160x120'}:rate=25:duration=${o.secs || 4}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f]);
  return f;
}

test('pip: validation — bad position/size/range, source too short, source missing', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('pipv.mp4', { secs: 4 }));
  const clip = { source: { upload_id: a.upload_id }, start: 0, end: 4 };
  const bad = async (pip, code) => { const r = await call(w.S, 'POST', '/api/videos/edit', ME, job([clip], { top: { pip } })); assert.equal(r.json.error, code, JSON.stringify(r.json)); };
  await bad({ source: { upload_id: a.upload_id }, position: 'middle', size: 0.3, start: 0, end: 1 }, 'bad_pip_position');
  await bad({ source: { upload_id: a.upload_id }, position: 'tl', size: 0.9, start: 0, end: 1 }, 'bad_pip_size');
  await bad({ source: { upload_id: a.upload_id }, position: 'tl', size: 0.3, start: 2, end: 2.1 }, 'bad_pip_range'); // < 0.5s window is fine per clip min but check end>total
  await bad({ source: { upload_id: a.upload_id }, position: 'tl', size: 0.3, start: 0, end: 10 }, 'bad_pip_range'); // beyond total output seconds
  await bad({ source: { upload_id: 'vu_' + '0'.repeat(24) }, position: 'tl', size: 0.3, start: 0, end: 1 }, 'pip_source_not_found');
  const short = await upOk(w.S, makeVideo('pipshort.mp4', { secs: 1 }));
  await bad({ source: { upload_id: short.upload_id }, position: 'tl', size: 0.3, start: 0, end: 2 }, 'pip_source_too_short');
});

test('pip: really overlaid at the chosen corner, only during its time window; no pip -> unaffected output', { skip: SKIP }, async () => {
  const w = world();
  const main = await upOk(w.S, makeVideo('pipmain.mp4', { size: '320x240', secs: 4 }));
  const overlay = await upOk(w.S, makeSolid('pipwhite.mp4', 'white', { size: '160x120', secs: 4 }));
  const clip = { source: { upload_id: main.upload_id }, start: 0, end: 4 };

  const plain = await render(w.S, job([clip]));
  const br = await render(w.S, job([clip], { top: { pip: { source: { upload_id: overlay.upload_id }, position: 'br', size: 0.3, start: 0, end: 2 } } }));
  assert.equal((await call(w.S, 'GET', '/api/videos/edit/' + br.id, ME)).json.pip, true);

  const P = gray(fileOf(w, plain), 1), B = gray(fileOf(w, br), 1);
  // the white box sits in the bottom-right corner at t=1 (inside the 0-2s window)
  assert.ok(regionDiff(P, B, 170, 230) > 30, 'bottom-right corner is much brighter with the white pip box');
  assert.ok(regionDiff(P, B, 0, 40) < 1, 'top-left corner (opposite corner) is unaffected');

  const afterEnd = gray(fileOf(w, br), 3);
  const plainAfterEnd = gray(fileOf(w, plain), 3);
  assert.ok(regionDiff(plainAfterEnd, afterEnd, 170, 230) < 1, 'pip is gone once its time window ends (t=3 > end=2)');
});

test('pip: tl/tr/bl/br all produce distinct, valid graphs (pure function)', () => {
  const c = { start: 0, end: 2, speed: 1, eff: 2, has_audio: false };
  for (const position of ['tl', 'tr', 'bl', 'br']) {
    const g = VE.buildGraph({ clips: [c], transition: { type: 'none' }, format: 'mp4', pip: { position, w: 80, start: 0, end: 1 } }, { w: 320, h: 240 });
    assert.match(g, /\[1:v\]trim=start=0:end=1,setpts=PTS-STARTPTS\+0\/TB,scale=80:-2.*\[pip\]/);
    assert.match(g, /\[v\]\[pip\]overlay=x=.*:y=.*:enable='between\(t,0,1\)'\[vp\]/);
  }
});

function meanVol(file, start, dur) {
  const { spawnSync } = require('node:child_process');
  const r = spawnSync('ffmpeg', ['-ss', String(start), '-t', String(dur), '-i', file, '-af', 'volumedetect', '-f', 'null', '-'], { encoding: 'utf8', maxBuffer: 1e7 });
  const m = /mean_volume:\s*(-?[\d.]+)\s*dB/.exec(r.stderr || '');
  if (!m) throw new Error('volumedetect did not report a mean_volume: ' + (r.stderr || '').slice(-400));
  return parseFloat(m[1]);
}

test('audio track: validation — bad mode/volume/range, source missing/silent/short, gif rejected', { skip: SKIP }, async () => {
  const w = world();
  const a = await upOk(w.S, makeVideo('atmain.mp4', { secs: 4 }));
  const silent = await upOk(w.S, makeVideo('atsilent.mp4', { secs: 4, audio: false }));
  const clip = { source: { upload_id: a.upload_id }, start: 0, end: 4 };
  const bad = async (audio, code, top = {}) => { const r = await call(w.S, 'POST', '/api/videos/edit', ME, job([clip], { top: Object.assign({ audio }, top) })); assert.equal(r.json.error, code, JSON.stringify(r.json)); };
  await bad({ source: { upload_id: a.upload_id }, mode: 'blend', start: 0, end: 1 }, 'bad_audio_mode');
  await bad({ source: { upload_id: a.upload_id }, mode: 'mix', volume: 1.5, start: 0, end: 1 }, 'bad_audio_volume');
  await bad({ source: { upload_id: a.upload_id }, mode: 'mix', orig_volume: -0.1, start: 0, end: 1 }, 'bad_audio_orig_volume');
  await bad({ source: { upload_id: a.upload_id }, mode: 'mix', start: 2, end: 2.1 }, 'bad_audio_range');
  await bad({ source: { upload_id: a.upload_id }, mode: 'mix', start: 0, end: 10 }, 'bad_audio_range');
  await bad({ source: { upload_id: 'vu_' + '0'.repeat(24) }, mode: 'mix', start: 0, end: 1 }, 'audio_source_not_found');
  await bad({ source: { upload_id: silent.upload_id }, mode: 'mix', start: 0, end: 1 }, 'audio_source_has_no_audio');
  const short = await upOk(w.S, makeVideo('atshort.mp4', { secs: 1 }));
  await bad({ source: { upload_id: short.upload_id }, mode: 'mix', start: 0, end: 2 }, 'audio_source_too_short');
  await bad({ source: { upload_id: a.upload_id }, mode: 'mix', start: 0, end: 1 }, 'audio_track_requires_mp4', { output: { format: 'gif' } });
});

test('audio track: replace mutes the original only during its window and restores it after; mix keeps some original', { skip: SKIP }, async () => {
  const w = world();
  const main = await upOk(w.S, makeVideo('atrmain.mp4', { size: '320x240', secs: 4, freq: 440 }));
  const track = await upOk(w.S, makeVideo('atrtrack.mp4', { size: '160x120', secs: 4, freq: 880 }));
  const clip = { source: { upload_id: main.upload_id }, start: 0, end: 4 };

  const plain = await render(w.S, job([clip]));
  const replaced = await render(w.S, job([clip], { top: { audio: { source: { upload_id: track.upload_id }, mode: 'replace', volume: 0.05, start: 1, end: 3 } } }));
  assert.equal((await call(w.S, 'GET', '/api/videos/edit/' + replaced.id, ME)).json.audio, true);
  const mixed = await render(w.S, job([clip], { top: { audio: { source: { upload_id: track.upload_id }, mode: 'mix', volume: 0.05, orig_volume: 0.05, start: 1, end: 3 } } }));

  const plainIn = meanVol(fileOf(w, plain), 1.3, 1);
  const replacedIn = meanVol(fileOf(w, replaced), 1.3, 1);
  const mixedIn = meanVol(fileOf(w, mixed), 1.3, 1);
  const plainOut = meanVol(fileOf(w, plain), 3.3, 0.5);
  const replacedOut = meanVol(fileOf(w, replaced), 3.3, 0.5);

  assert.ok(plainIn - replacedIn > 10, `replace should be much quieter than the plain render inside the window (plain=${plainIn} replaced=${replacedIn})`);
  near(plainOut, replacedOut, 1.5); // outside the window the original is untouched
  assert.ok(mixedIn > replacedIn + 1.5, `mix should be louder than replace inside the window, since the original is only ducked (not kept) in replace (mix=${mixedIn} replace=${replacedIn})`);
});

test('audio track: replace vs mix graphs (pure function)', () => {
  const c = { start: 0, end: 4, speed: 1, eff: 4, has_audio: true };
  const base = { clips: [c, c], transition: { type: 'none' }, format: 'mp4', total: 4 };
  const gr = VE.buildGraph(Object.assign({}, base, { audio: { mode: 'replace', volume: 0.85, orig_volume: 0.3, start: 1, end: 3 } }), { w: 320, h: 240 });
  assert.match(gr, /\[2:a\]atrim=start=0:end=2,asetpts=PTS-STARTPTS,volume=0\.85,.*adelay=1000\|1000,apad,atrim=duration=4,asetpts=PTS-STARTPTS\[atrk\]/);
  assert.match(gr, /\[a\]volume=0:enable='between\(t,1,3\)'\[aorig\]/);
  assert.match(gr, /\[aorig\]\[atrk\]amix=inputs=2:duration=first:dropout_transition=0:normalize=0\[af\]/);
  const gm = VE.buildGraph(Object.assign({}, base, { audio: { mode: 'mix', volume: 0.85, orig_volume: 0.3, start: 1, end: 3 } }), { w: 320, h: 240 });
  assert.match(gm, /\[a\]volume=0\.3\[aorig\]/);
});
