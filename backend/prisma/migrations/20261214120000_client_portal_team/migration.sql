-- Client Portal Team (P1): portal sub-identity + project membership + task collaboration joins.

-- AlterTable
ALTER TABLE "TaskComment" ADD COLUMN     "clientMemberId" TEXT;

-- AlterTable
ALTER TABLE "TaskHistory" ADD COLUMN     "clientMemberId" TEXT;

-- CreateTable
CREATE TABLE "ClientTeamMember" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT,
    "status" TEXT NOT NULL DEFAULT 'invited',
    "invitedBy" TEXT,
    "lastLogin" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ClientTeamMember_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TaskClientAssignee" (
    "id" TEXT NOT NULL,
    "taskId" TEXT NOT NULL,
    "clientTeamMemberId" TEXT NOT NULL,

    CONSTRAINT "TaskClientAssignee_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ProjectClientMember" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "clientTeamMemberId" TEXT NOT NULL,
    "role" TEXT NOT NULL DEFAULT 'member',
    "canManageTasks" BOOLEAN NOT NULL DEFAULT false,
    "canReviewMilestones" BOOLEAN NOT NULL DEFAULT false,
    "canUploadDocuments" BOOLEAN NOT NULL DEFAULT false,
    "canComment" BOOLEAN NOT NULL DEFAULT true,
    "canViewBudget" BOOLEAN NOT NULL DEFAULT false,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ProjectClientMember_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "ClientTeamMember_email_key" ON "ClientTeamMember"("email");

-- CreateIndex
CREATE INDEX "ClientTeamMember_companyId_clientId_idx" ON "ClientTeamMember"("companyId", "clientId");

-- CreateIndex
CREATE UNIQUE INDEX "TaskClientAssignee_taskId_clientTeamMemberId_key" ON "TaskClientAssignee"("taskId", "clientTeamMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "ProjectClientMember_projectId_clientTeamMemberId_key" ON "ProjectClientMember"("projectId", "clientTeamMemberId");

-- AddForeignKey
ALTER TABLE "ClientTeamMember" ADD CONSTRAINT "ClientTeamMember_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ClientTeamMember" ADD CONSTRAINT "ClientTeamMember_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskComment" ADD CONSTRAINT "TaskComment_clientMemberId_fkey" FOREIGN KEY ("clientMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskHistory" ADD CONSTRAINT "TaskHistory_clientMemberId_fkey" FOREIGN KEY ("clientMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskClientAssignee" ADD CONSTRAINT "TaskClientAssignee_taskId_fkey" FOREIGN KEY ("taskId") REFERENCES "Task"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TaskClientAssignee" ADD CONSTRAINT "TaskClientAssignee_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectClientMember" ADD CONSTRAINT "ProjectClientMember_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ProjectClientMember" ADD CONSTRAINT "ProjectClientMember_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
