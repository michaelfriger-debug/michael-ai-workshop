# Call history and recordings (telephony v3.4)

Read-only owner screen "היסטוריה והקלטות" (tab in /telephony). Source of truth is ElevenLabs; the server only relays.

## What it does
- List per agent (browser / phone): date, duration, source (web/phone), status, title, "has message". Paged (30).
- Detail: summary, transcript (masked with the same masking as stored data: cards, codes, ID, bank), has_audio honest.
- Audio: `GET /api/tel/history/audio?id=` streams the bytes ElevenLabs returns. Memory only, never written, no link/key to the browser,
  `Cache-Control: no-store`. The page plays it from a temporary blob URL (works on mobile; nothing saved).
- Calls without recording or transcript are normal answers (404 no_audio / empty transcript), never an error screen.
- Delete is PREPARED only: `POST /api/tel/history/delete` returns the plan (what would be deleted in ElevenLabs and locally). Real deletion needs
  BOTH `data/tel-history-delete-on` AND `confirm:true`; ElevenLabs is deleted first, local records only after it succeeded.

## Protection
- Owner token + same-origin (same as the rest of the owner API). Own switch `data/tel-history-on` (absent = OFF, 503). The installer creates no switch.
- Only conversations of the two configured agents (browserAgentId, phoneAgentId). Any other conversation id answers 404 (no leak).
- Ids validated (`conv_...`), cursor validated, ElevenLabs path whitelisted in server.js (3 shapes only; DELETE only on one conversation).
- Rate limits per hour: list 600, detail 300, audio 60, delete 30. Audio capped at 30 MB (refused from the header before download).
- Key stays in server.js (TTS_KEY_FILE). Errors never include ElevenLabs bodies.

## Cost
No per-call fee for reading conversations/audio is documented; ElevenLabs docs do not mention storage cost (not verified on an invoice).
The only cost of a call stays the call itself (observed ~0.07$ for 48 s). No paid calls were made while building this.

## Install (separate approval) / rollback
1. `bash install_telephony.txt --check` (read-only) 2. `bash install_telephony.txt` (typed INSTALL; upgrades v3.1/v3.2b/v3.3 -> v3.4, state kept)
3. Rollback: `bash <backup>/rollback.sh` restores server.js and telephony.js exactly. Turn on later: `touch data/tel-history-on` (off: `rm`).
Frontend: this branch's src/components/telephony/CallHistory.tsx + tab in src/routes/telephony.tsx + api.ts functions (published separately via Lovable).

## Not tested (needs a real call or the real server)
Real ElevenLabs responses for audio (content type, has_audio on SIP calls), mobile playback on a real phone, real systemd/Caddy.

## v3.6 — summaries and titles in Hebrew
- ElevenLabs writes summaries/titles in English. The server translates only text that is mostly non-Hebrew, only when the owner opens the history (list: one batch per page; detail: the summary). Transcripts are never translated or changed.
- Sent to the translator: the already-masked title/summary only. Emails, links and long digit runs become placeholders before sending and are restored after; a lost/duplicated/invented placeholder rejects the result. No ids, no transcript, no metadata. Request asks OpenRouter for providers that do not retain/train on the data.
- Cost: results cached by text hash for 30 days (same text is never paid twice). Hard stops per day: 80 items and USD 0.10 (real cost from OpenRouter `usage.cost`; worst-case estimate of USD 0.001/item is counted until the real cost is known, and before the call, so a crash cannot grant free retries). `usage.translateToday` / `usage.translateCostToday` in data/telephony.json show the day's use.
- Failure never breaks history: 12 s timeout, then a 5 minute cool-off; the English original is shown. Works only while `tel-history-on` exists.
- Install: telephony.js + ONE inserted line in server.js (needs OPENROUTER_URL / OPENROUTER_API_KEY / UTILITY_MODEL constants, refuses otherwise). Rollback restores both. The installer keeps an existing `tel-history-on` as it is and never creates or removes a switch.
- Not tested without a real call: the real OpenRouter response (field names, `usage.cost`, `data_collection`), key validity/credit, Hebrew quality of the real model.

### v3.6.1 (fix after the first real test)
- First real use: one long summary got `tel_translate_bad` (answer unusable, most likely cut by the output budget of ~450 tokens per item). Cost so far: 13 items, USD 0.0042.
- Fix: output budget `1200 + 600 x items` (max 8000), `reasoning: low`, reason code (`length|parse|empty|shape|http_NNN|count|null`, never text) in the log, real cost counted even for unusable answers. The first v3.6 translate line in server.js is replaced in place (exactly one line, proven), nothing else changes.
