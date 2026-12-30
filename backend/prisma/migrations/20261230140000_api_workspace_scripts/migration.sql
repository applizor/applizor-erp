-- Additive migration: add Postman-compatible Before-request & After-response scripts + pathParams
ALTER TABLE "ApiCollection" ADD COLUMN IF NOT EXISTS "scripts" JSONB;
ALTER TABLE "ApiFolder" ADD COLUMN IF NOT EXISTS "scripts" JSONB;
ALTER TABLE "ApiRequest" ADD COLUMN IF NOT EXISTS "scripts" JSONB;
ALTER TABLE "ApiRequest" ADD COLUMN IF NOT EXISTS "pathParams" JSONB;
