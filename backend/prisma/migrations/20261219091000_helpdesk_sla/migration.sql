-- D6-B5: SLA columns on Ticket + HelpdeskSlaPolicy (spec §4.1 SLA part + §4.4).
-- Additive only, koi backfill nahi (existing tickets ke due timestamps null rehte hain).
-- Rollback: DROP TABLE "HelpdeskSlaPolicy";
--           ALTER TABLE "Ticket" DROP COLUMN (5 SLA columns);
--           DROP INDEX "Ticket_companyId_status_idx", "Ticket_resolutionDueAt_idx", "Ticket_firstResponseDueAt_idx";

-- AlterTable
ALTER TABLE "Ticket" ADD COLUMN "firstResponseDueAt" TIMESTAMP(3),
ADD COLUMN "resolutionDueAt" TIMESTAMP(3),
ADD COLUMN "firstRespondedAt" TIMESTAMP(3),
ADD COLUMN "firstResponseBreachedAt" TIMESTAMP(3),
ADD COLUMN "resolutionBreachedAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "HelpdeskSlaPolicy" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "priority" TEXT NOT NULL,
    "firstResponseMinutes" INTEGER NOT NULL,
    "resolutionMinutes" INTEGER NOT NULL,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "HelpdeskSlaPolicy_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "Ticket_companyId_status_idx" ON "Ticket"("companyId", "status");

-- CreateIndex
CREATE INDEX "Ticket_resolutionDueAt_idx" ON "Ticket"("resolutionDueAt");

-- CreateIndex
CREATE INDEX "Ticket_firstResponseDueAt_idx" ON "Ticket"("firstResponseDueAt");

-- CreateIndex
CREATE INDEX "HelpdeskSlaPolicy_companyId_idx" ON "HelpdeskSlaPolicy"("companyId");

-- CreateIndex
CREATE UNIQUE INDEX "HelpdeskSlaPolicy_companyId_priority_key" ON "HelpdeskSlaPolicy"("companyId", "priority");
