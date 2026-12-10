<!-- LOVABLE:BEGIN -->
> [!IMPORTANT]
> This project is connected to [Lovable](https://lovable.dev). Avoid rewriting
> published git history — force pushing, or rebasing/amending/squashing commits
> that are already pushed — as it rewrites history on Lovable's side and the
> user will likely lose their project history.
>
> Commits you push to the connected branch sync back to Lovable and show up in
> the editor, so keep the branch in a working state.
<!-- LOVABLE:END -->

- All mock data lives in src/mocks/ and is imported only from there — so it can be swapped for real VPS API calls in one place.
- Advanced video generation settings remain component-memory demo controls with a fixed sample from src/mocks; never silently send unsupported settings to the VPS or claim the sample is a generated result.
- Chapter-3 audio preparation stays in VideoAudioStudio component memory until real VPS endpoints are verified; preparation downloads are not API payloads, source previews are not processed output, and fixed beat/SFX examples come only from src/mocks.
- Lip-sync preparation filters the existing VPS video catalog using documented audio-reference model IDs; output-audio flags never imply input support. Paid submission stays disabled until durable VPS job recovery and duplicate-charge protection are verified; do not substitute browser storage or infer duration limits from HTTP timeouts.
- App shell (right sidebar on desktop, drawer on mobile) wraps <Outlet /> in __root via components/app/AppShell — one layout for every page.
- src/lib/api.ts is the only module that calls the backend (relative /api/... URLs, shapes copied from legacy/public/index.html); it switches to src/mocks when hostname contains "lovable" or VITE_USE_MOCKS=true.
- Task notification completion is the sole messaging-worker exception to the API-module boundary: public/sw.js posts the explicit single-task action with cookies because no page may be open; it never retries a mutation. Hermes notification drafts arrive through taskDraft search and only prefill the composer, never send.
- Regular chat history and the selected model live only in src/lib/chatStore.ts (localStorage keys "michael-ai-chats-v2" / "michael-ai-model", legacy-identical shapes) — so old and new clients share history.
- Hermes daily-life controls use component-memory habit checks and browser speech only; summaries read existing lists without API requests, persistence, or inferred completion dates, so this frontend-only experience does not imply server scheduling or saved streaks.
- OpenClaw presentation uses browser-safe parsing of returned think tags and catalog capability metadata; only exact OpenClaw IDs returned by the existing model endpoint are selectable in its dedicated selector, because catalog availability does not prove VPS configuration.
- Browser takeover is a shared AppShell dialog using existing per-agent noVNC URLs; it never collects credentials or claims to pause/hide the screen from the agent, because no server handoff protocol exists.
- Voice call status is rendered by an inline button from actual chat listening/thinking/reading state; cancellation invalidates pending speech callbacks and auto-send timers to prevent unwanted restarts.
- Voice-call replies use the reusable useServerSpeech hook (server /api/tts with silent speechSynthesis fallback); stop() never resolves speak() so cancelled playback can't restart listening.
- /animate (image→video) calls the backend from src/lib/animateApi.ts, a second API module by explicit user request ("don't change existing files"); its mocks live in src/mocks/animate.ts. Prices/models/durations come only from the server catalog; confirm is never auto-retried. Its demo mode is host-only (ends with lovable.app or lovableproject.com) and never a fallback on server errors, so real hosts never show fake data.
- War Room (/war-room) runs each persona turn as a separate debateTurn() call in src/lib/api.ts (system prompt + transcript); prompts/schedule live in src/lib/warRoom.ts, demo lines in src/mocks/warRoom.ts — keeps the API boundary and a deterministic order.
- Voice-call avatar (components/app/VoiceAvatar) is an inline SVG face above the composer driven only by existing voice phase; mouth motion is a rhythm, not audio analysis — no extra cost or API and keeps calls inside chat.
- Telephony quick whispers use page-memory preparation only; selecting a preset fills an unsent draft. Live whisper, transcript, takeover and durable preset storage stay disconnected until VPS contracts are verified; never invent endpoints or reuse transfer approval as barge-in.
- SiteCheck is a user-supplied standalone component at /site-check; its same-origin /api/site-check calls are an explicit API-boundary exception to preserve the supplied implementation without mocks or changes to existing API modules.
- Maya approvals (src/components/telephony/ApprovalInbox.tsx, api.ts getTelPending/telVerifyDecide/telApprovalDecide/telVerifyTest): owner-only inbox on /telephony for call verification and exact-action approvals. The server lists only pending items and answers 503 until its feature file exists (the card then hides); a decided item is shown from the server answer for one minute and real execution is "not available yet" — never claim an action ran. Nothing is ever approved automatically; expired items cannot be approved. The urgent push branch in public/sw.js only adds requireInteraction/vibrate.
