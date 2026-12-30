CREATE TABLE IF NOT EXISTS "UserTaskOrder" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "actorKey" TEXT NOT NULL,
    "scopeKey" TEXT NOT NULL,
    "viewMode" TEXT NOT NULL,
    "state" JSONB NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "UserTaskOrder_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "UserTaskOrder_companyId_actorKey_scopeKey_viewMode_key"
    ON "UserTaskOrder"("companyId", "actorKey", "scopeKey", "viewMode");

CREATE INDEX IF NOT EXISTS "UserTaskOrder_companyId_actorKey_idx"
    ON "UserTaskOrder"("companyId", "actorKey");
