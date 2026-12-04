# PELONI CRM: integration status

Status as of 2026-12-04: the current CRM code is deployed. Demo, website agreement, website approval and AI decision actions are enabled; these may trigger real communications or invoices. HighLevel workflows OPS-01, OPS-02, OPS-03, OPS-04, OPS-07 and OPS-10 are published. OPS-03 creates a manual verification task; its automatic in-development tag is disabled. OPS-05, OPS-08, OPS-09 and OPS-11 remain drafts.

Evidence binding is enabled in live mode, but live document binding is deliberately blocked until the source can distinguish test and live documents. Test payments cannot confirm live payments. A completed agreement trigger, the complete payment flow and protection from simultaneous duplicate events are not yet proven end to end. Do not treat workflow tags alone as proof of a specific payment.

Use fictional contacts and controlled email addresses for testing. CRM actions can send real messages and invoices. Check the recipient, account, mode and existing records before executing them. Keep database exports, production configuration and secrets out of the repository. Take and restore-test a fresh private D1 backup before any migration.

The operator analytics and deliverables are deployed, but payment attribution, revenue and commissions remain limited by verified payment evidence. Local tests do not establish end-to-end readiness. See `cloud/STAGING_E2E.md` for historical staging notes; its dated configuration and status descriptions are not the current production configuration.
