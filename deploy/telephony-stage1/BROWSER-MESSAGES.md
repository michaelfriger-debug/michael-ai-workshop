# Browser messages for Maya (telephony v3.3) - prepared 2026-12-07, NOT installed

Goal: when Maya (browser agent) takes a message, it lands in the existing "הודעות" tab, tied to a verified ElevenLabs conversation.

## How it works
- New route `POST /api/tel/tool/browser-message` (tool token header `x-tel-tool-token`, same secret as the phone tools).
- The server checks the conversation with ElevenLabs (`GET /v1/convai/conversations/{id}`, key stays on the server): agent id = configured browser agent,
  source is a web SDK (not phone/SIP/unknown), started within the last 20 min, at least one user turn.
- One message per conversation id (also under concurrent requests). Caps per day: 10 stored messages, 40 verification attempts (bounds ElevenLabs lookups).
- Own switch file `data/tel-browser-on` (absent = OFF, fail closed). The phone switch `tel-on` is not involved; no call record, no SIP, no transfer.
- Same masking as every other message (cards, ID, passwords, bank details).

## Install order (each step separate approval)
1. `install_telephony.txt` (v3.3; also fresh-installs telephony or upgrades v3.1/v3.2b; accepts voice v3 or v3.1; server.js +3 lines on top of the telephony blocks).
2. `caddy_tel_browser_hook.txt` (one login exception: POST /api/tel/tool/browser-message). Needs step 1 first.
3. Create the ElevenLabs tool from `el-take-message-browser-tool.json`, attach to the browser agent, apply `browser-agent-prompt-with-tool.md`.
4. `touch /opt/michael-ai/data/tel-browser-on` (instant stop = delete the file). Then one free-form browser test call.

## Rollback
- Step 1: `rollback.sh` in the backup folder (server.js and telephony.js restored; state file untouched; extra fields are ignored by older code).
- Step 2: `rollback.sh` in the Caddy backup folder (reload, no restart).
- Step 3: detach the tool, restore prompt version agtvrsn_9401m989035ded5v9zxv0w6jm5h5 (current) or agtvrsn_0501m97ztvctfer9dtsx9an9y0tp (before the honesty fix).
- Step 4: delete `data/tel-browser-on`.

## Not testable without a paid call
Whether ElevenLabs returns the conversation (with transcript) while the call is still running. If it does not, the tool answers 502/403, Maya says saving
failed, nothing is stored. The first browser test call settles it.
