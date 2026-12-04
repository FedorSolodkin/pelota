# PELONI CRM: integration status

Status as of 2026-12-04: the current CRM code is deployed. Demo, website agreement, website approval and AI decision actions are enabled; these may trigger real communications or invoices. HighLevel workflows OPS-01, OPS-02, OPS-03, OPS-04, OPS-07 and OPS-10 are published. OPS-03 creates a manual verification task; its automatic in-development tag is disabled. OPS-05, OPS-08, OPS-09 and OPS-11 remain drafts.

Evidence binding is enabled in live mode, but live document binding is deliberately blocked until the source can distinguish test and live documents. Test payments cannot confirm live payments. A completed agreement trigger, the complete payment flow and protection from simultaneous duplicate events are not yet proven end to end. Do not treat workflow tags alone as proof of a specific payment.

Use fictional contacts and controlled email addresses for testing. CRM actions can send real messages and invoices. Check the recipient, account, mode and existing records before executing them. Keep database exports, production configuration and secrets out of the repository. Take and restore-test a fresh private D1 backup before any migration.

The operator analytics and deliverables are deployed, but payment attribution, revenue and commissions remain limited by verified payment evidence. Local tests do not establish end-to-end readiness. See `cloud/STAGING_E2E.md` for historical staging notes; its dated configuration and status descriptions are not the current production configuration.

## Update 2026-12-04 (evening)

- **Website flow, end to end, verified through the cabinet** (test deal "E2E Cabinet Approve"): CSA → both signatures → 25% invoice → PAY-04 → one OPS-03 task → cabinet confirms the deposit → website approved in the cabinet → OPS-04 75% invoice → PAY-07. Card payments were verified on four earlier test invoices; the last two were recorded manually in HighLevel.
- **Test deal mode** (PR #2) is deployed and enabled (`TEST_DEALS_ENABLED=true`). All `PELONI TEST` cards are marked; test contacts in HighLevel carry `peloni-test`.
- **Live invoices**: the four "Send invoice" actions in OPS-02/OPS-04 and the three AI invoice actions in OPS-08 are in **Live** mode.
- **AI** verified: trial (AI-09), authorization (OPS-07 → AI-11/OPS-AI11B), decline (OPS-10 → AI-13S), billing (OPS-08: $449 webai, $297 + $499 standalone), cancellation (OPS-11 → email 17). Published: OPS-08, OPS-09, OPS-11, OPS-AI11B.
- **OPS-08 fixes**: the First Paid Day wait now continues when the date has passed (previously it exited without billing); contacts tagged `peloni-test` stop before any invoice.
- **Manual steps by design**: staff add `peloni-ai-trial-started`, `peloni-ai-activation-confirmed` and the "PELONI AI First Paid Day" field; staff end the recurring invoice before adding `peloni-ai-billing-stopped`.
- **Cabinet AI payment** (branch `feat/ai-invoice-evidence`): a paid monthly AI invoice can be bound as `ai_paid` ($449 webai / $499 AI) and confirms the AI stream.
- **AI callback** (`site-worker/`): hardened without SMS; deploy instructions in `site-worker/README.md`.
