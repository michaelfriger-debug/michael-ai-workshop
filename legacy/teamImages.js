// Proposed VPS patch helper for POST /api/team/bots/:id/chat — PNG images sent apart from `text`.
// NOT deployed. The real /api/team handler is not in this repo; wire these in where that handler
// enqueues the run and where the run builds the model messages (see docs/server-patches/team-bot-png.md).
"use strict";
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const MAX_IMAGES = 4;
const PNG_SIG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Validates body.images; returns decoded buffers or throws { status, error }. */
function parseImages(images) {
  if (images == null) return [];
  if (!Array.isArray(images) || images.length > MAX_IMAGES) throw { status: 400, error: "images must be an array of up to 4 PNGs" };
  return images.map((m) => {
    const m2 = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(String(m && m.dataUrl || ""));
    if (!m2) throw { status: 415, error: "Only PNG images are allowed" };
    const buf = Buffer.from(m2[1], "base64");
    if (buf.length > MAX_IMAGE_BYTES) throw { status: 413, error: "Image is larger than 10 MB" };
    if (buf.length < 8 || !buf.subarray(0, 8).equals(PNG_SIG)) throw { status: 415, error: "Not a valid PNG" };
    return { name: path.basename(String(m.name || "image.png")).slice(0, 120), buf };
  });
}

/** Stores images under dir/<runId>/ and returns refs to keep on the queued run. publication_approved is always false. */
function saveRunImages(dir, runId, parsed) {
  const runDir = path.join(dir, String(runId).replace(/[^\w-]/g, ""));
  if (parsed.length) fs.mkdirSync(runDir, { recursive: true });
  return parsed.map((p) => {
    const sha256 = crypto.createHash("sha256").update(p.buf).digest("hex");
    const file = path.join(runDir, `${sha256.slice(0, 16)}.png`);
    fs.writeFileSync(file, p.buf);
    console.log(`[AUDIT_IMAGE] run=${runId} name=${p.name} bytes=${p.buf.length} sha256=${sha256}`);
    return { name: p.name, file, bytes: p.buf.length, sha256, publication_approved: false };
  });
}

/** Builds an OpenAI-style multimodal user message (chat/completions shape) from text + stored image refs. */
function userMessageWithImages(text, refs) {
  if (!refs || !refs.length) return { role: "user", content: text };
  return {
    role: "user",
    content: [
      { type: "text", text },
      ...refs.map((r) => ({ type: "image_url", image_url: { url: `data:image/png;base64,${fs.readFileSync(r.file).toString("base64")}` } })),
    ],
  };
}

module.exports = { parseImages, saveRunImages, userMessageWithImages, MAX_IMAGE_BYTES, MAX_IMAGES };
