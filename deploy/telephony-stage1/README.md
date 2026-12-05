# Telephony stage 1 (mock provider only, NOT installed)

- `telephony.js` — control plane module (goes next to server.js). Pure logic, all dependencies injected.
- `test/telephony.test.js` — 24 tests with a mock provider (no network, no number, no cost).
- `server-block-constants.js.txt` — inserted before `function ttsClean(` in server.js.
- `server-block-routes.js.txt` — inserted right before the voice route block (`// voice v2 route`), so the voice block keeps its place.

Dev workspace result (2026-12-05): full regression 231/231 incl. backup messages + health monitoring.
An installer (backup, rollback, health and free checks, service stays OFF) is written only after approval of the install step.

## v3 upgrade package (2026-12-05) — test record
Package: `install_telephony.txt` (upgrade path: replaces only telephony.js; server.js untouched). telephony.js sha256 `86dde935…`.
Production today: telephony.js `9c6093b6…` (listed in TELPREV, so it upgrades in place).

Dev workspace, real server.js: full regression **241/241** (telephony, B1, health, resilience, HTTP wiring, voice, AgentCore, video, auth).
Fake environment (copy of the production layout, fake systemctl, stand-in server):
| Scenario | Result |
|---|---|
| `--check` | passed, 74 tests / 0 skipped, no file changed, no restart |
| wrong confirmation | stopped, nothing changed, no restart |
| new code crash-loops after restart | automatic rollback, previous version healthy, data intact |
| SIGTERM during the restart | automatic rollback, previous version healthy |
| terminal disconnect (SIGHUP) during install | install continued to INSTALLED |
| run again | "ALREADY INSTALLED", no restart |
| manual `rollback.sh` | previous telephony.js restored; old version reads the newer state (8/8 calls/messages) |
| reinstall after rollback | INSTALLED, calls/messages 8/8 -> 8/8 |
| tampered staged file / leftover `.tel-new` / switch file present | all refused before any change |
| simulated SIP calls over HTTP (fake secrets) | tool retried 3x = 1 message; post-call re-sent = no double cost; dropped connection mid-body = nothing stored, retry stored once; recovered messages from the analysis; wrong-token flood = one alert, one state write |
| secrets | not in the overview, the server log or the install log |
| backup | folder 700, state snapshot 600, rollback script 700 |
Not testable here: the real production server.js restart (covered by the real-server regression above), ElevenLabs/Telnyx behaviour (no calls).
