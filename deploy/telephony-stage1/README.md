# Telephony stage 1 (mock provider only, NOT installed)

- `telephony.js` — control plane module (goes next to server.js). Pure logic, all dependencies injected.
- `test/telephony.test.js` — 24 tests with a mock provider (no network, no number, no cost).
- `server-block-constants.js.txt` — inserted before `function ttsClean(` in server.js.
- `server-block-routes.js.txt` — inserted right before the voice route block (`// voice v2 route`), so the voice block keeps its place.

Dev workspace result: full regression 190/190 with both blocks wired into server.js.
An installer (backup, rollback, health and free checks, service stays OFF) is written only after approval of the install step.
