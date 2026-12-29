-- Microsoft 365 Project SharePoint Sync & Employee Personal Connections

CREATE TABLE IF NOT EXISTS "ProjectSharePointConfig" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "siteName" TEXT,
    "driveId" TEXT NOT NULL,
    "driveName" TEXT,
    "rootItemId" TEXT NOT NULL,
    "rootFolderPath" TEXT NOT NULL,
    "webUrl" TEXT,
    "accessMode" TEXT NOT NULL DEFAULT 'company',
    "syncMode" TEXT NOT NULL DEFAULT 'live',
    "deltaLink" TEXT,
    "lastSyncedAt" TIMESTAMP(3),
    "configuredById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectSharePointConfig_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "ProjectSharePointItem" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "driveId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "parentItemId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "relativePath" TEXT NOT NULL,
    "isFolder" BOOLEAN NOT NULL DEFAULT false,
    "size" INTEGER,
    "mimeType" TEXT,
    "eTag" TEXT,
    "webUrl" TEXT,
    "lastModifiedAt" TIMESTAMP(3),
    "lastModifiedBy" TEXT,
    "clientVisible" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ProjectSharePointItem_pkey" PRIMARY KEY ("id")
);

CREATE TABLE IF NOT EXISTS "UserMicrosoftConnection" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "microsoftUserId" TEXT,
    "microsoftEmail" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "personalFolderPath" TEXT,
    "syncOutlookTasks" BOOLEAN NOT NULL DEFAULT false,
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "UserMicrosoftConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectSharePointConfig_projectId_key" ON "ProjectSharePointConfig"("projectId");
CREATE INDEX IF NOT EXISTS "ProjectSharePointConfig_companyId_idx" ON "ProjectSharePointConfig"("companyId");

CREATE UNIQUE INDEX IF NOT EXISTS "ProjectSharePointItem_projectId_itemId_key" ON "ProjectSharePointItem"("projectId", "itemId");
CREATE INDEX IF NOT EXISTS "ProjectSharePointItem_companyId_projectId_idx" ON "ProjectSharePointItem"("companyId", "projectId");
CREATE INDEX IF NOT EXISTS "ProjectSharePointItem_projectId_parentItemId_idx" ON "ProjectSharePointItem"("projectId", "parentItemId");

CREATE UNIQUE INDEX IF NOT EXISTS "UserMicrosoftConnection_userId_key" ON "UserMicrosoftConnection"("userId");
CREATE INDEX IF NOT EXISTS "UserMicrosoftConnection_companyId_idx" ON "UserMicrosoftConnection"("companyId");
CREATE INDEX IF NOT EXISTS "UserMicrosoftConnection_microsoftEmail_idx" ON "UserMicrosoftConnection"("microsoftEmail");

DO $$ BEGIN
    ALTER TABLE "ProjectSharePointConfig" ADD CONSTRAINT "ProjectSharePointConfig_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "ProjectSharePointConfig" ADD CONSTRAINT "ProjectSharePointConfig_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "ProjectSharePointItem" ADD CONSTRAINT "ProjectSharePointItem_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "ProjectSharePointItem" ADD CONSTRAINT "ProjectSharePointItem_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "UserMicrosoftConnection" ADD CONSTRAINT "UserMicrosoftConnection_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "UserMicrosoftConnection" ADD CONSTRAINT "UserMicrosoftConnection_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
