# B1 — Telnyx → ElevenLabs → Maya (inbound only)

Number: `<MAYA_NUMBER>` — whichever number is approved. The current candidate is kept only in the admin settings (`/telephony` → "המספר של מאיה"), never in code, webhooks or the agent.
Phone agent: `agent_8001m92cek3sea5shenwnwmmemcn` (separate from the browser agent; no number, no webhooks, no tools yet). Tests: 5/5 passed (text only).

## Path
Caller → Telnyx number → SIP (FQDN connection, TCP) → `sip.rtc.elevenlabs.io` → phone agent.
Server (michael1986.com) is reached only by ElevenLabs webhooks (init, post-call, take_message). No new ports.

## Step A — Telnyx (Michael, portal; free)
1. Voice » SIP Trunking » Create SIP Connection » type **FQDN** » name `maya-elevenlabs`.
2. Authentication & Routing: Add FQDN `sip.rtc.elevenlabs.io` (port 5060, TCP).
   Outbound credentials: leave empty (B1 is inbound only).
3. Inbound tab: Destination Number Format **+E.164**; SIP Transport **TCP**; codecs G.711 (PCMU/PCMA).
4. Numbers tab: assign `<MAYA_NUMBER>` to this connection — **only after the number is Active and the go-ahead is given**.
5. Do NOT create an Outbound Voice Profile (no outbound in B1).

## Step B — ElevenLabs (Claude via API after approval; free)
1. Import phone number: provider SIP trunk, number `<MAYA_NUMBER>`, label `Maya Telnyx`, inbound transport TCP, media encryption off/allowed, no outbound address.
2. Assign it to `agent_8001m92cek3sea5shenwnwmmemcn`.

## Step C — Server secrets + webhooks (separate approval)
1. Michael runs `setup_tel_secrets.txt` (tool token shown once; webhook HMAC typed hidden).
2. ElevenLabs workspace secret `tel_tool_token` = same token (Michael types it in the ElevenLabs UI).
3. Post-call webhook → `https://michael1986.com/api/tel/el/post` (HMAC). Note: workspace-wide; server already ignores non-phone agents.
4. Init webhook → `https://michael1986.com/api/tel/el/init` with header `x-tel-tool-token`; enable on the phone agent only.
5. Tool `take_message` → `/api/tel/tool/message` (spec in phone-agent.json); attach to phone agent.
6. `/telephony`: provider sip, phoneAgentId = the agent id, messageNotify = urgent. Switch stays OFF until the test call.

## Step D — First test call (approval; paid, ~1-2 min)
From the second Partner line, call `<MAYA_NUMBER>` directly (no forwarding yet). Expect Hebrew greeting, message flow, end_call.
Check: conversation in ElevenLabs, message in /telephony, push for urgent only, Telnyx CDR.

## Step E — Forwarding from main line (later, separate approval)
Partner conditional forwarding to `<MAYA_NUMBER>` (*61*/*67*/*62*). Cancel all: ##002#.

## Rollback (each step independent)
- Telnyx: unassign the number from the connection (calls stop reaching ElevenLabs).
- ElevenLabs: unassign/delete the imported number; delete the phone agent if needed. Browser agent untouched.
- Server: telephony switch OFF; webhooks reject without secrets; Caddy exception rollback script exists.
- Partner: ##002#.

## Switching the number (no code change)
Layers are independent: Telnyx connection (number-agnostic) · Telnyx number assignment · ElevenLabs imported number · phone agent (number-agnostic) · server webhooks (number-agnostic) · `/telephony` settings.
1. Telnyx: assign the new number to the same `maya-elevenlabs` connection; unassign/release the old one.
2. ElevenLabs: import the new number (SIP trunk), assign it to the same phone agent; delete the old imported number.
3. `/telephony`: change "המספר של מאיה" and save.
4. Partner: re-point conditional forwarding to the new number.
Nothing else changes: agent, tool, webhooks, secrets and Caddy stay as they are.
