# Browser voice diagnostics (v3.8) - NOT INSTALLED

Purpose: find out why a browser call with Maya is sometimes running (clock moving) with no sound.
Passive: observes the call, never changes it. No AI calls, no cost, no recording, no transcript, no tokens, no user data.

## What the server stores (only when the switch is ON)
One short report per call, sent by the browser when the call ends: call id (`conv_...`, for matching with ElevenLabs), transport,
verdict, audio/mic state, packet-counter state, output-device count, device class (android-chrome etc., never the user-agent string),
duration, and up to 60 events from a fixed list with a time stamp. The server re-validates every field against fixed lists.
Limits: 3 days, 30 calls, 8 KB a report, 60 KB in total. Switching OFF wipes everything stored.

## To switch it on (nothing of this is done yet)
1. Install: add the 4 route lines in `server-block-routes-voicediag.txt` to the `/api/tel/` route block of server.js and two deps to
   `telDeps` (`voiceDiagOn` = file `data/tel-voicediag-on` exists; `setVoiceDiag(on)` = create/remove that file); install telephony.js (v3.8).
   This needs the installer (sha-staged, --check, backup, rollback) updated and tested in the fake production environment first.
2. Publish the frontend branch `feat/voice-diagnostics` (after merge).
3. Telephony page -> settings -> "אבחון קול": switch ON (or `touch data/tel-voicediag-on`). OFF = remove the file.
Roll back: remove the file (reports stop at once); the rest is inert code.
