# Telephony stage 1 (mock provider only, NOT installed)

- `telephony.js` — control plane module (goes next to server.js). Pure logic, all dependencies injected.
- `test/telephony.test.js` — 24 tests with a mock provider (no network, no number, no cost).
- `server-block-constants.js.txt` — inserted before `function ttsClean(` in server.js.
- `server-block-routes.js.txt` — inserted right before the voice route block (`// voice v2 route`), so the voice block keeps its place.

Dev workspace result (2026-12-05): full regression 231/231 incl. backup messages + health monitoring.
An installer (backup, rollback, health and free checks, service stays OFF) is written only after approval of the install step.

## v3 upgrade package (2026-12-05) — test record
Package: `install_telephony.txt` v3.2 (upgrade from v3.1: replaces telephony.js only — sensitive-data masking, masked backup copy, read-only scan of older state copies). telephony.js sha256 `4db119d2…` (previous `39bc5baa…`).

v3.2b tests (2026-12-05): module 93/93 (0 skipped), dev workspace 260/260; 25+ ordinary phrases (phones, orders, invoices, prices, dates, addresses, number words) unchanged; fake production env: --check (no change), wrong confirmation, crash loop -> automatic rollback, install, backup state copy masked (0 sensitive, 600, counts equal, phone/order kept), restore_state.sh (masked copy; the kept current file is masked too), rollback.sh, reinstall, re-run = ALREADY INSTALLED.

v3.2 tests (2026-12-05): module 88/88 (0 skipped, real server.js), dev workspace 255/255; fake production env (upgraded first to v3.1 = 39bc5baa, seeded with unmasked old data): --check changes nothing; wrong confirmation = nothing changed; crash loop = automatic rollback to 39bc5baa, healthy; install = OK, overview and the state file masked (no card/ID/code left), counts kept; re-run = ALREADY INSTALLED; rollback.sh = 39bc5baa restored; reinstall = OK. Not testable here: the real systemd service and real ElevenLabs payloads (shape from the docs).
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

### v3.1 additions (2026-12-05)
- Unreadable state file is never treated as empty (server.js readState: ENOENT = fresh, anything else = error; telephony.js refuses to write, alerts hourly). Before the fix the real-server HTTP test proved the bug (200 instead of 502).
- Line release: maxCallSec 300 (= agent max) + 90 s grace = 6.5 min worst case; late report still processed.
- Backup also holds `telephony.json.state` + `restore_state.sh` (typed RESTORE).
- Dev regression with the fixed real server.js: **246/246**. Fake env: --check, crash-loop rollback (server.js restored), SIGTERM rollback, SIGHUP completes, rerun = already installed, corrupt state = 502 and file untouched after a sweeper minute, restore_state.sh, rollback.sh, reinstall 8/8 kept, unexpected readState code = STOP.
