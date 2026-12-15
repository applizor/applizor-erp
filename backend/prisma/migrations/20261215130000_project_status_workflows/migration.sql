-- Custom per-project task workflows (ProjectStatus).
-- Task.status ab project ke ProjectStatus.key se match karta hai; existing
-- projects ke liye purana 4-status workflow backfill hota hai (idempotent).

-- CreateTable
CREATE TABLE "ProjectStatus" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'todo',
    "color" TEXT NOT NULL DEFAULT '#64748b',
    "order" INTEGER NOT NULL DEFAULT 0,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "portalVisible" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectStatus_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ProjectStatus_projectId_idx" ON "ProjectStatus"("projectId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectStatus_projectId_key_key" ON "ProjectStatus"("projectId", "key");

-- AddForeignKey
ALTER TABLE "ProjectStatus" ADD CONSTRAINT "ProjectStatus_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill: har existing project ke liye default workflow.
INSERT INTO "ProjectStatus" ("id", "projectId", "name", "key", "category", "color", "order", "isDefault", "portalVisible", "createdAt", "updatedAt")
SELECT
    gen_random_uuid()::text,
    p."id",
    v."name",
    v."key",
    v."category",
    '#64748b',
    v."order",
    v."isDefault",
    true,
    CURRENT_TIMESTAMP,
    CURRENT_TIMESTAMP
FROM "Project" p
CROSS JOIN (VALUES
    ('Todo', 'todo', 'todo', 0, true),
    ('In Progress', 'in-progress', 'in_progress', 1, false),
    ('In Review', 'review', 'review', 2, false),
    ('Done', 'done', 'done', 3, false)
) AS v("name", "key", "category", "order", "isDefault")
ON CONFLICT ("projectId", "key") DO NOTHING;
