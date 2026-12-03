# PELONI CRM: integration status

The repository contains operator CRM source and a work-in-progress HighLevel integration. Local tests do not establish end-to-end readiness. Contact creation and linking have been tested; document, invoice and payment bindings require further integration testing. Manager actions that set tags remain disabled.

Never run real payments, send real agreements, or enable OPS without approval. Use separate sandbox resources and verified backups before production D1 migrations. The example Wrangler configurations contain placeholders and have no cron triggers. Check all deployment settings and authorization rules before use.

The repository deliberately excludes customer databases, SQL backups, secrets, internal handoff notes and live deployment configurations.

## Operator analytics and deliverables (work in progress)

Owner-only analytics counts recorded call outcomes and card status events by operator and period (UTC). Paid deals, revenue and commissions are unavailable until payment attribution is reliable. The demo/site block lets the owner save links and staff copy them; readiness is displayed in that block and does not change the overall deal stage or send a message. The D1 schema in `cloud/deliverables.sql` is not applied in production. Test and take a fresh verified private backup before any production migration. Sandbox routing for the new scripts must also be verified before deployment.
