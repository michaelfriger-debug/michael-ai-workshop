'use strict';
// Helper of the installer. Reads only, except "patch-to" and "restart", which write in the job folder. Never prints names, numbers, call content or keys.
const fs = require('node:fs'), path = require('node:path'), cp = require('node:child_process'), crypto = require('node:crypto');
const APP = process.env.HD_APP || '/opt/michael-ai', CRON = process.env.HD_CRON || '/root/.hermes/cron';
const sha = (b) => crypto.createHash('sha256').update(b).digest('hex');
const HD = () => require(path.join(APP, 'hermesDelivery.js')), X = require('./patch_server.js');
const deps = (stateFile) => HD().fileDeps(fs, { stateFile, outDir: path.join(CRON, 'output'), jobsFile: path.join(CRON, 'jobs.json') });
const jobs = () => deps('/nonexistent').jobs();
const die = (m) => { console.log(m); process.exit(1); };
const readable = () => { try { return jobs(); } catch { return die('רשימת המשימות של Hermes לא קריאה'); } };
const once = (j) => j && j.schedule && j.schedule.kind === 'once' && j.enabled !== false && j.state !== 'paused' && !j.last_run_at;

function newServer(file) {
  const src = fs.readFileSync(file, 'utf8'); let r; try { r = X.patch(src); } catch (e) { die('הקוד לא תואם לתיקון: ' + e.message); }
  if (r.already) die('התיקון כבר קיים בקובץ');
  if (X.unpatch(r.out) !== src || Buffer.byteLength(r.out) - Buffer.byteLength(src) !== X.EDITS.reduce((n, [a, b]) => n + Buffer.byteLength(b) - Buffer.byteLength(a), 0)) die('התיקון לא הפיך במדויק');
  const c = cp.spawnSync(process.execPath, ['--check', '-'], { input: r.out, encoding: 'utf8' }); if (c.status !== 0) die('שגיאת תחביר בקוד החדש');
  return r.out;
}
const CMD = {
  'patch-sha': (f) => console.log(sha(newServer(f))),
  'patch-to': (f, out) => { fs.writeFileSync(out, newServer(f), { flag: 'wx', mode: 0o600 }); },
  anchors: (f) => { const s = fs.readFileSync(f, 'utf8'); console.log(X.EDITS.every(([a]) => s.split(a).length === 2) ? 'נקודות החיבור עדיין קיימות, אבל נדרשת בדיקה והכנה מחדש' : 'גם נקודות החיבור השתנו'); },
  // The new module on a copy of the real phone data: memory instead of the file, counters instead of push and provider. It must do nothing.
  rehearse: async () => {
    const n = { push: 0, net: 0, write: 0 }; let s = JSON.parse(fs.readFileSync(path.join(APP, 'data/telephony.json'), 'utf8')); if (!s || typeof s !== 'object') die('נתוני הטלפוניה לא קריאים');
    const TEL = require(path.join(APP, 'telephony.js')), T = require('./phoneOutbound.js').create(TEL); let cfg = null; try { cfg = fs.readFileSync(path.join(process.env.MAI_TEL_SECRETS_DIR || path.join(APP, 'telephony'), 'outbound.json'), 'utf8'); } catch { /* not configured */ }
    const d = () => ({ headers: {}, now: Date.now(), adapter: TEL.sipAdapter(), readState: () => JSON.parse(JSON.stringify(s)), writeState: (x) => { n.write++; s = x; }, push: async () => { n.push++; }, killed: () => true, outKilled: () => true, readOutboundCfg: () => cfg, readElevenKey: () => '', fetch: async () => { n.net++; throw new Error('off'); }, elFetch: async () => { n.net++; return { status: 404 }; }, translate: async () => { n.net++; return null; }, log: () => {} });
    await T.sweep(d); await T.sweep(d); await new Promise((r) => setTimeout(r, 50));
    if (n.push || n.net || n.write) die('המודול החדש היה פועל על נתונים קיימים (התראות ' + n.push + ', פניות ' + n.net + ', כתיבות ' + n.write + ')');
    const c = Object.values(s.calls || {}); console.log('שיחות שמורות: ' + c.length + ', מתוכן יוצאות: ' + c.filter((x) => x && x.kind === 'outbound').length + '. לא תישלח התראה ולא תצא פנייה לספק'); console.log('סוכנת יוצאת: ' + (TEL.outCfg({ readOutboundCfg: () => cfg }) ? 'מוגדרת' : 'לא מוגדרת'));
  },
  soon: (min) => { const n = jobs().filter((j) => once(j) && Date.parse(j.schedule.run_at) < Date.now() + Number(min) * 60000).length; console.log(n); },
  // A moment when no result can fall between the old and the new watcher: nothing running, nothing about to start, and the last result is older than one round of the old watcher.
  quiet: () => {
    const now = Date.now(), age = Number(process.env.HD_T_AGE || 40) * 1000, next = Number(process.env.HD_T_NEXT || 60) * 1000;
    if (deps('/nonexistent').files().some((f) => now - f.mtime < age)) return console.log('תוצאה חדשה נכתבה עכשיו');
    for (const j of jobs()) { if (!j || j.enabled === false || j.state === 'paused') continue; const t = Date.parse(j.next_run_at || (once(j) ? j.schedule.run_at : '')); if (Number.isFinite(t) && t - now < next) return console.log('משימה עומדת לפעול'); }
    const db = path.join(CRON, 'executions.db');
    if (fs.existsSync(db)) { const { DatabaseSync } = require('node:sqlite'), h = new DatabaseSync(db, { readOnly: true }); try { if (h.prepare("SELECT claimed_at a FROM executions WHERE status IN ('claimed','running')").all().some((r) => now - Date.parse(r.a) < 3 * 3600000)) return console.log('משימה רצה עכשיו'); } finally { h.close(); } }
    console.log('ok');
  },
  beat: () => { let t = NaN; try { t = Number(fs.readFileSync(path.join(CRON, 'ticker_heartbeat'), 'utf8').trim()); } catch { /* missing */ } console.log(Number.isFinite(t) ? Math.max(0, Math.round(Date.now() / 1000 - t)) : 999999); },
  // The last call check and the restart, in one process, so that nothing else runs between them.
  //   args: service, state file of this install, seconds to watch, PID and start time of the installer, limit for systemctl in seconds
  //   exit 0 = restarted (prints the gap in ms), 10 = a call or an unknown state, 11 = the phone file changed without a call, 12 = the installer is gone, 20 = systemctl failed, 21 = systemctl did not end in time
  //   state file: "installed" -> nothing was asked for; "restarting" -> the restart may have happened. It is written BEFORE the restart is asked for, so a crash can only lead to one restart too many, never to an unnoticed one.
  restart: async (svc, stateFile, sec, mainPid, mainStart, limit) => {
    const dir = path.dirname(stateFile), telFile = path.join(APP, 'data/telephony.json');
    const out = (code, text) => { console.log(text); process.exit(code); };
    const startOf = (pid) => { try { return fs.readFileSync('/proc/' + pid + '/stat', 'utf8').replace(/^.*\) /, '').split(' ')[19]; } catch { return ''; } };
    const installerAlive = () => startOf(mainPid) === mainStart;
    // write, fsync, rename, fsync of the folder: after a power cut the file is either the old one or the new one
    const put = (name, text) => {
      const f = path.join(dir, name), h = fs.openSync(f + '.new', 'w', 0o600);
      try { fs.writeSync(h, text + '\n'); fs.fsyncSync(h); } finally { fs.closeSync(h); }
      fs.renameSync(f + '.new', f); const d = fs.openSync(dir, 'r'); try { fs.fsyncSync(d); } finally { fs.closeSync(d); }
    };
    // the same definition of an active call as phoneOwner.js; anything unreadable is "unknown" and blocks
    const calls = () => {
      let s; try { s = JSON.parse(fs.readFileSync(telFile, 'utf8')); } catch { return 'unknown'; }
      if (!s || typeof s !== 'object') return 'unknown';
      return Object.values(s.calls || {}).filter((c) => c && !['ended', 'rejected'].includes(c.state) && !['blocked', 'service_off', 'service_busy'].includes(c.kind)).length;
    };
    const mark = () => { try { const s = fs.statSync(telFile, { bigint: true }); return s.ino + ':' + s.mtimeNs + ':' + s.size; } catch { return 'none'; } };

    put('tool.pid', process.pid + ' ' + startOf(process.pid)); // so that a recovery can stop exactly this process
    const m0 = mark(), end = Date.now() + Number(sec) * 1000;
    let n = calls(); if (n !== 0) out(10, n);
    while (Date.now() < end) {
      await new Promise((r) => setTimeout(r, 25));
      if (!installerAlive()) out(12, 'orphan');
      if (mark() !== m0) { n = calls(); out(n === 0 ? 11 : 10, n); }
    }
    put(path.basename(stateFile), 'restarting');
    const refuse = (code, text) => { put(path.basename(stateFile), 'installed'); out(code, text); }; // nothing was asked for yet
    if (!installerAlive()) refuse(12, 'orphan');
    n = calls(); const t = process.hrtime.bigint(); // the last read
    if (n !== 0) refuse(10, n); if (mark() !== m0) refuse(11, 'changed');
    const p = cp.spawn('systemctl', ['restart', svc], { stdio: 'ignore', detached: true }), gap = Number(process.hrtime.bigint() - t) / 1e6;
    p.on('error', () => refuse(20, 'systemctl did not start'));
    p.on('exit', (code) => out(code === 0 ? 0 : 20, gap.toFixed(1)));
    setTimeout(() => out(21, 'timeout'), Number(limit) * 1000); // systemctl itself is not killed: systemd owns the job
  },
  'calls-since': (sec) => { let n = 0; try { n = Object.values(JSON.parse(fs.readFileSync(path.join(APP, 'data/telephony.json'), 'utf8')).calls || {}).filter((c) => c && Number(c.startedAt) >= Number(sec) * 1000).length; } catch { /* reported elsewhere */ } console.log(n); },
};
const [, , c, ...a] = process.argv;
if (require.main === module) process.on('SIGHUP', () => {}); // a closed terminal must not stop a check in the middle
if (require.main === module) { if (!Object.hasOwn(CMD, c)) die('unknown'); Promise.resolve().then(() => CMD[c](...a)).catch((e) => die('שגיאה: ' + String((e && (e.code || e.message)) || e).slice(0, 120))); }
module.exports = { newServer };
