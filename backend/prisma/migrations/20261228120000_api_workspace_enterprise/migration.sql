-- Additive Enterprise Migration for API Workspace
-- Adds pre-creation permissions, project-level settings, team-based grants,
-- optimistic locking versions, personal environment scoping, missing indexes,
-- and XOR CHECK constraints.

-- 1. Extend existing API Workspace tables
ALTER TABLE "ApiCollection"
  ADD COLUMN IF NOT EXISTS "collectionAuth" JSONB,
  ADD COLUMN IF NOT EXISTS "variables" JSONB,
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "ApiFolder"
  ADD COLUMN IF NOT EXISTS "folderAuth" JSONB,
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  ADD COLUMN IF NOT EXISTS "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "ApiRequest"
  ADD COLUMN IF NOT EXISTS "examples" JSONB,
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

ALTER TABLE "ApiEnvironment"
  ADD COLUMN IF NOT EXISTS "description" TEXT,
  ADD COLUMN IF NOT EXISTS "scope" TEXT NOT NULL DEFAULT 'project',
  ADD COLUMN IF NOT EXISTS "ownerUserId" TEXT,
  ADD COLUMN IF NOT EXISTS "ownerClientMemberId" TEXT,
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

-- Replace global projectId+name unique with scoped partial unique indexes
-- so multiple devs can have their own "Local Dev" personal environment.
DROP INDEX IF EXISTS "ApiEnvironment_projectId_name_key";
CREATE INDEX IF NOT EXISTS "ApiEnvironment_projectId_name_idx" ON "ApiEnvironment"("projectId", "name");
CREATE INDEX IF NOT EXISTS "ApiEnvironment_projectId_scope_ownerUserId_idx" ON "ApiEnvironment"("projectId", "scope", "ownerUserId");
CREATE INDEX IF NOT EXISTS "ApiEnvironment_projectId_scope_ownerClientMemberId_idx" ON "ApiEnvironment"("projectId", "scope", "ownerClientMemberId");
CREATE UNIQUE INDEX IF NOT EXISTS "ApiEnvironment_project_scope_name_key"
  ON "ApiEnvironment"("projectId", "name") WHERE "scope" = 'project';
CREATE UNIQUE INDEX IF NOT EXISTS "ApiEnvironment_personal_user_name_key"
  ON "ApiEnvironment"("projectId", "ownerUserId", "name") WHERE "scope" = 'personal' AND "ownerUserId" IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS "ApiEnvironment_personal_client_name_key"
  ON "ApiEnvironment"("projectId", "ownerClientMemberId", "name") WHERE "scope" = 'personal' AND "ownerClientMemberId" IS NOT NULL;

ALTER TABLE "ApiDoc"
  ADD COLUMN IF NOT EXISTS "version" INTEGER NOT NULL DEFAULT 1;

-- 2. Add teamId + grantedByType to existing item ACL tables
ALTER TABLE "ApiCollectionAccess"
  ADD COLUMN IF NOT EXISTS "teamId" TEXT,
  ADD COLUMN IF NOT EXISTS "grantedByType" TEXT;

ALTER TABLE "ApiFolderAccess"
  ADD COLUMN IF NOT EXISTS "teamId" TEXT,
  ADD COLUMN IF NOT EXISTS "grantedByType" TEXT;

ALTER TABLE "ApiDocAccess"
  ADD COLUMN IF NOT EXISTS "teamId" TEXT,
  ADD COLUMN IF NOT EXISTS "grantedByType" TEXT;

DO $$ BEGIN
  ALTER TABLE "ApiCollectionAccess"
    ADD CONSTRAINT "ApiCollectionAccess_teamId_fkey"
    FOREIGN KEY ("teamId") REFERENCES "EmployeeTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ApiFolderAccess"
    ADD CONSTRAINT "ApiFolderAccess_teamId_fkey"
    FOREIGN KEY ("teamId") REFERENCES "EmployeeTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ApiDocAccess"
    ADD CONSTRAINT "ApiDocAccess_teamId_fkey"
    FOREIGN KEY ("teamId") REFERENCES "EmployeeTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "ApiCollectionAccess_collectionId_teamId_key" ON "ApiCollectionAccess"("collectionId", "teamId");
