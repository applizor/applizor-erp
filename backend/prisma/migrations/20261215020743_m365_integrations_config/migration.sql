-- Microsoft 365 / Slack per-tenant integration credentials (secrets encrypted at rest).
ALTER TABLE "Company" ADD COLUMN "integrationsConfig" JSONB;
