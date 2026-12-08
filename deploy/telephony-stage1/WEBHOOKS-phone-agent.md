# Phone-agent webhooks (agent level only, NOT workspace-wide)

Both webhooks are set on the phone agent `agent_8001m92cek3sea5shenwnwmmemcn` through its
`workspace_overrides`, so the workspace settings and browser Maya (`agent_2501m8shh0jeetftx3jgemhscsbw`) are untouched.
State on 2026-12-05: workspace has no webhooks; both agents have the call-start webhook off.

## A. End-of-call report (post-call)
1. Michael, ElevenLabs UI: Agents > Settings > Webhooks > Create webhook
   - name `maya-phone-post-call`, URL `https://michael1986.com/api/tel/el/post`, authentication HMAC
   - copy the signing secret shown once (starts with `wsec_`, older format `whsec_`); do NOT paste it in a chat
   - do NOT select it as the workspace post-call webhook (leave the workspace setting empty)
2. Michael, server: `bash setup_tel_secrets.txt webhook` and paste the secret (hidden)
3. Claude: phone agent only -> `workspace_overrides.webhooks = { post_call_webhook_id: <id>, events: ["transcript"], send_audio: false }`

## B. Call start (conversation initiation)
Claude: phone agent only ->
- `workspace_overrides.conversation_initiation_client_data_webhook = { url: "https://michael1986.com/api/tel/el/init", request_headers: { "x-tel-tool-token": { secret_id: "PYmE7xzkFpBNlb4xiIKk" } } }`
- `overrides.enable_conversation_initiation_client_data_from_webhook = true`
Only fires for inbound phone calls to this agent; the agent has no number yet, so nothing is triggered until a number is assigned.

## Checks after setting (read-only)
- browser agent: `workspace_overrides.webhooks.post_call_webhook_id` empty, initiation webhook flag false
- workspace settings: no post-call webhook
- server overview: `readiness.webhookSecret = true`, telephony `enabled=false`

## Rollback
- phone agent: set `post_call_webhook_id` to null, initiation flag false (instant)
- ElevenLabs: delete webhook `maya-phone-post-call`
- server: `rm /opt/michael-ai/telephony/elevenlabs-webhook.secret`
