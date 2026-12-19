-- D6-B7: portal tickets (spec §4.1 client/source columns + createdById nullable, §4.2 message sender columns).
-- createdById NOT NULL -> NULL ek loosening hai; baaki additive (defaults existing rows cover karte hain).
-- Rollback (spec §4.6) - sirf tab jab zero portal tickets/sender rows confirm hon:
--   DELETE FROM "TicketMessage" WHERE "senderType" <> 'user';
--   DELETE FROM "Ticket" WHERE "source" = 'portal';
--   ALTER TABLE "TicketMessage" DROP COLUMN "clientMemberId", DROP COLUMN "clientId", DROP COLUMN "senderType";
--   ALTER TABLE "Ticket" DROP COLUMN "source", DROP COLUMN "clientMemberId", DROP COLUMN "clientId";
--   ALTER TABLE "Ticket" ALTER COLUMN "createdById" SET NOT NULL;

-- DropForeignKey (createdById optional hone par default SET NULL hota hai)
ALTER TABLE "Ticket" DROP CONSTRAINT "Ticket_createdById_fkey";

-- AlterTable
ALTER TABLE "Ticket" ALTER COLUMN "createdById" DROP NOT NULL,
ADD COLUMN "clientId" TEXT,
ADD COLUMN "clientMemberId" TEXT,
ADD COLUMN "source" TEXT NOT NULL DEFAULT 'staff';

-- AlterTable
ALTER TABLE "TicketMessage" ADD COLUMN "senderType" TEXT NOT NULL DEFAULT 'user',
ADD COLUMN "clientId" TEXT,
ADD COLUMN "clientMemberId" TEXT;

-- CreateIndex
CREATE INDEX "Ticket_clientId_idx" ON "Ticket"("clientId");

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Ticket" ADD CONSTRAINT "Ticket_clientMemberId_fkey" FOREIGN KEY ("clientMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketMessage" ADD CONSTRAINT "TicketMessage_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TicketMessage" ADD CONSTRAINT "TicketMessage_clientMemberId_fkey" FOREIGN KEY ("clientMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;
