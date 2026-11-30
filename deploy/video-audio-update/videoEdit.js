'use strict';
// Video editing (stage 1): trim, join, speed, crossfade, export mp4 / gif with local ffmpeg.
// Loaded by videoStudio.js, which owns the HTTP entry point, identity check, SQLite file and helpers.
// Nothing here calls a paid provider: the only cost is local CPU and disk, so it is bounded by hard limits instead of money caps.
//  - sources are ids of the caller's own uploads / finished studio jobs: no URLs and no paths ever come from the browser;
//  - one ffmpeg job at a time, with a timeout and an output size cap; a half-written output is never served;
//  - the same idempotency key never creates a second job; a restart re-queues unfinished work (it is free to repeat).
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const EDIT_DEFAULTS = {
  edit_enabled: true,
  edit_max_upload_bytes: 300 * 1024 * 1024,
  edit_max_source_seconds: 900,
  edit_max_clips: 12,
  edit_max_total_seconds: 180,
  edit_max_gif_seconds: 15,
  edit_max_out_bytes: 400 * 1024 * 1024,
  edit_job_timeout_ms: 10 * 60 * 1000,
  edit_upload_ttl_min: 24 * 60,
  edit_out_ttl_days: 7,
  edit_max_queued: 3,
  edit_max_captions: 200,
  edit_caption_font: 'DejaVu Sans',
  // automatic captions: local speech recognition (no paid API). Off until a Python with faster-whisper and a model exist.
  edit_transcribe_python: '/opt/michael-ai/whisper/venv/bin/python',
  edit_transcribe_script: '/opt/michael-ai/video_transcribe.py',
  edit_transcribe_model: '/opt/michael-ai/whisper/model',
  edit_transcribe_max_seconds: 600,
  edit_transcribe_timeout_ms: 40 * 60 * 1000,
};
const SPEEDS = [0.25, 0.5, 1, 1.5, 2];
const TRANSITIONS = ['none', 'fade', 'fadeblack', 'wipeleft', 'circleopen', 'pixelize']; // names after 'none' are ffmpeg xfade transition= values, used as-is
const FORMATS = ['mp4', 'gif'];
const PIP_POS = ['tl', 'tr', 'bl', 'br'];
const PIP_SIZE = { min: 0.15, max: 0.6 };
const PIP_MARGIN = 16; // px, fixed corner inset
const AUDIO_MODES = ['replace', 'mix']; // 'replace': original is ducked to silence during the track's window; 'mix': both play, each at its own volume
const AUDIO_VOL = { min: 0, max: 1 };
const CAP_SIZES = { small: 0.045, medium: 0.06, large: 0.08 }; // fraction of the video height
const CAP_POS = ['bottom', 'top'];
const CAP_BG = ['box', 'outline'];
const TR_LANGS = ['he', 'en'];
const MIME = { 'video/mp4': 'mp4', 'video/quicktime': 'mov', 'video/webm': 'webm' };
const rid = (p) => p + crypto.randomBytes(12).toString('hex');
const num = (x) => (typeof x === 'number' && Number.isFinite(x) ? x : null);
const r3 = (x) => Math.round(x * 1000) / 1000;

function sniffVideo(buf) { // magic bytes: do not trust the declared type
  if (buf.length >= 12 && buf.toString('latin1', 4, 8) === 'ftyp') return buf.toString('latin1', 8, 12).startsWith('qt') ? 'mov' : 'mp4';
  if (buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3) return 'webm';
  return '';
}

