// Dry run of the message triage on sample texts. Changes NOTHING: no state file, no switch, no network, no push, no call, no cost.
// Usage: node dryrun.cjs /opt/michael-ai/telephony.js ["subject|text" ...]   (without samples it uses the built-in ones)
const T = require(require('path').resolve(process.argv[2] || '/opt/michael-ai/telephony.js'));
const samples = process.argv.slice(3).length ? process.argv.slice(3) : [
  'ניסיון רגיל|רציתי לקבוע פגישה בשבוע הבא',
  'דחוף|יש שריפה בבניין עכשיו',
  'לא דחוף|אין שום בעיה, אפשר לחזור אליי מחר',
  'מבצע|הצעה מיוחדת והנחה על חבילות סלולר, מבצע לחברים',
  'האתר נפל|השרת למטה והלקוחות לא יכולים להיכנס',
  'שאלה|זה דחוף! תחזרו אליי',
];
let st = null; const pushes = [];
const d = { now: Date.now(), readState: () => (st ? JSON.parse(JSON.stringify(st)) : null), writeState: (s) => { st = JSON.parse(JSON.stringify(s)); }, log() {}, push: async (p) => { pushes.push(p); }, headers: {} };
for (const line of samples) {
  const [subject, text] = line.split('|'); const m = { id: 'dry', subject, text: text || '' };
  T.applyTriage(m, { subject, text: text || '', urgency: 'normal' }, 'phone');
  const s = { settings: { messageNotify: 'urgent' }, usage: {}, messages: [] };
  const push = T.triageNotify(d, s, m, false);
  console.log([m.category, m.urgency, m.action, m.triage.urgSource, 'push=' + push].join(' | ') + '   <- ' + subject);
}
