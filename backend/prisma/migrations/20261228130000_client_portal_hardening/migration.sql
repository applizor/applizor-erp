-- Additive hardening migration for Client Portal & staff-controlled API access.
ALTER TABLE "Document" ADD COLUMN IF NOT EXISTS "clientMemberId" TEXT;
CREATE INDEX IF NOT EXISTS "Document_clientMemberId_idx" ON "Document"("clientMemberId");

ALTER TABLE "ApiWorkspaceSettings"
  ADD COLUMN IF NOT EXISTS "clientApiEnabled" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS "clientDefaultCollectionLevel" TEXT NOT NULL DEFAULT 'none',
  ADD COLUMN IF NOT EXISTS "clientDefaultDocLevel" TEXT NOT NULL DEFAULT 'none';

ALTER TABLE "ApiRequestHistory" ADD COLUMN IF NOT EXISTS "actorClientId" TEXT;
CREATE INDEX IF NOT EXISTS "ApiRequestHistory_projectId_actorClientId_createdAt_idx"
  ON "ApiRequestHistory"("projectId", "actorClientId", "createdAt");
