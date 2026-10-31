# Michael AI — Migration Report

Source analysed: `legacy/server.js` (6,000 lines, plain Node `http` server, no Express), `legacy/public/index.html` (single file, ~160 KB inline script, vanilla JS), `legacy/package.json`.

> **`docs/PROJECT_SPEC.md` was NOT found in the project.** Nothing in this report is based on it. Add it and this report can be cross-checked.

Server binds to `172.17.0.1:3001` (hard-coded). Persistence is JSON files on disk:
- `legacy/data/prompts.json` — the whole "library" (all workspaces, chats, agents, tasks, prompts, files, results, activity, memory)
- `legacy/data/settings.json` — `{ defaultModel }` (fallback `"hermes-agent"`)
- `legacy/data/uploads/` — agent images
- `legacy/data/chat-uploads/` — chat attachments

Dependencies: `mammoth` (DOCX), `pdf-parse` (PDF), `xlsx` (XLSX/XLS) — used for text extraction.

---

## 1. API routes (`legacy/server.js`)

| # | Method | Path | What it does | Calls |
|---|---|---|---|---|
| 1 | GET | `/` | Serves `public/index.html` | fs |
| 2 | POST | `/api/uploads/image` | Raw-body image upload (JPG/PNG/WebP, max 10 MB) for agent posts | fs → `data/uploads` |
| 3 | GET | `/api/workspaces` | Returns full library | `readPromptLibrary` |
| 4 | GET | `/api/prompts` | Legacy alias of #3 | `readPromptLibrary` |
| 5 | POST | `/api/workspaces` | Create workspace `{name}` with empty chats/agents/tasks/prompts/files/results/activity/memory | write library |
| 6 | POST | `/api/workspaces/reorder` | Reorder by `{ids:[]}` | write library |
| 7 | DELETE | `/api/workspaces/:id` | Delete workspace | write library |
| 8 | POST | `/api/workspaces/:id/files/upload` | Raw upload (header `x-file-name`; txt/md/csv/pdf/json/docx, max 20 MB), extracts text | `extractFileText` (pdf-parse, mammoth) |
| 9 | GET | `/api/workspaces/:id/:type` (`agents`\|`tasks`\|`prompts`\|`files`) | List items; tasks get computed `nextRunAt` | `getNextScheduledTaskRun` |
| 10 | POST | `/api/workspaces/:id/:type` (same 4 types) | Create item | write library |
| 11 | PATCH | `/api/workspaces/:id/tasks/:taskId` | Update task (incl. schedule) | write library |
| 12 | DELETE | `/api/workspaces/:id/tasks/:taskId` | Delete task | write library |
| 13 | PATCH | `/api/workspaces/:id/agents/:agentId` | Update agent (instructions, connections, contentQueue, schedule, tools, model…) | write library |
| 14 | GET | `/api/workspaces/:id/chats` | List workspace chats | — |
| 15 | POST | `/api/workspaces/:id/chats` | New chat ("שיחה חדשה") | write library |
| 16 | POST | `/api/workspaces/:id/chats/:chatId/messages` | Append message `{role, content}` | write library |
| 17 | POST | `/api/workspaces/:id/chats/:chatId/messages/:index/edit` | Edit message at index | write library — UNVERIFIED whether it also truncates/regenerates |
| 18 | POST | `/api/workspaces/:id/chats/:chatId/reply` | Generate AI reply `{content, model, attachmentIds}` | model provider (Hermes / OpenRouter / OpenClaw) + workspace memory/context builders |
| 19 | POST | `/api/workspaces/:id/chats/:chatId/regenerate` | Regenerate reply `{model, assistantIndex}` | same as #18 |
| 20 | GET | `/api/workspaces/:id/results` | List results | — |
| 21 | GET | `/api/facebook/posts/:publicId` | Find a post across all agents' `contentQueue` by `publicId` | — |
| 22 | GET | `/api/facebook/browser-health` | Checks Chrome CDP | `http://127.0.0.1:9222/json/version` |
| 23 | POST | `/api/facebook/session-check` | Starts a Hermes run asking if Facebook is logged in (`LOGGED_IN`/`LOGIN_REQUIRED`/`CHECKPOINT`/`UNKNOWN`), returns 202 | Hermes `/v1/runs` with `UTILITY_MODEL = google/gemini-3.6-flash` |
| 24 | GET | `/api/models` | `{models, defaultModel}` | `settings.json` |
| 25 | POST | `/api/workspaces/:id/files/:fileId/attach/:x` | Attach an existing workspace file to chat (reuses `extractedText`) | — ; meaning of 7th segment UNVERIFIED |
| 26 | POST | `/api/chat/attachments` | Raw upload for chat (pdf/txt/md/csv/json/docx/xlsx/xls, max 20 MB) + text extraction | `extractFileText`, `xlsx` |
| 27 | POST | `/api/chat` | Main chat (streaming per comment). Optional `workspaceId`/`chatId` for memory | Hermes / OpenRouter / OpenClaw, X search, web grounding, link verification, Binance price |
| 28 | POST | `/api/workspaces/:id/agents/:finderId/discovered-groups/:groupId/approve` \| `reject` | Approve/reject Facebook group found by a finder agent | write library |
| 29 | POST | `/api/workspaces/:id/agents/:agentId/discovered-groups/:groupId/create-post` | Create post for a discovered group | write library — UNVERIFIED whether AI is called |
| 30 | POST | `/api/workspaces/:id/agents/:agentId/run` | Runs an agent (rate-limit cooldown aware); may send Telegram critical alert | Hermes `/v1/runs` + polling `/v1/runs/:id`, `hermes send --to telegram` |
| 31 | POST | `/api/workspaces/:id/tasks/:taskId/run` | Runs task instructions, returns 202 | Hermes `/v1/runs` + polling |
| — | * | anything else | 404 `{error:"Not found"}` | — |