const assTime = (x) => { const cs = Math.round(x * 100); const h = Math.floor(cs / 360000), m = Math.floor(cs / 6000) % 60, s = Math.floor(cs / 100) % 60; return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`; };
// The text comes from the browser: strip control characters and the characters ASS treats as markup, so it can only ever be plain text.
const cleanCaption = (t) => String(t).replace(/[\u0000-\u001f\u007f\u2028\u2029{}\\]/g, ' ').replace(/\s+/g, ' ').trim();
function buildAss(captions, style, target, font) {
  const size = Math.round(target.h * (CAP_SIZES[style.size] || CAP_SIZES.medium));
  const box = style.bg !== 'outline';
  const align = style.position === 'top' ? 8 : 2;
  const lines = ['[Script Info]', 'ScriptType: v4.00+', `PlayResX: ${target.w}`, `PlayResY: ${target.h}`, 'WrapStyle: 0', 'ScaledBorderAndShadow: yes', '',
    '[V4+ Styles]', 'Format: Name,Fontname,Fontsize,PrimaryColour,OutlineColour,BackColour,Bold,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV',
    `Style: Default,${String(font).replace(/[^\w .-]/g, '')},${size},&H00FFFFFF,&H00000000,&H99000000,1,${box ? 3 : 1},${box ? 2 : Math.max(2, Math.round(size / 12))},0,${align},${Math.round(target.w * 0.05)},${Math.round(target.w * 0.05)},${Math.round(target.h * 0.06)}`,
    '', '[Events]', 'Format: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Text'];
  for (const c of captions) lines.push(`Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,${cleanCaption(c.text)}`);
  return lines.join('\n') + '\n';
}

// ffmpeg filter graph for a validated spec. Pure function: tested without running ffmpeg.
function buildGraph(spec, target, assPath) {
  const { clips, transition, format, pip, audio } = spec;
  const W = target.w, H = target.h;
  const withAudio = format === 'mp4';
  const parts = [];
  clips.forEach((c, i) => {
    parts.push(`[${i}:v]trim=start=${c.start}:end=${c.end},setpts=(PTS-STARTPTS)/${c.speed},fps=30,scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p[v${i}]`);
    if (!withAudio) return;
    if (c.has_audio) {
      let tempo = c.speed === 1 ? '' : (c.speed < 0.5 ? 'atempo=0.5,atempo=' + (c.speed / 0.5) + ',' : 'atempo=' + c.speed + ',');
      parts.push(`[${i}:a]atrim=start=${c.start}:end=${c.end},asetpts=PTS-STARTPTS,${tempo}aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
    } else {
      parts.push(`anullsrc=r=44100:cl=stereo,atrim=duration=${c.eff},asetpts=PTS-STARTPTS,aformat=sample_fmts=fltp:channel_layouts=stereo[a${i}]`);
    }
  });
  const n = clips.length;
  if (n === 1) {
    parts.push('[v0]null[v]');
    if (withAudio) parts.push('[a0]anull[a]');
  } else if (transition.type === 'none') {
    parts.push(clips.map((_, i) => `[v${i}]` + (withAudio ? `[a${i}]` : '')).join('') + `concat=n=${n}:v=1:a=${withAudio ? 1 : 0}[v]` + (withAudio ? '[a]' : ''));
  } else {
    const td = transition.duration;
    let cum = clips[0].eff, vin = '[v0]', ain = '[a0]';
    for (let i = 1; i < n; i++) {
      const last = i === n - 1;
      parts.push(`${vin}[v${i}]xfade=transition=${transition.type}:duration=${td}:offset=${r3(cum - td)}[${last ? 'v' : 'x' + i}]`);
      if (withAudio) parts.push(`${ain}[a${i}]acrossfade=d=${td}[${last ? 'a' : 'y' + i}]`);
      vin = `[x${i}]`; ain = `[y${i}]`;
      cum = cum + clips[i].eff - td;
    }
  }
  let vl = '[v]';
  if (pip) {
    const pi = clips.length; // the pip source is always the last -i input, right after all main clips
    const pos = {
      tl: [`${PIP_MARGIN}`, `${PIP_MARGIN}`],
      tr: [`main_w-overlay_w-${PIP_MARGIN}`, `${PIP_MARGIN}`],
      bl: [`${PIP_MARGIN}`, `main_h-overlay_h-${PIP_MARGIN}`],
      br: [`main_w-overlay_w-${PIP_MARGIN}`, `main_h-overlay_h-${PIP_MARGIN}`],
    }[pip.position];
    parts.push(`[${pi}:v]trim=start=0:end=${r3(pip.end - pip.start)},setpts=PTS-STARTPTS+${r3(pip.start)}/TB,scale=${pip.w}:-2:force_original_aspect_ratio=decrease,setsar=1,format=yuv420p[pip]`);
    parts.push(`${vl}[pip]overlay=x=${pos[0]}:y=${pos[1]}:enable='between(t,${r3(pip.start)},${r3(pip.end)})'[vp]`);
    vl = '[vp]';
  }
  if (assPath) { parts.push(`${vl}ass=filename=${assPath}[vc]`); vl = '[vc]'; }
  if (withAudio && audio) {
    const ai = clips.length + (pip ? 1 : 0); // the audio-track source is always the last -i input
    const dur = r3(audio.end - audio.start);
    const delayMs = Math.round(audio.start * 1000);
    parts.push(`[${ai}:a]atrim=start=0:end=${dur},asetpts=PTS-STARTPTS,volume=${audio.volume},aresample=44100,aformat=sample_fmts=fltp:channel_layouts=stereo,adelay=${delayMs}|${delayMs},apad,atrim=duration=${r3(spec.total)},asetpts=PTS-STARTPTS[atrk]`);
    if (audio.mode === 'replace') parts.push(`[a]volume=0:enable='between(t,${r3(audio.start)},${r3(audio.end)})'[aorig]`);
    else parts.push(`[a]volume=${audio.orig_volume}[aorig]`);
    parts.push(`[aorig][atrk]amix=inputs=2:duration=first:dropout_transition=0:normalize=0[af]`);
  }
  if (format === 'gif') {
    parts.push(vl + 'fps=12,scale=480:-2:flags=lanczos,split[g1][g2]');
    parts.push('[g1]palettegen=stats_mode=diff[pal]');
    parts.push('[g2][pal]paletteuse=dither=bayer:bayer_scale=4[out]');
  }
  return parts.join(';');
}

