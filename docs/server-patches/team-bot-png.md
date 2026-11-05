# Patch: PNG input for direct bot chat (Chart Artist)

Status: **not deployed**. The live `/api/team/*` handler is not in this repo (legacy/server.js has no `/api/team` routes), so the wiring lines below are the exact places to change, not verified line numbers.

## Client (done in this repo)
- `src/components/app/FileAttach.tsx` — `useTextFiles({ images: true })` accepts `.png`, checks the PNG signature in the browser, keeps it apart from text, shows preview/name/size/remove. Text, code and archive attachments unchanged.
- `src/lib/api.ts` — `chatTeamBot(id, text, groupId, images)` sends `{ text, groupId, images: [{ name, type: "image/png", dataUrl, publication_approved: false }] }`. Without images the body is identical to before.
- `src/routes/groups.tsx` — only the direct bot chat (`ChatScreen`) enables images. Group chat stays text-only.

## Server (to apply on a test copy of server.js)
Use `legacy/teamImages.js`.

1. Body limit: the image arrives base64 in JSON, so the body limit for this route must be ≥ ~14 MB (10 MB PNG × 4/3). Do not change other routes.
2. In `POST /api/team/bots/:id/chat`, after the existing permission/budget checks:
   ```js
   const { parseImages, saveRunImages } = require("./teamImages");
   let parsed; try { parsed = parseImages(body.images); } catch (e) { return send(res, e.status || 400, JSON.stringify({ error: e.error })); }
   // where the run is created/enqueued:
   run.images = saveRunImages(path.join(DATA_DIR, "team-run-images"), run.id, parsed);
   ```
   Store refs on the run (not the bot), so the image belongs to the right run and survives the queue.
3. Where the run builds the model messages, replace the plain user message for that run:
   ```js
   const { userMessageWithImages } = require("./teamImages");
   messages.push(userMessageWithImages(run.text, run.images));
   ```
   The bot's model must accept image input; otherwise return an error, never a fake answer.
4. Chat history stores only `{ w: "me", t, at, img? }` — never the base64.
5. `[AUDIT_IMAGE]` logs (name, bytes, sha256) prove the image actually reached the run.