**Background jobs** (started in `server.listen`):
- `runScheduledFacebookPosts` — every 60 s (first after 5 s): posts with `status/timing = "scheduled"` whose `scheduledAt` (Asia/Jerusalem) has passed.
- `runScheduledTasks` — every 60 s (first after 7 s): tasks with `schedule.type` `once|daily|weekly` + `time HH:MM` (+`date` / `weekday`); calls route #31 on itself over HTTP; disables `once` tasks after run.

---

## 2. Frontend features (`legacy/public/index.html`)

Single page, RTL Hebrew. All "screens" are rendered by replacing `#messages` innerHTML (no router) — these are the "hidden" screens.

**Main layout:** `#sidebar` (with `#overlay` on mobile), `#workspaceList`, `#history`, `#messages`, `#composerArea`, `#pendingAttachments`, `#mentionMenu`, `#modelMenu`.

**Global chat (local):**
- New / open / delete chat, auto-title from first message, history list
- Send message, stop (AbortController), thinking status with live sources (`renderThinking`, `updateThinkingSources`)
- Source URL extraction from answers
- Model selector menu (from `/api/models`)
- Quick launchers: "Hermes Agent" and "OpenClaw Agent"
- File attachments (upload to `/api/chat/attachments`) with pending preview chips
- Voice input (Web Speech API, `webkitSpeechRecognition`)
- `@mention` workspaces in the composer (injects workspace context)
- Auto-resizing input, footer disclaimer

**Workspaces (server-backed):**
- List, create (`prompt()` dialog), expand/collapse, reorder — UNVERIFIED whether drag UI exists, endpoint exists
- Sections: Chat, Overview, Agents, Tasks, Prompts, Files, Results, Activity
- Workspace chat (server-stored messages, reply, regenerate, edit)
- Prompt library view (`openPromptLibrary`)
- Create resource form (agent / task / prompt), file upload (≤20 MB)

**Agent screens (hidden sub-views):**
- Agent details
- Instructions settings
- Connections settings (list/add/remove connections)
- Content settings + content queue
- New post / edit post (labels, image upload with previews, immediate vs scheduled timing)
- Schedule settings (custom days toggle)
- Tools settings
- Model settings
- Discovered Facebook groups (approve / reject / create post)

