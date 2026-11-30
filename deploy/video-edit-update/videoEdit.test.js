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
