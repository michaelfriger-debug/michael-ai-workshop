#!/usr/bin/env bash
# Sets or resets the TEMPORARY daily voice-session cap. Changes ONLY the key "dailySessions" in data/voice-limits.json.
#   bash voice_limit.sh status     shows the cap in the file, the cap the server uses, and today's remaining sessions (read-only)
#   bash voice_limit.sh set 30     allows up to 30 sessions per day (1..30; the server also clamps to 30)
#   bash voice_limit.sh reset      back to the default of 5 per day (removes the key)
# Applies on the very next request: no restart. Today's counter is kept. Needs voice-session.js v3.1 (install_voice_sessions.txt).
# Every other key in the file is kept untouched; the file is replaced atomically; a backup of the previous file is saved first.
# If the file exists but is not valid JSON, nothing is written. No ElevenLabs call, no paid call.
set -euo pipefail
APP="${MAI_APP:-/opt/michael-ai}"; DATA="${MAI_DATA_DIR:-$APP/data}"; F="$DATA/voice-limits.json"
URL="${MAI_URL:-http://172.17.0.1:3001}"; NODE="${NODE:-node}"; BK_ROOT="${MAI_BACKUP_ROOT:-/root/agentcore-backups}"
TOKF="${MAI_API_WRITE_TOKEN_FILE:-$APP/api-write.token}"
die() { echo "STOP    $*"; echo "RESULT: STOPPED. Nothing was changed."; exit 1; }
live() { # read-only: what the server reports now
  [ -f "$TOKF" ] || { echo "live status: gateway secret file not readable here"; return 0; }
  local tok body; tok="$(tr -d '[:space:]' < "$TOKF")"
  body="$(curl --noproxy '*' -s -m 10 -H "X-MCP-Token: $tok" "$URL/api/voice/status" || true)"; tok=""
  "$NODE" -e 'try{const j=JSON.parse(process.argv[1]);console.log("live status: voice "+(j.enabled?"ON":"OFF")+", remaining sessions today: "+j.remainingToday+(j.active?", a call is active now":""))}catch{console.log("live status: not available (is the service up?)")}' "$body"
}
cur() { "$NODE" -e '
const fs=require("fs");let c={};
if(fs.existsSync(process.argv[1])){try{c=JSON.parse(fs.readFileSync(process.argv[1],"utf8"))}catch{console.log("INVALID");process.exit(0)}
 if(!c||typeof c!=="object"||Array.isArray(c)){console.log("INVALID");process.exit(0)}}
console.log(c.dailySessions===undefined?"NONE":JSON.stringify(c.dailySessions))' "$F"; }
CMD="${1:-}"; VAL="${2:-}"
case "$CMD" in
  status)
    C="$(cur)"; [ "$C" != INVALID ] || die "$F exists but is not a valid JSON object"
    if [ "$C" = NONE ]; then echo "file: no dailySessions key (the server uses the default, 5 per day)"; else echo "file: dailySessions = $C (the server clamps to 1..30)"; fi
    live; exit 0 ;;
  set|reset) ;;
  *) die "usage: bash voice_limit.sh status | set <1-30> | reset" ;;
esac
[ "$(id -u)" = 0 ] || die "run as root"
[ -d "$DATA" ] && [ ! -L "$DATA" ] || die "data folder $DATA not found"
[ ! -L "$F" ] || die "$F is a symlink"
if [ "$CMD" = set ]; then
  [[ "$VAL" =~ ^[0-9]+$ ]] || die "set needs a whole number between 1 and 30 (got '$VAL')"
  [ "$VAL" -ge 1 ] && [ "$VAL" -le 30 ] || die "set needs a number between 1 and 30 (got $VAL); 30 is the hard ceiling"
fi
C="$(cur)"; [ "$C" != INVALID ] || die "$F exists but is not a valid JSON object: not touching it"
mkdir -p "$BK_ROOT"; chmod 700 "$BK_ROOT"
BK="$BK_ROOT/voice-limits-before-$(date -u +%Y%m%dT%H%M%SZ).json"
if [ -f "$F" ]; then cp -p "$F" "$BK"; echo "OK      backup of the previous file: $BK"; else echo "OK      no previous file (nothing to back up)"; fi
TMPF="$(mktemp "$DATA/.voice-limits.XXXXXX")"; trap 'rm -f "$TMPF"' EXIT
"$NODE" -e '
const fs=require("fs");let c={};
if(fs.existsSync(process.argv[1]))c=JSON.parse(fs.readFileSync(process.argv[1],"utf8"));
if(process.argv[3]==="set")c.dailySessions=Number(process.argv[4]);else delete c.dailySessions;
fs.writeFileSync(process.argv[2],JSON.stringify(c,null,2)+"\n")' "$F" "$TMPF" "$CMD" "$VAL"
"$NODE" -e 'JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"))' "$TMPF" || die "the new file did not validate"
if [ -f "$F" ]; then chown --reference="$F" "$TMPF"; chmod --reference="$F" "$TMPF"; else chmod 644 "$TMPF"; fi
mv -f "$TMPF" "$F"; trap - EXIT
if [ "$CMD" = set ]; then echo "RESULT: daily cap set to $VAL (applies on the next request, no restart). Undo: bash voice_limit.sh reset"
else echo "RESULT: daily cap back to the default of 5 (applies on the next request, no restart)."; fi
live
