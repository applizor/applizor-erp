CREATE TABLE IF NOT EXISTS "ApiWorkspaceUserSession" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "actorKey" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiWorkspaceUserSession_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ApiWorkspaceUserSession_projectId_actorKey_key" ON "ApiWorkspaceUserSession"("projectId", "actorKey");
CREATE INDEX IF NOT EXISTS "ApiWorkspaceUserSession_projectId_idx" ON "ApiWorkspaceUserSession"("projectId");

DO $$ BEGIN
    ALTER TABLE "ApiWorkspaceUserSession" ADD CONSTRAINT "ApiWorkspaceUserSession_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;
