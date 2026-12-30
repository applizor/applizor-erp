-- External Client Portal Microsoft 365 & Teams Delegated Connections

CREATE TABLE IF NOT EXISTS "PortalMicrosoftConnection" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "clientId" TEXT,
    "clientTeamMemberId" TEXT,
    "microsoftUserId" TEXT,
    "microsoftEmail" TEXT NOT NULL,
    "accessToken" TEXT NOT NULL,
    "refreshToken" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3),
    "scopes" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "connectedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "PortalMicrosoftConnection_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "PortalMicrosoftConnection_clientId_key" ON "PortalMicrosoftConnection"("clientId");
CREATE UNIQUE INDEX IF NOT EXISTS "PortalMicrosoftConnection_clientTeamMemberId_key" ON "PortalMicrosoftConnection"("clientTeamMemberId");
CREATE INDEX IF NOT EXISTS "PortalMicrosoftConnection_companyId_idx" ON "PortalMicrosoftConnection"("companyId");
CREATE INDEX IF NOT EXISTS "PortalMicrosoftConnection_microsoftEmail_idx" ON "PortalMicrosoftConnection"("microsoftEmail");

DO $$ BEGIN
    ALTER TABLE "PortalMicrosoftConnection" ADD CONSTRAINT "PortalMicrosoftConnection_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "PortalMicrosoftConnection" ADD CONSTRAINT "PortalMicrosoftConnection_clientId_fkey" FOREIGN KEY ("clientId") REFERENCES "Client"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
    ALTER TABLE "PortalMicrosoftConnection" ADD CONSTRAINT "PortalMicrosoftConnection_clientTeamMemberId_fkey" FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- Fix INT4 overflow when SharePoint folder/file sizes exceed 2.14 GB
ALTER TABLE "ProjectSharePointItem" ALTER COLUMN "size" TYPE BIGINT;