function create(ctx) {
  const cfg = Object.assign({}, EDIT_DEFAULTS, ctx.cfg || {});
  const { db, run, now, J, err, serveFile, readJson, readToFile, push } = ctx;
  const dirs = { up: path.join(ctx.dataDir, 'edit-uploads'), out: path.join(ctx.dataDir, 'edit-outputs'), tmp: path.join(ctx.dataDir, 'edit-tmp') };
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true, mode: 0o700 });
  const q = (sql) => db.prepare(sql);
  const rm = (f) => { try { fs.unlinkSync(f); } catch (_) { /* already gone */ } };
  db.exec(`CREATE TABLE IF NOT EXISTS edit_uploads (id TEXT PRIMARY KEY, owner TEXT NOT NULL, ext TEXT NOT NULL, bytes INTEGER NOT NULL, name TEXT NOT NULL,
      duration REAL NOT NULL, width INTEGER NOT NULL, height INTEGER NOT NULL, has_audio INTEGER NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS edit_jobs (id TEXT PRIMARY KEY, owner TEXT NOT NULL, idem_key TEXT NOT NULL, req_hash TEXT NOT NULL, status TEXT NOT NULL,
      spec TEXT NOT NULL, format TEXT NOT NULL, out_seconds REAL NOT NULL, out_bytes INTEGER, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      UNIQUE(owner, idem_key));
    CREATE INDEX IF NOT EXISTS edit_jobs_owner ON edit_jobs(owner, created_at);
    CREATE TABLE IF NOT EXISTS edit_transcripts (id TEXT PRIMARY KEY, owner TEXT NOT NULL, source_key TEXT NOT NULL, lang TEXT NOT NULL, status TEXT NOT NULL,
      segments TEXT, error TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL, UNIQUE(owner, source_key, lang));`);
  const getTr = (id) => q('SELECT * FROM edit_transcripts WHERE id=?').get(id);
  const setTr = (id, o) => {
    const k = Object.keys(o);
    q('UPDATE edit_transcripts SET ' + k.map((x) => x + '=?').join(',') + ',updated_at=? WHERE id=?').run(...k.map((x) => o[x]), now(), id);
  };
  const transcribeReady = () => { try { return fs.existsSync(cfg.edit_transcribe_python) && fs.existsSync(cfg.edit_transcribe_script) && fs.existsSync(cfg.edit_transcribe_model); } catch (_) { return false; } };
  const upFile = (u) => path.join(dirs.up, u.id + '.' + u.ext);
  const outFile = (id, fmt) => path.join(dirs.out, id + '.' + fmt);
  const getJob = (id) => q('SELECT * FROM edit_jobs WHERE id=?').get(id);
  const setJob = (id, o) => {
    const k = Object.keys(o);
    q('UPDATE edit_jobs SET ' + k.map((x) => x + '=?').join(',') + ',updated_at=? WHERE id=?').run(...k.map((x) => o[x]), now(), id);
  };

  async function probe(file) {
    let o;
    try { o = JSON.parse(await run('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', file], 30000)); } catch (_) { return null; }
    const v = (o.streams || []).find((s) => s.codec_type === 'video' && Number(s.width) > 0 && Number(s.height) > 0);
    const dur = parseFloat((o.format && o.format.duration) || (v && v.duration));
    if (!v || !Number.isFinite(dur) || dur <= 0) return null;
    return { duration: dur, width: Number(v.width), height: Number(v.height), has_audio: (o.streams || []).some((s) => s.codec_type === 'audio') };
  }

  // ---------- views ----------
  const jobView = (j) => {
    const done = j.status === 'completed';
    const spec = JSON.parse(j.spec);
    return {
      id: j.id, status: j.status, format: j.format, clips: spec.clips.length, transition: spec.transition, captions: (spec.captions || []).length, pip: !!spec.pip, audio: !!spec.audio,
      output_seconds: j.out_seconds, error: j.error || null,
      created_at: new Date(j.created_at).toISOString(), updated_at: new Date(j.updated_at).toISOString(),
      file_url: done ? '/api/videos/edit/' + j.id + '/file' : null, file_bytes: done ? j.out_bytes : null,
    };
  };
  const upView = (u) => ({ upload_id: u.id, name: u.name, bytes: u.bytes, duration_seconds: r3(u.duration), width: u.width, height: u.height, has_audio: !!u.has_audio, expires_at: new Date(u.expires_at).toISOString() });
  const limits = () => ({
    max_upload_bytes: cfg.edit_max_upload_bytes, max_clips: cfg.edit_max_clips, max_total_seconds: cfg.edit_max_total_seconds, max_gif_seconds: cfg.edit_max_gif_seconds,
    speeds: SPEEDS, transitions: TRANSITIONS, formats: FORMATS, transition_seconds: { min: 0.5, max: 2 }, pip_positions: PIP_POS, pip_size: PIP_SIZE,
    audio_modes: AUDIO_MODES, audio_volume: AUDIO_VOL, upload_types: Object.keys(MIME),
    captions: { max: cfg.edit_max_captions, max_text: 120, sizes: Object.keys(CAP_SIZES), positions: CAP_POS, backgrounds: CAP_BG },
    transcribe: { available: transcribeReady(), languages: TR_LANGS, max_source_seconds: cfg.edit_transcribe_max_seconds },
  });

  // ---------- upload ----------
  async function upload(req, res, send, owner, url) {
    const ct = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
    const ext = MIME[ct];
    if (!ext) return err(send, res, 415, 'unsupported_type', { allowed: Object.keys(MIME) });
    const max = cfg.edit_max_upload_bytes;
    if (Number(req.headers['content-length'] || 0) > max) return err(send, res, 413, 'file_too_large', { max_bytes: max });
    const id = rid('vu_');
    const u = { id, ext };
    let got;
    try { got = await readToFile(req, upFile(u), max); } catch (e) {
      return err(send, res, e.message === 'body_too_large' ? 413 : 400, e.message === 'body_too_large' ? 'file_too_large' : 'upload_failed', { max_bytes: max });
    }
    const real = sniffVideo(got.head);
    // mp4 and mov share a container family: accept either label for either, but never a different family
    const okType = real && ((real === 'webm') === (ext === 'webm'));
    if (!got.bytes || !okType) { rm(upFile(u)); return err(send, res, 415, 'content_does_not_match_type'); }
    const info = await probe(upFile(u));
    if (!info) { rm(upFile(u)); return err(send, res, 422, 'video_not_readable'); }
    if (info.duration > cfg.edit_max_source_seconds) { rm(upFile(u)); return err(send, res, 422, 'video_too_long', { max_seconds: cfg.edit_max_source_seconds }); }
    const name = String(url.searchParams.get('name') || 'video').replace(/[^\p{L}\p{N} ._-]/gu, '').slice(0, 80) || 'video';
    const t = now();
    q('INSERT INTO edit_uploads (id,owner,ext,bytes,name,duration,width,height,has_audio,created_at,expires_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)')
      .run(id, owner, ext, got.bytes, name, info.duration, info.width, info.height, info.has_audio ? 1 : 0, t, t + cfg.edit_upload_ttl_min * 60000);
    return J(send, res, 201, upView(q('SELECT * FROM edit_uploads WHERE id=?').get(id)));
  }

  // ---------- sources ----------
  // A source is { upload_id } (an edit upload of this owner) or { job_id } (a finished studio clip of this owner).
  async function resolveSource(src, owner) {
    if (!src || typeof src !== 'object') return null;
    if (typeof src.upload_id === 'string' && /^vu_[a-f0-9]{24}$/.test(src.upload_id)) {
      const u = q('SELECT * FROM edit_uploads WHERE id=? AND owner=?').get(src.upload_id, owner);
      if (!u || u.expires_at < now() || !fs.existsSync(upFile(u))) return null;
      return { key: u.id, file: upFile(u), duration: u.duration, width: u.width, height: u.height, has_audio: !!u.has_audio };
    }
    if (typeof src.job_id === 'string' && /^vs_[a-f0-9]{24}$/.test(src.job_id)) {
      const f = ctx.studioOutput(src.job_id, owner);
      if (!f) return null;
      const info = await probe(f);
      return info ? Object.assign({ key: src.job_id, file: f }, info) : null;
    }
    return null;
  }

  // ---------- create ----------
  async function createJob(d, res, send, owner) {
    const key = String(d.idempotency_key || '');
    if (!/^[A-Za-z0-9._:-]{8,100}$/.test(key)) return err(send, res, 400, 'idempotency_key_required');
    const reqHash = crypto.createHash('sha256').update(JSON.stringify([d.clips, d.transition, d.output, d.captions || null, d.caption_style || null, d.pip || null, d.audio || null])).digest('hex');
    const prev = q('SELECT * FROM edit_jobs WHERE owner=? AND idem_key=?').get(owner, key);
    if (prev) {
      if (prev.req_hash !== reqHash) return err(send, res, 409, 'idempotency_key_reused_with_different_request', { id: prev.id });
      return J(send, res, 200, Object.assign(jobView(prev), { idempotent_replay: true }));
    }
    const out = d.output && typeof d.output === 'object' ? d.output : {};
    const format = String(out.format || 'mp4');
    if (!FORMATS.includes(format)) return err(send, res, 400, 'bad_format', { allowed: FORMATS });
    const tr = d.transition && typeof d.transition === 'object' ? d.transition : { type: 'none' };
    const trType = String(tr.type || 'none');
    if (!TRANSITIONS.includes(trType)) return err(send, res, 400, 'bad_transition', { allowed: TRANSITIONS });
    const td = trType === 'none' ? 0 : (num(tr.duration) == null ? 1 : tr.duration);
    if (trType !== 'none' && (td < 0.5 || td > 2)) return err(send, res, 422, 'bad_transition_duration', { min: 0.5, max: 2 });
    if (!Array.isArray(d.clips) || !d.clips.length) return err(send, res, 400, 'clips_required');
    if (d.clips.length > cfg.edit_max_clips) return err(send, res, 422, 'too_many_clips', { max: cfg.edit_max_clips });
    if (q(`SELECT COUNT(*) AS n FROM edit_jobs WHERE owner=? AND status IN ('queued','processing')`).get(owner).n >= cfg.edit_max_queued) return err(send, res, 429, 'too_many_active_jobs', { max: cfg.edit_max_queued });

    const clips = [];
    for (let i = 0; i < d.clips.length; i++) {
      const c = d.clips[i] && typeof d.clips[i] === 'object' ? d.clips[i] : {};
      const src = await resolveSource(c.source, owner);
      if (!src) return err(send, res, 404, 'source_not_found', { clip: i });
      const speed = c.speed == null ? 1 : c.speed;
      if (!SPEEDS.includes(speed)) return err(send, res, 422, 'bad_speed', { clip: i, allowed: SPEEDS });
      const start = num(c.start) == null ? 0 : c.start;
      const end = num(c.end) == null ? src.duration : Math.min(c.end, src.duration);
      if (start < 0 || !(end - start >= 0.2) || start >= src.duration) return err(send, res, 422, 'bad_range', { clip: i, source_seconds: r3(src.duration) });
      clips.push({ source: c.source, file: src.file, start: r3(start), end: r3(end), speed, has_audio: src.has_audio, eff: r3((end - start) / speed), w: src.width, h: src.height });
    }
    if (trType !== 'none' && clips.length > 1 && clips.some((c) => c.eff < td * 2)) return err(send, res, 422, 'clip_too_short_for_transition', { transition_seconds: td });
    const total = r3(clips.reduce((s, c) => s + c.eff, 0) - (trType === 'none' ? 0 : td * (clips.length - 1)));
    if (total > cfg.edit_max_total_seconds) return err(send, res, 422, 'output_too_long', { max_seconds: cfg.edit_max_total_seconds, output_seconds: total });
    if (format === 'gif' && total > cfg.edit_max_gif_seconds) return err(send, res, 422, 'gif_too_long', { max_seconds: cfg.edit_max_gif_seconds, output_seconds: total });

    let captions = [], capStyle = { size: 'medium', position: 'bottom', bg: 'box' };
    if (d.captions != null) {
      if (!Array.isArray(d.captions)) return err(send, res, 400, 'bad_captions');
      if (d.captions.length > cfg.edit_max_captions) return err(send, res, 422, 'too_many_captions', { max: cfg.edit_max_captions });
      for (let i = 0; i < d.captions.length; i++) {
        const c = d.captions[i] && typeof d.captions[i] === 'object' ? d.captions[i] : {};
        const text = typeof c.text === 'string' ? cleanCaption(c.text) : '';
        if (!text || text.length > 120 || num(c.start) == null || num(c.end) == null || c.start < 0 || c.end - c.start < 0.2 || c.end > total + 0.05) return err(send, res, 422, 'bad_caption', { caption: i, output_seconds: total });
        captions.push({ start: r3(c.start), end: r3(Math.min(c.end, total)), text });
      }
      captions.sort((a, b) => a.start - b.start);
    }
    if (d.caption_style != null) {
      const st = d.caption_style && typeof d.caption_style === 'object' ? d.caption_style : {};
      capStyle = { size: st.size == null ? 'medium' : st.size, position: st.position == null ? 'bottom' : st.position, bg: st.bg == null ? 'box' : st.bg };
      if (!(capStyle.size in CAP_SIZES) || !CAP_POS.includes(capStyle.position) || !CAP_BG.includes(capStyle.bg)) return err(send, res, 422, 'bad_caption_style', { sizes: Object.keys(CAP_SIZES), positions: CAP_POS, backgrounds: CAP_BG });
    }
    // output size follows the first clip (even numbers, at most 1280 wide, at most 720 high)
    let w = clips[0].w, h = clips[0].h;
    const k = Math.min(1, 1280 / w, 720 / h);
    w = Math.max(2, Math.floor((w * k) / 2) * 2); h = Math.max(2, Math.floor((h * k) / 2) * 2);

    let pip = null;
    if (d.pip != null) {
      const p = d.pip && typeof d.pip === 'object' ? d.pip : {};
      if (!PIP_POS.includes(p.position)) return err(send, res, 422, 'bad_pip_position', { allowed: PIP_POS });
      const size = num(p.size);
      if (size == null || size < PIP_SIZE.min || size > PIP_SIZE.max) return err(send, res, 422, 'bad_pip_size', PIP_SIZE);
      const pStart = num(p.start) == null ? 0 : p.start, pEnd = num(p.end) == null ? 0 : p.end;
      if (pStart < 0 || !(pEnd - pStart >= 0.5) || pEnd > total + 0.05) return err(send, res, 422, 'bad_pip_range', { output_seconds: total });
      const psrc = await resolveSource(p.source, owner);
      if (!psrc) return err(send, res, 404, 'pip_source_not_found');
      if (psrc.duration < pEnd - pStart) return err(send, res, 422, 'pip_source_too_short', { needed_seconds: r3(pEnd - pStart), source_seconds: r3(psrc.duration) });
      pip = { source: p.source, file: psrc.file, position: p.position, w: Math.max(2, Math.floor((w * size) / 2) * 2), start: r3(pStart), end: r3(Math.min(pEnd, total)) };
    }

    let audio = null;
    if (d.audio != null) {
      if (format !== 'mp4') return err(send, res, 422, 'audio_track_requires_mp4');
      const a = d.audio && typeof d.audio === 'object' ? d.audio : {};
      if (!AUDIO_MODES.includes(a.mode)) return err(send, res, 422, 'bad_audio_mode', { allowed: AUDIO_MODES });
      const volume = num(a.volume) == null ? 0.85 : a.volume;
      if (volume < AUDIO_VOL.min || volume > AUDIO_VOL.max) return err(send, res, 422, 'bad_audio_volume', AUDIO_VOL);
      const origVolume = num(a.orig_volume) == null ? 0.3 : a.orig_volume;
      if (origVolume < AUDIO_VOL.min || origVolume > AUDIO_VOL.max) return err(send, res, 422, 'bad_audio_orig_volume', AUDIO_VOL);
      const aStart = num(a.start) == null ? 0 : a.start, aEnd = num(a.end) == null ? 0 : a.end;
      if (aStart < 0 || !(aEnd - aStart >= 0.5) || aEnd > total + 0.05) return err(send, res, 422, 'bad_audio_range', { output_seconds: total });
      const asrc = await resolveSource(a.source, owner);
      if (!asrc) return err(send, res, 404, 'audio_source_not_found');
      if (!asrc.has_audio) return err(send, res, 422, 'audio_source_has_no_audio');
      if (asrc.duration < aEnd - aStart) return err(send, res, 422, 'audio_source_too_short', { needed_seconds: r3(aEnd - aStart), source_seconds: r3(asrc.duration) });
      audio = { source: a.source, file: asrc.file, mode: a.mode, volume: r3(volume), orig_volume: r3(origVolume), start: r3(aStart), end: r3(Math.min(aEnd, total)) };
    }

    const spec = { clips: clips.map((c) => ({ file: c.file, start: c.start, end: c.end, speed: c.speed, has_audio: c.has_audio, eff: c.eff, source: c.source })), transition: { type: trType, duration: td }, format, target: { w, h }, captions, caption_style: capStyle, pip, audio, total };
    const id = rid('ve_'), t = now();
    q('INSERT INTO edit_jobs (id,owner,idem_key,req_hash,status,spec,format,out_seconds,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)')
      .run(id, owner, key, reqHash, 'queued', JSON.stringify(spec), format, total, t, t);
    void tick();
    return J(send, res, 201, jobView(getJob(id)));
  }

  // ---------- automatic captions (local speech recognition, no paid API) ----------
  const trView = (t) => ({
    transcript_id: t.id, status: t.status, language: t.lang, error: t.error || null,
    segments: t.status === 'completed' ? JSON.parse(t.segments || '[]') : null,
    created_at: new Date(t.created_at).toISOString(), updated_at: new Date(t.updated_at).toISOString(),
  });
  async function createTranscript(d, res, send, owner) {
    if (!transcribeReady()) return err(send, res, 503, 'transcribe_not_installed');
    const lang = String(d.language || 'he');
    if (!TR_LANGS.includes(lang)) return err(send, res, 400, 'bad_language', { allowed: TR_LANGS });
    const src = await resolveSource(d.source, owner);
    if (!src) return err(send, res, 404, 'source_not_found');
    if (src.duration > cfg.edit_transcribe_max_seconds) return err(send, res, 422, 'source_too_long_for_transcribe', { max_seconds: cfg.edit_transcribe_max_seconds, source_seconds: r3(src.duration) });
    if (!src.has_audio) return err(send, res, 422, 'source_has_no_audio');
    // the same source and language is only recognised once: asking again returns the same record (free to reuse, never a second run)
    const prev = q('SELECT * FROM edit_transcripts WHERE owner=? AND source_key=? AND lang=?').get(owner, src.key, lang);
    if (prev && prev.status !== 'failed') return J(send, res, 200, Object.assign(trView(prev), { idempotent_replay: true }));
    if (q(`SELECT COUNT(*) AS n FROM edit_transcripts WHERE owner=? AND status IN ('queued','processing')`).get(owner).n >= 2) return err(send, res, 429, 'too_many_active_jobs', { max: 2 });
    const id = rid('vt_'), t = now();
    if (prev) q('DELETE FROM edit_transcripts WHERE id=?').run(prev.id); // a failed attempt may be retried
    q('INSERT INTO edit_transcripts (id,owner,source_key,lang,status,created_at,updated_at) VALUES (?,?,?,?,?,?,?)').run(id, owner, src.key, lang, 'queued', t, t);
    void tick();
    return J(send, res, 201, trView(getTr(id)));
  }
  async function workTranscript(t) {
    const wav = path.join(dirs.tmp, t.id + '.wav');
    try {
      const owner = t.owner;
      const src = await resolveSource(/^vu_/.test(t.source_key) ? { upload_id: t.source_key } : { job_id: t.source_key }, owner);
      if (!src) throw new Error('source_gone');
      await run('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-i', src.file, '-vn', '-ac', '1', '-ar', '16000', '-t', String(cfg.edit_transcribe_max_seconds), wav], 5 * 60 * 1000);
      const out = await run(cfg.edit_transcribe_python, [cfg.edit_transcribe_script, '--model', cfg.edit_transcribe_model, '--language', t.lang, '--audio', wav], cfg.edit_transcribe_timeout_ms);
      const j = JSON.parse(out);
      if (!j || !Array.isArray(j.segments)) throw new Error('bad_output');
      const segs = j.segments.filter((x) => x && typeof x.text === 'string' && num(x.start) != null && num(x.end) != null && x.end > x.start)
        .slice(0, 1000).map((x) => ({ start: r3(x.start), end: r3(x.end), text: cleanCaption(x.text).slice(0, 200) })).filter((x) => x.text);
      setTr(t.id, { status: 'completed', segments: JSON.stringify(segs), error: null });
    } catch (e) {
      setTr(t.id, { status: 'failed', error: ('transcribe_failed: ' + String(e && e.message)).slice(0, 300) });
    } finally { rm(wav); }
  }

  // ---------- worker ----------
  let working = false;
  async function work(j) {
    const spec = JSON.parse(j.spec);
    const tmp = path.join(dirs.tmp, j.id + '.' + j.format);
    const ass = (spec.captions || []).length ? path.join(dirs.tmp, j.id + '.ass') : null;
    if (ass && !/^[\w/.-]+$/.test(ass)) { setJob(j.id, { status: 'failed', error: 'captions_unavailable: unsafe temp path' }); return; }
    if (ass) fs.writeFileSync(ass, buildAss(spec.captions, spec.caption_style || {}, spec.target, cfg.edit_caption_font), { mode: 0o600 });
    const g = buildGraph(spec, spec.target, ass);
    const final = outFile(j.id, j.format);
    const args = ['-nostdin', '-y', '-v', 'error'];
    for (const c of spec.clips) args.push('-i', c.file);
    if (spec.pip) args.push('-i', spec.pip.file);
    if (spec.audio) args.push('-i', spec.audio.file);
    args.push('-filter_complex', g);
    const vLabel = ass ? '[vc]' : (spec.pip ? '[vp]' : '[v]');
    const aLabel = spec.audio ? '[af]' : '[a]';
    if (j.format === 'mp4') args.push('-map', vLabel, '-map', aLabel, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '128k', '-movflags', '+faststart', '-f', 'mp4');
    else args.push('-map', '[out]', '-loop', '0', '-f', 'gif');
    args.push('-fs', String(cfg.edit_max_out_bytes), tmp);
    try {
      await run('ffmpeg', args, cfg.edit_job_timeout_ms);
      const st = fs.statSync(tmp);
      if (st.size < 500) throw new Error('empty output');
      const info = await probe(tmp);
      if (!info) throw new Error('output not readable');
      fs.renameSync(tmp, final); // a half-written file never becomes the served file
      if (ass) rm(ass);
      setJob(j.id, { status: 'completed', out_bytes: st.size, error: null });
      await push({ source: 'video', title: '✂️ העריכה מוכנה', body: j.format.toUpperCase() + ' · ' + j.out_seconds + ' שנ׳', url: '/video', tag: j.id });
    } catch (e) {
      rm(tmp);
      if (ass) rm(ass);
      setJob(j.id, { status: 'failed', error: ('ffmpeg_failed: ' + String(e && e.message)).slice(0, 300) });
    }
  }
  async function tick() {
    if (working) return; working = true;
    try {
      for (;;) {
        const j = q(`SELECT * FROM edit_jobs WHERE status='queued' ORDER BY created_at LIMIT 1`).get();
        if (!j) {
          const t = q(`SELECT * FROM edit_transcripts WHERE status='queued' ORDER BY created_at LIMIT 1`).get();
          if (!t) break;
          if (q(`UPDATE edit_transcripts SET status='processing', updated_at=? WHERE id=? AND status='queued'`).run(now(), t.id).changes === 1) await workTranscript(getTr(t.id));
          continue;
        }
        const g = q(`UPDATE edit_jobs SET status='processing', updated_at=? WHERE id=? AND status='queued'`).run(now(), j.id);
        if (g.changes !== 1) continue;
        await work(getJob(j.id));
      }
    } catch (e) { console.error('video edit worker:', e && e.message); } finally { working = false; }
  }
  function recover() { // free to repeat: unfinished work goes back to the queue
    const n = q(`UPDATE edit_jobs SET status='queued', updated_at=? WHERE status='processing'`).run(now()).changes
      + q(`UPDATE edit_transcripts SET status='queued', updated_at=? WHERE status='processing'`).run(now()).changes;
    for (const f of fs.readdirSync(dirs.tmp)) rm(path.join(dirs.tmp, f));
    if (n) void tick();
    return { requeued: n };
  }
  function cleanup() {
    const t = now();
    for (const u of q('SELECT * FROM edit_uploads WHERE expires_at < ?').all(t)) {
      const busy = q(`SELECT COUNT(*) AS n FROM edit_jobs WHERE status IN ('queued','processing') AND spec LIKE ?`).get('%' + u.id + '%').n;
      if (busy) continue;
      rm(upFile(u)); q('DELETE FROM edit_uploads WHERE id=?').run(u.id);
    }
    q('DELETE FROM edit_transcripts WHERE updated_at < ? AND status IN (\'completed\',\'failed\')').run(t - cfg.edit_out_ttl_days * 86400000);
    for (const j of q(`SELECT * FROM edit_jobs WHERE status IN ('completed','failed','cancelled') AND updated_at < ?`).all(t - cfg.edit_out_ttl_days * 86400000)) {
      rm(outFile(j.id, j.format)); q('DELETE FROM edit_jobs WHERE id=?').run(j.id);
    }
  }

  // ---------- router ----------
  // parts = ["api","videos","edit", ...]. The caller has already proven identity (owner).
  async function handle(req, res, send, url, parts, owner) {
    if (!cfg.edit_enabled) return err(send, res, 404, 'not_found');
    const m = req.method;
    if (parts.length === 3 && m === 'GET') return J(send, res, 200, { limits: limits(), jobs: q('SELECT * FROM edit_jobs WHERE owner=? ORDER BY created_at DESC LIMIT 30').all(owner).map(jobView) });
    if (parts.length === 3 && m === 'POST') {
      let d; try { d = await readJson(req, 64 * 1024); } catch (e) { return err(send, res, e.message === 'body_too_large' ? 413 : 400, e.message); }
      return await createJob(d, res, send, owner);
    }
    if (parts[3] === 'transcribe' && parts.length === 4 && m === 'POST') {
      let d; try { d = await readJson(req, 4 * 1024); } catch (e) { return err(send, res, e.message === 'body_too_large' ? 413 : 400, e.message); }
      return await createTranscript(d, res, send, owner);
    }
    if (parts[3] === 'transcripts' && parts.length === 5 && m === 'GET' && /^vt_[a-f0-9]{24}$/.test(parts[4])) {
      const t = getTr(parts[4]);
      return t && t.owner === owner ? J(send, res, 200, trView(t)) : err(send, res, 404, 'not_found');
    }
    if (parts[3] === 'uploads' && parts.length === 4 && m === 'POST') return await upload(req, res, send, owner, url);
    if (parts[3] === 'sources' && parts.length === 4 && m === 'GET') {
      const t = now();
      return J(send, res, 200, {
        uploads: q('SELECT * FROM edit_uploads WHERE owner=? AND expires_at>? ORDER BY created_at DESC LIMIT 50').all(owner, t).map(upView),
        studio_clips: ctx.studioClips(owner),
      });
    }
    if (/^ve_[a-f0-9]{24}$/.test(parts[3] || '')) {
      const j = getJob(parts[3]);
      if (!j || j.owner !== owner) return err(send, res, 404, 'not_found');
      if (parts.length === 4 && m === 'GET') return J(send, res, 200, jobView(j));
      if (parts.length === 5 && parts[4] === 'cancel' && m === 'POST') {
        const g = q(`UPDATE edit_jobs SET status='cancelled', updated_at=? WHERE id=? AND status='queued'`).run(now(), j.id);
        return g.changes === 1 ? J(send, res, 200, jobView(getJob(j.id))) : err(send, res, 409, 'cannot_cancel', { status: j.status });
      }
      if (parts.length === 5 && parts[4] === 'file' && (m === 'GET' || m === 'HEAD')) {
        if (j.status !== 'completed') return err(send, res, 409, 'not_ready', { status: j.status });
        const type = j.format === 'gif' ? 'image/gif' : 'video/mp4';
        return serveFile(req, res, outFile(j.id, j.format), type, 'edit-' + j.id.slice(3, 11) + '.' + j.format, url.searchParams.get('download') === '1') || err(send, res, 404, 'file_missing');
      }
    }
    return err(send, res, 404, 'not_found');
  }

  return { handle, tick, recover, cleanup, cfg };
}

module.exports = { create, buildGraph, buildAss, cleanCaption, sniffVideo, EDIT_DEFAULTS, SPEEDS };
