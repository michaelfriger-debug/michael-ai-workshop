# Outbound calls of Maya, v1 (prepared 27.12.2026, not installed)

- `phoneOutbound.js`: new server module. Results, Hebrew summary, one notification per call (result only, never a name, number or purpose), history, language rules, approval bound to number and purpose. `telephony.js` is not changed.
- `patch_server.js`: connects it to `server.js` (3 edited lines, 6 new ones, exactly reversible).
- `deploy_phone_outbound.txt`, `ob_tools.js`: installer with dry run, automatic rollback and boot protection. Refuses while outbound dialing is on.
- `outbound-agent-change.json`: the change for the outbound agent only. Not applied. Existing recordings are not affected.
- Not included: any change to inbound calls, also not the idea of answering a caller during an outbound call.
- Order: server install, agent change, merge of the site branch, then turning dialing on. Each one needs its own approval.
