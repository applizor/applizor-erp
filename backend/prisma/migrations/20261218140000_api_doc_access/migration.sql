-- CreateTable
CREATE TABLE "ApiDocAccess" (
    "id" TEXT NOT NULL,
    "docId" TEXT NOT NULL,
    "clientTeamMemberId" TEXT,
    "userId" TEXT,
    "level" TEXT NOT NULL DEFAULT 'view',
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiDocAccess_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ApiDocAccess_docId_clientTeamMemberId_key" ON "ApiDocAccess"("docId", "clientTeamMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiDocAccess_docId_userId_key" ON "ApiDocAccess"("docId", "userId");

-- CreateIndex
CREATE INDEX "ApiDocAccess_clientTeamMemberId_idx" ON "ApiDocAccess"("clientTeamMemberId");

-- CreateIndex
CREATE INDEX "ApiDocAccess_userId_idx" ON "ApiDocAccess"("userId");

-- AddForeignKey
ALTER TABLE "ApiDocAccess" ADD CONSTRAINT "ApiDocAccess_docId_fkey" FOREIGN KEY ("docId") REFERENCES "ApiDoc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiDocAccess" ADD CONSTRAINT "ApiDocAccess_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiDocAccess" ADD CONSTRAINT "ApiDocAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
