# PELONI CRM: integration status

The repository contains operator CRM source and a work-in-progress HighLevel integration. Local tests do not establish end-to-end readiness. Contact creation and linking have been tested; document, invoice, subscription and payment bindings require integration testing against the staging Worker. Manager actions that set tags remain disabled.

Never run real payments, send real agreements, or enable OPS without approval. Use separate sandbox resources and verified backups before production D1 migrations. The example Wrangler configurations contain placeholders and have no cron triggers. Check all deployment settings and authorization rules before use.

See `cloud/STAGING_E2E.md` for the verified map of CRM actions to HighLevel workflows, the staging end-to-end procedure and the release checklist.

Current state (2026-12-03):
- Each deployment reconciles exactly one HighLevel payment mode (`EVIDENCE_MODE`); test-mode evidence is labelled and never shown on a live deployment.
- Bindings: website invoices, AI subscriptions, CSA and AI authorization documents (documents only in test mode until a live/test discriminator is verified).
- Manager actions require `GHL_DECISIONS_ENABLED=true` and an explicit per-action `GHL_DECISIONS_ALLOWED` list. `ai_off_confirmed` triggers a published workflow (AI-13S) that emails the client immediately.
- The temporary paid-invoice diagnostic route was removed from the code; production still has it until the next reviewed deployment.

The repository deliberately excludes customer databases, SQL backups, secrets, internal handoff notes and live deployment configurations.

## Operator analytics and deliverables (work in progress)

Owner-only analytics counts recorded call outcomes and card status events by operator and period (UTC). Paid deals, revenue and commissions are unavailable until payment attribution is reliable. The demo/site block lets the owner save links and staff copy them; readiness is displayed in that block and does not change the overall deal stage or send a message. The D1 schema in `cloud/deliverables.sql` is not applied in production. Test and take a fresh verified private backup before any production migration. Sandbox routing for the new scripts must also be verified before deployment.
