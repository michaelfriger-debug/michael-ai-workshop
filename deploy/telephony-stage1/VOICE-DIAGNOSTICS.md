# Browser voice diagnostics (v3.8) - NOT INSTALLED (v3.8 installer tested in a simulated environment only)

Purpose: find out why a browser call with Maya is sometimes running (clock moving) with no sound.
Passive: observes the call, never changes it. No AI calls, no cost, no recording, no transcript, no tokens, no user data.

## What the server stores (only when the switch is ON)
One short report per call, sent by the browser when the call ends: call id (`conv_...`, for matching with ElevenLabs), transport,
verdict, audio/mic state, packet-counter state, output-device count, device class (android-chrome etc., never the user-agent string),
duration, and up to 60 events from a fixed list with a time stamp. The server re-validates every field against fixed lists.
Limits: 3 days, 30 calls, 8 KB a report, 60 KB in total. Switching OFF wipes everything stored.

## To install and switch it on (nothing of this is done yet; each step needs separate approval)
1. Server: `bash install_telephony.txt --check`, then `bash install_telephony.txt` (v3.8). It replaces telephony.js and adds 6 lines to
   server.js (4 routes + 2 dependencies) via `patch_server_voicediag.js`, with backup, auto rollback and `rollback.sh`. The switch stays OFF;
   switches already ON (history, browser messages, triage) are kept as they are.
2. Frontend: publish the branch `feat/voice-diag-v38` (after merge approval).
3. Turn on: Telephony page -> settings -> "אבחון קול" (or `touch data/tel-voicediag-on`). OFF = remove the file (wipes stored reports).
Roll back: remove the file (reports stop at once), or `bash <backup>/rollback.sh` for the whole install.

## Wording rule (v3.8)
All audio indicators are browser-side measurements (data received, volume level). They are NOT proof of what comes out of the speaker. Labels use suspicion wording ("suspected playback fault"), and "no fault detected" does not mean the caller heard Maya.