CREATE INDEX IF NOT EXISTS "ApiCollectionAccess_teamId_idx" ON "ApiCollectionAccess"("teamId");

CREATE UNIQUE INDEX IF NOT EXISTS "ApiFolderAccess_folderId_teamId_key" ON "ApiFolderAccess"("folderId", "teamId");
CREATE INDEX IF NOT EXISTS "ApiFolderAccess_teamId_idx" ON "ApiFolderAccess"("teamId");

CREATE UNIQUE INDEX IF NOT EXISTS "ApiDocAccess_docId_teamId_key" ON "ApiDocAccess"("docId", "teamId");
CREATE INDEX IF NOT EXISTS "ApiDocAccess_teamId_idx" ON "ApiDocAccess"("teamId");

-- Enforce exactly one grantee target (userId XOR clientTeamMemberId XOR teamId)
DO $$ BEGIN
  ALTER TABLE "ApiCollectionAccess"
    ADD CONSTRAINT "ApiCollectionAccess_single_target_chk"
    CHECK ((("userId" IS NOT NULL)::int + ("clientTeamMemberId" IS NOT NULL)::int + ("teamId" IS NOT NULL)::int) = 1) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ApiFolderAccess"
    ADD CONSTRAINT "ApiFolderAccess_single_target_chk"
    CHECK ((("userId" IS NOT NULL)::int + ("clientTeamMemberId" IS NOT NULL)::int + ("teamId" IS NOT NULL)::int) = 1) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

DO $$ BEGIN
  ALTER TABLE "ApiDocAccess"
    ADD CONSTRAINT "ApiDocAccess_single_target_chk"
    CHECK ((("userId" IS NOT NULL)::int + ("clientTeamMemberId" IS NOT NULL)::int + ("teamId" IS NOT NULL)::int) = 1) NOT VALID;
EXCEPTION WHEN duplicate_object THEN NULL; END $$;