---

## 3. localStorage keys

| Key | Structure |
|---|---|
| `michael-ai-chats-v2` | `Array<Chat>` — `Chat = { id: string (uuid), title: string, messages: Message[], createdAt: number }`; `Message = { role: "user"\|"assistant", content: string, attachments?: Attachment[], createdAt?: number, model?: string }`. Not written while a workspace is active. Attachment shape UNVERIFIED. |
| `michael-ai-model` | string — selected model id |

No `sessionStorage` usage found.

---

## 4. External integrations

| Integration | How | Where |
|---|---|---|
| **Hermes Agent** | Local HTTP `http://127.0.0.1:8642/v1/chat/completions` and `/v1/runs`, `/v1/runs/:id` (Bearer `HERMES_API_KEY`); CLI `hermes send --to telegram` | chat, agents, tasks, session-check |
| **Hermes Python tools** | `execFile /usr/bin/python3 -c …` in `/usr/local/lib/hermes-agent` using `tools.x_search_tool`, `tools.web_tools` (web search/extract) and Playwright CDP link verification | `runDirectXSearch`, `runDirectWebGrounding`, `verifyUrl` |
| **OpenRouter** | `https://openrouter.ai/api/v1/chat/completions` (`OPENROUTER_API_KEY`) | non-Hermes models |
| **OpenClaw** | `docker exec openclaw-openclaw-gateway-1 … node openclaw.mjs agent` sourcing `/home/node/.openclaw/.env` | `openclaw:*` models |
| **Chrome (CDP)** | `http://127.0.0.1:9222` | Facebook browser health / automation |
| **Facebook** | Indirectly, via Hermes driving the logged-in browser | posts, groups, session check |
| **Telegram** | Via `hermes send` CLI | critical agent alerts |
| **Binance** | `https://api.binance.com/api/v3/ticker/price` | crypto prices in `/api/chat` |

Models list: `hermes-agent`, `openai/gpt-5.6-luna`, `openai/gpt-5.6-luna-pro`, `anthropic/claude-opus-5`, `anthropic/claude-sonnet-5`, `x-ai/grok-4.20`, `google/gemini-3.6-flash`, `deepseek/deepseek-v4-pro`, `anthropic/claude-fable-5`, plus OpenClaw: `openclaw:openrouter/openai/gpt-5.6-luna`, `…/moonshotai/kimi-k2.5`, `…/kimi-k2.6`, `openclaw:openrouter/auto`.

---

## 5. Environment variables

Read via `process.env` in `server.js`:
- `HERMES_API_KEY`
- `OPENROUTER_API_KEY`

Also sourced indirectly (not by server.js): `/home/node/.openclaw/.env` inside the OpenClaw container — contents UNVERIFIED.

---

## 6. React rebuild vs. VPS

**Can be rebuilt in React (frontend):**
- Entire UI: sidebar, chat, history, model selector, attachments UI, voice input, mentions, thinking/sources display
- All workspace sections and agent sub-screens (as real routes)
- localStorage chat history and model preference
- Calls to the VPS API (same endpoints)

**Could move to a hosted backend later (optional, not required):**
- JSON-file storage (`prompts.json`, `settings.json`, uploads) → a database + file storage
- OpenRouter calls, file text extraction, Binance lookup

**Must stay on the VPS:**
- Hermes Agent (localhost:8642), its Python tools, and `hermes` CLI (Telegram)
- OpenClaw (Docker container, `docker exec`)
- Chrome/CDP on :9222 and all Facebook automation (logged-in browser session)
- Scheduled posts / tasks scanners (long-running `setInterval`)
- Anything using `child_process` / local filesystem paths

Practical consequence: the new React app needs the VPS API reachable over HTTPS with CORS + authentication — currently the server has **no auth and no CORS** and binds to a Docker bridge IP, so how it is exposed today is UNVERIFIED.
