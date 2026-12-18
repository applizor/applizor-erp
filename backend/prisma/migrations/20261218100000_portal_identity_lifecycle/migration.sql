-- Portal identity lifecycle (C1): invite/reset tokens for Client + ClientTeamMember.
-- Raw token kabhi store nahi hota - sirf sha256 hash (unique); single-use via usedAt.

-- CreateTable
CREATE TABLE "PortalAuthToken" (
    "id" TEXT NOT NULL,
    "clientId" TEXT,
    "clientTeamMemberId" TEXT,
    "tokenHash" TEXT NOT NULL,
    "purpose" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PortalAuthToken_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "PortalAuthToken_tokenHash_key" ON "PortalAuthToken"("tokenHash");

-- CreateIndex
CREATE INDEX "PortalAuthToken_clientId_idx" ON "PortalAuthToken"("clientId");

-- CreateIndex
CREATE INDEX "PortalAuthToken_clientTeamMemberId_idx" ON "PortalAuthToken"("clientTeamMemberId");

-- AddForeignKey
ALTER TABLE "PortalAuthToken" ADD CONSTRAINT "PortalAuthToken_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PortalAuthToken" ADD CONSTRAINT "PortalAuthToken_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
