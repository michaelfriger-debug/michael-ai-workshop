# Outbound calls of Maya, v1 (prepared 27.12.2026, not installed)

- `phoneOutbound.js`: new server module. Results, Hebrew summary, one notification per call, history, language rules, approval bound to number and purpose. `telephony.js` is not changed.
- `patch_server.js`: connects it to `server.js` (3 edited lines, 6 new ones, exactly reversible).
- `deploy_phone_outbound.txt`, `ob_tools.js`: installer with dry run, automatic rollback and boot protection. Refuses while outbound dialing is on.
- `outbound-agent-change.json`: the change for the outbound agent only. Not applied. Existing recordings are not affected.
- `PROPOSAL-inbound-during-outbound.diff`: a separate proposal. Not part of the install.
- Order: server install, agent change, merge of the site branch, then turning dialing on. Each one needs its own approval.