-- 3. Create ApiWorkspaceSettings (1:1 project defaults & execution policy)
CREATE TABLE IF NOT EXISTS "ApiWorkspaceSettings" (
  "projectId" TEXT NOT NULL,
  "staffDefaultCollectionLevel" TEXT NOT NULL DEFAULT 'execute',
  "staffDefaultDocLevel" TEXT NOT NULL DEFAULT 'view',
  "staffCanCreateCollections" BOOLEAN NOT NULL DEFAULT false,
  "staffCanCreateEnvironments" BOOLEAN NOT NULL DEFAULT false,
  "staffCanCreateDocs" BOOLEAN NOT NULL DEFAULT false,
  "staffCanViewEnvironments" BOOLEAN NOT NULL DEFAULT true,
  "clientMemberDefaultCollectionLevel" TEXT NOT NULL DEFAULT 'none',
  "clientMemberDefaultDocLevel" TEXT NOT NULL DEFAULT 'none',
  "allowLocalExecution" BOOLEAN NOT NULL DEFAULT false,
  "historyRetentionDays" INTEGER NOT NULL DEFAULT 30,
  "executionRateLimitPerMin" INTEGER NOT NULL DEFAULT 60,
  "updatedById" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApiWorkspaceSettings_pkey" PRIMARY KEY ("projectId"),
  CONSTRAINT "ApiWorkspaceSettings_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- 4. Create ApiWorkspacePermission (pre-creation & capability ACLs)
CREATE TABLE IF NOT EXISTS "ApiWorkspacePermission" (
  "id" TEXT NOT NULL,
  "projectId" TEXT NOT NULL,
  "userId" TEXT,
  "clientTeamMemberId" TEXT,
  "teamId" TEXT,
  "canViewCollections" BOOLEAN NOT NULL DEFAULT false,
  "canCreateCollections" BOOLEAN NOT NULL DEFAULT false,
  "canManageCollections" BOOLEAN NOT NULL DEFAULT false,
  "canViewEnvironments" BOOLEAN NOT NULL DEFAULT false,
  "canCreateEnvironments" BOOLEAN NOT NULL DEFAULT false,
  "canManageEnvironments" BOOLEAN NOT NULL DEFAULT false,
  "canManageVariables" BOOLEAN NOT NULL DEFAULT false,
  "canCreateDocs" BOOLEAN NOT NULL DEFAULT false,
  "canManageDocs" BOOLEAN NOT NULL DEFAULT false,
  "canExecute" BOOLEAN NOT NULL DEFAULT false,
  "canViewAllHistory" BOOLEAN NOT NULL DEFAULT false,
  "canManageAccess" BOOLEAN NOT NULL DEFAULT false,
  "grantedById" TEXT,
  "grantedByType" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ApiWorkspacePermission_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ApiWorkspacePermission_projectId_fkey"
    FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApiWorkspacePermission_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApiWorkspacePermission_clientTeamMemberId_fkey"
    FOREIGN KEY ("clientTeamMemberId") REFERENCES "ClientTeamMember"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApiWorkspacePermission_teamId_fkey"
    FOREIGN KEY ("teamId") REFERENCES "EmployeeTeam"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "ApiWorkspacePermission_single_target_chk"
    CHECK ((("userId" IS NOT NULL)::int + ("clientTeamMemberId" IS NOT NULL)::int + ("teamId" IS NOT NULL)::int) = 1)
);

CREATE UNIQUE INDEX IF NOT EXISTS "ApiWorkspacePermission_projectId_userId_key" ON "ApiWorkspacePermission"("projectId", "userId");
CREATE UNIQUE INDEX IF NOT EXISTS "ApiWorkspacePermission_projectId_clientTeamMemberId_key" ON "ApiWorkspacePermission"("projectId", "clientTeamMemberId");
CREATE UNIQUE INDEX IF NOT EXISTS "ApiWorkspacePermission_projectId_teamId_key" ON "ApiWorkspacePermission"("projectId", "teamId");
CREATE INDEX IF NOT EXISTS "ApiWorkspacePermission_projectId_idx" ON "ApiWorkspacePermission"("projectId");
CREATE INDEX IF NOT EXISTS "ApiWorkspacePermission_userId_idx" ON "ApiWorkspacePermission"("userId");
CREATE INDEX IF NOT EXISTS "ApiWorkspacePermission_clientTeamMemberId_idx" ON "ApiWorkspacePermission"("clientTeamMemberId");
CREATE INDEX IF NOT EXISTS "ApiWorkspacePermission_teamId_idx" ON "ApiWorkspacePermission"("teamId");

-- 5. Ordering & history retention indexes for 100+ member enterprise scale
CREATE INDEX IF NOT EXISTS "ApiCollection_projectId_order_idx" ON "ApiCollection"("projectId", "order");
CREATE INDEX IF NOT EXISTS "ApiFolder_collectionId_parentId_order_idx" ON "ApiFolder"("collectionId", "parentId", "order");
CREATE INDEX IF NOT EXISTS "ApiRequest_collectionId_folderId_order_idx" ON "ApiRequest"("collectionId", "folderId", "order");
CREATE INDEX IF NOT EXISTS "ApiDoc_projectId_parentId_order_idx" ON "ApiDoc"("projectId", "parentId", "order");
CREATE INDEX IF NOT EXISTS "ApiRequestHistory_projectId_actorUserId_createdAt_idx" ON "ApiRequestHistory"("projectId", "actorUserId", "createdAt");
CREATE INDEX IF NOT EXISTS "ApiRequestHistory_projectId_actorClientMemberId_createdAt_idx" ON "ApiRequestHistory"("projectId", "actorClientMemberId", "createdAt");
CREATE INDEX IF NOT EXISTS "ApiRequestHistory_createdAt_idx" ON "ApiRequestHistory"("createdAt");
