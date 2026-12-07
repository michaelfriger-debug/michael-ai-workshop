# Maya smart screening (v3.7), stage A: prepared, NOT installed, NOT live

Branch `feat/maya-triage`. Nothing here touches production, ElevenLabs or Caddy.

## What it does (server, own switch `data/tel-triage-on`, absent = OFF)
- Every new message (phone tool, browser tool, post-call recovery, a pending browser message that is verified later) gets `category` (personal / work / support / message / spam), `urgency` (low / normal / high), `action` (callback / reply / review / info). Category and urgency are separate; "urgent" is not a category.
- Urgency is read from the meaning of the text (negation, hypothetical, topic, distant past, "all is fine", a claim inside a sales pitch), not only from the caller's claim. Content can only raise urgency. A bare claim stays high but is labelled "claimed", and claim/VIP/"all messages" pushes share a cap of 15 a day; real content urgency is never capped.
- Spam: no notification, own collapsed area in the screen, restorable with one tap. Real urgency inside a spam-looking message is never filed as spam.
- The owner can change category, urgency and action per message (`POST /api/tel/message`, owner token + same origin, switch must be ON). A manual value always wins and is never overwritten. "Back to automatic" restores the automatic values (also for messages that existed before v3.7).
- The caller's number is never identity: category, urgency and notifications do not depend on a contact name or VIP mark (a VIP mark keeps only its old meaning "notify me", under the same cap, never for spam).
- No AI call, no cost: rules only.

## Switch OFF
Messages are stored and notified exactly as in v3.6.1. Messages created while ON keep their extra fields; the screen shows every message again (spam included).

## Compatibility and rollback (verified)
State written by this version loads in the installed v3.6.1 with no loss, and v3.6.1 preserves the triage fields when it writes. Old messages show as "message" and stay editable. Rollback = delete `data/tel-triage-on` (instant), or restore v3.6.1 with the usual `rollback.sh`.

## Not done yet (needs separate approval)
- Installer: updated for v3.7 and tested only in a fake environment (check, install, rerun, rollback, bad sha, missing anchor, restart failure, existing switch, fresh, direct upgrade from v3.5). NOT run on the real server.
- ElevenLabs: `PROMPT-phone-triage.md`, `PROMPT-browser-triage.md` and the two `el-take-message-triage-*.json` are drafts. The server works without them (it derives category and action itself).
- Frontend: `MessageList.tsx` is in the branch, not merged to main, not published.
- Verified answers: `maya-knowledge.json` (only the three facts that are already in the live phone prompt). `node knowledge.js check|render` produces the prompt section; adding facts needs Michael's approval per item.

## Added in the installer round
- A spam label can never sit on a high-urgency message (invariant in `applyTriage`, flag `triage.spamBlocked`).
- Push caps for claims/VIP/all: 5 per hour and 15 per day, one hourly summary push for what was held back; content-confirmed urgency is never capped.
- Inert AI hook (`triageAiRefine`): needs a server dependency `triageAi` (none exists) AND the file `data/tel-triage-ai-on`; the installer refuses if that file exists. Raises urgency or refines a plain category only; never spam, never lowers, never overrides manual; 20 per day and USD 0.05 cap. Not wired, no cost.
