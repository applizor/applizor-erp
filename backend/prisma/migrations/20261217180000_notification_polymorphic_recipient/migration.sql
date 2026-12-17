-- Notification polymorphic recipient (Phase 2.5 client team in-app notifications).
-- Existing rows: userId intact, recipientType default 'user' (staff notifications).

-- AlterTable
ALTER TABLE "notifications" ALTER COLUMN "userId" DROP NOT NULL,
ADD COLUMN     "clientTeamMemberId" TEXT,
ADD COLUMN     "clientId" TEXT,
ADD COLUMN     "recipientType" TEXT NOT NULL DEFAULT 'user';

-- CreateIndex
CREATE INDEX "notifications_clientTeamMemberId_idx" ON "notifications"("clientTeamMemberId");

-- CreateIndex
CREATE INDEX "notifications_clientId_idx" ON "notifications"("clientId");

-- CreateIndex
CREATE INDEX "notifications_clientTeamMemberId_isRead_idx" ON "notifications"("clientTeamMemberId", "isRead");

-- CreateIndex
CREATE INDEX "notifications_clientId_isRead_idx" ON "notifications"("clientId", "isRead");

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
