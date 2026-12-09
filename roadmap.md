# Hermes reminder approval
- [x] Add conservative reminder recognition and editable Israel-time approval cards in Hermes chat; 23 focused tests passed. Desktop/mobile browser checks verified demo confirmation, real-host blocking and cancellation, no chat/scheduling/TTS POSTs, no page errors and no horizontal overflow.
- [ ] Enable real one-shot manager scheduling and verify delivery — waiting for the VPS /api/mgr-create implementation; do not infer ISO support or promise push from successful creation.

# Telephony quick whispers
- [x] Verify custom preset addition/removal and unsent draft selection: 5 focused tests passed; desktop/mobile browser flows confirmed addition, removal, empty-list recovery, tab retention and zero telephony POSTs. VPS live actions remain unverified; unrelated existing API 404s observed in the localhost preview.
- [ ] Connect durable presets, live transcript, whisper and barge-in — blocked on verified VPS endpoint contracts; no invented actions or browser persistence.

# Task push actions
- [x] Add independent single-task completion, snooze navigation and body-tap Hermes drafts; preserve non-task notifications and the snooze screen.
- [x] Verify worker actions and draft prefilling: 25 focused tests passed; browser worker-body-click opened Hermes with the exact unsent draft and no chat/task-action/TTS requests. Native OS notification rendering and actual VPS completion remain unverified.
- [x] Resolve pre-existing TS4111 errors with bracket property access only; the snooze screen and behavior remain unchanged.

# Video audio tools
- [ ] Connect OpenRouter audio-driven jobs, durable VPS history and duplicate-charge protection — blocked on current /api/videos server implementation; do not submit paid requests or invent endpoints.
- [x] Add lip-sync image/MP3 preparation, confirmed audio-model selection, resolution, adjustable trial range and cost estimates; 91 tests passed, desktop/mobile uploads and estimates verified against intercepted catalog responses, zero generation POSTs and no runtime errors or overflow. Real generation, durable history, polling recovery and MP4 output remain blocked on the current VPS implementation.
- [ ] Connect real chapter-3 processing to VPS — blocked on current server code/service documentation; no matching endpoints exist in the checked-in legacy server.
- [x] Add six chapter-3 preparation tools with temporary uploads and explicit separation from VPS processing.
- [x] Test validation and demo preparation: 16 focused tests passed; 1440px/384px browser flows verified source uploads, preparation download, consent, reset and sample plans without audio/video processing requests, page errors or horizontal overflow. Preview build OK.

# Video generation controls
- [x] Add frontend-only first/last-frame, character reference, camera, style and lighting controls, preserving existing creation.
- [x] Verify demo flow, image validation and mobile/desktop layout: 76 tests passed; sample playback, three reference images, validation and reset verified at 384px/1440px with no creation requests or page errors. Advanced VPS generation is not connected; save without publishing.

# Hermes daily life
- [x] Add temporary daily habit checks and morning/evening spoken summaries to Hermes.
- [x] Test daily reset and summaries; verify mobile and desktop interactions (10 tests passed; no browser errors).
- [x] Save changes without publishing.

# Inline voice call
- [x] Add inline listening/thinking/speaking feedback and cancel stale voice timers/callbacks without adding a screen.
- [x] All 60 tests pass; desktop/mobile repeated turns, inline states and cancellation verified with simulated recognition, speech and VPS responses. Actual microphone/voice quality and VPS conversation remain unverified; save without publishing.

# OpenClaw presentation upgrade
- [x] Add a collapsible view for returned think tags, including partial streamed tags.
- [x] Add reasoning/code discovery with exact server-approved OpenClaw model IDs; unconfigured models remain disabled.
- [x] Run focused tests and desktop/mobile chat checks against intercepted test responses; save without publishing or VPS changes. Actual VPS model configuration and reasoning delivery remain unverified.

# Browser takeover
- [x] Add shared Hermes/OpenClaw takeover dialog from sidebar and chat, preserving existing VPS endpoints and disclosing lack of automatic pause/screen privacy.
- [x] Run 9 focused tests; verify desktop/mobile input, sizing, sidebar opening and preserved chat draft with intercepted frames (no runtime errors). Actual VPS/noVNC connectivity is unverified; no automatic detection/pause or screen privacy is implemented. Save without publishing.