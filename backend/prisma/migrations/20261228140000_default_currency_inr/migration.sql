-- Change default fallback currency from USD to INR (Made in India default).
-- Existing rows are preserved untouched; only new rows without an explicit currency use INR.

ALTER TABLE "Company" ALTER COLUMN "currency" SET DEFAULT 'INR';
ALTER TABLE "SubscriptionPlan" ALTER COLUMN "currency" SET DEFAULT 'INR';
ALTER TABLE "tenant_plans" ALTER COLUMN "currency" SET DEFAULT 'INR';
