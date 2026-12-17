-- CreateTable
CREATE TABLE "ApiCollection" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "documentation" TEXT,
    "order" INTEGER NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiCollection_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiFolder" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "parentId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "documentation" TEXT,
    "order" INTEGER NOT NULL,

    CONSTRAINT "ApiFolder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiRequest" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "folderId" TEXT,
    "name" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'GET',
    "url" TEXT NOT NULL,
    "headers" JSONB,
    "queryParams" JSONB,
    "body" JSONB,
    "auth" JSONB,
    "documentation" TEXT,
    "order" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiRequest_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiEnvironment" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "variables" JSONB NOT NULL,
    "isActive" BOOLEAN NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiEnvironment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiCollectionAccess" (
    "id" TEXT NOT NULL,
    "collectionId" TEXT NOT NULL,
    "clientTeamMemberId" TEXT,
    "userId" TEXT,
    "level" TEXT NOT NULL DEFAULT 'view',
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiCollectionAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiFolderAccess" (
    "id" TEXT NOT NULL,
    "folderId" TEXT NOT NULL,
    "clientTeamMemberId" TEXT,
    "userId" TEXT,
    "level" TEXT NOT NULL DEFAULT 'view',
    "grantedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiFolderAccess_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiRequestHistory" (
    "id" TEXT NOT NULL,
    "requestId" TEXT,
    "projectId" TEXT NOT NULL,
    "actorUserId" TEXT,
    "actorClientMemberId" TEXT,
    "method" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "requestSnapshot" JSONB,
    "responseStatus" INTEGER,
    "durationMs" INTEGER,
    "responseSize" INTEGER,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ApiRequestHistory_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ApiDoc" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "parentId" TEXT,
    "title" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "order" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ApiDoc_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ApiCollection_projectId_idx" ON "ApiCollection"("projectId");

-- CreateIndex
CREATE INDEX "ApiFolder_collectionId_idx" ON "ApiFolder"("collectionId");

-- CreateIndex
CREATE INDEX "ApiFolder_parentId_idx" ON "ApiFolder"("parentId");

-- CreateIndex
CREATE INDEX "ApiRequest_collectionId_idx" ON "ApiRequest"("collectionId");

-- CreateIndex
CREATE INDEX "ApiRequest_folderId_idx" ON "ApiRequest"("folderId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiEnvironment_projectId_name_key" ON "ApiEnvironment"("projectId", "name");

-- CreateIndex
CREATE INDEX "ApiCollectionAccess_clientTeamMemberId_idx" ON "ApiCollectionAccess"("clientTeamMemberId");

-- CreateIndex
CREATE INDEX "ApiCollectionAccess_userId_idx" ON "ApiCollectionAccess"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiCollectionAccess_collectionId_clientTeamMemberId_key" ON "ApiCollectionAccess"("collectionId", "clientTeamMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiCollectionAccess_collectionId_userId_key" ON "ApiCollectionAccess"("collectionId", "userId");

-- CreateIndex
CREATE INDEX "ApiFolderAccess_clientTeamMemberId_idx" ON "ApiFolderAccess"("clientTeamMemberId");

-- CreateIndex
CREATE INDEX "ApiFolderAccess_userId_idx" ON "ApiFolderAccess"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiFolderAccess_folderId_clientTeamMemberId_key" ON "ApiFolderAccess"("folderId", "clientTeamMemberId");

-- CreateIndex
CREATE UNIQUE INDEX "ApiFolderAccess_folderId_userId_key" ON "ApiFolderAccess"("folderId", "userId");

-- CreateIndex
CREATE INDEX "ApiRequestHistory_projectId_createdAt_idx" ON "ApiRequestHistory"("projectId", "createdAt");

-- CreateIndex
CREATE INDEX "ApiDoc_projectId_idx" ON "ApiDoc"("projectId");

-- CreateIndex
CREATE INDEX "ApiDoc_parentId_idx" ON "ApiDoc"("parentId");

-- AddForeignKey
ALTER TABLE "ApiCollection" ADD CONSTRAINT "ApiCollection_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiFolder" ADD CONSTRAINT "ApiFolder_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "ApiCollection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiFolder" ADD CONSTRAINT "ApiFolder_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ApiFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiRequest" ADD CONSTRAINT "ApiRequest_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "ApiCollection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiRequest" ADD CONSTRAINT "ApiRequest_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "ApiFolder"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiEnvironment" ADD CONSTRAINT "ApiEnvironment_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiCollectionAccess" ADD CONSTRAINT "ApiCollectionAccess_collectionId_fkey" FOREIGN KEY ("collectionId") REFERENCES "ApiCollection"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiCollectionAccess" ADD CONSTRAINT "ApiCollectionAccess_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiCollectionAccess" ADD CONSTRAINT "ApiCollectionAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiFolderAccess" ADD CONSTRAINT "ApiFolderAccess_folderId_fkey" FOREIGN KEY ("folderId") REFERENCES "ApiFolder"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiFolderAccess" ADD CONSTRAINT "ApiFolderAccess_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiFolderAccess" ADD CONSTRAINT "ApiFolderAccess_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiDoc" ADD CONSTRAINT "ApiDoc_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ApiDoc" ADD CONSTRAINT "ApiDoc_parentId_fkey" FOREIGN KEY ("parentId") REFERENCES "ApiDoc"("id") ON DELETE CASCADE ON UPDATE CASCADE;

