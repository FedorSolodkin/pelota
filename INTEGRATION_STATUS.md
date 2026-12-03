# PELONI CRM: integration status

The repository contains operator CRM source and a work-in-progress HighLevel integration. Local tests do not establish end-to-end readiness. Contact creation and linking have been tested; document, invoice and payment bindings require further integration testing. Manager actions that set tags remain disabled.

Never run real payments, send real agreements, or enable OPS without approval. Use separate sandbox resources and verified backups before production D1 migrations. The example Wrangler configurations contain placeholders and have no cron triggers. Check all deployment settings and authorization rules before use.

The repository deliberately excludes customer databases, SQL backups, secrets, internal handoff notes and live deployment configurations.
