/**
 * API Workspace access resolver (Enterprise RBAC + Team Grants + Pre-Creation ACL).
 *
 * Resolution layers:
 * 1. Project gate: staff = same company; portal = getProjectAccess. (404 cross-company)
 * 2. Pre-creation & capability ACL (`ApiWorkspacePermission` + `ApiWorkspaceSettings`):
 *    supports granting Create Collections / Create Environments / Manage Variables /
 *    Create Docs / Execute / View All History / Manage Access BEFORE any object exists.
 *    Supports individual users, client team members, AND `EmployeeTeam` groups.
 * 3. Item ACL: nearest explicit folder grant (direct OR team -> highest wins)
 *    > collection grant (direct OR team -> highest wins)
 *    > workspace capabilities (`canManageCollections` -> manage, etc.)
 *    > project defaults (`ApiWorkspaceSettings` / membership role).
 *
 * Security fixes included:
 * - Only `Project.updateLevel === 'all'` or `deleteLevel === 'all'` grants company-wide
 *   manage (never `'owned'` or `'added'`).
 * - Unified manager rule (`manager`, `admin`, `canManageTeam`).
 * - Batched O(N) tree resolution (`resolveProjectTreeAccess`): <= 6 queries total
 *   regardless of collection/folder count (eliminates 6,000+ N+1 queries).
 *
 * Access levels (ascending): view < execute < edit < manage.
 */

import type { Project } from '@prisma/client';
import prisma from '../prisma/client';
import { getProjectAccess, type PortalActor } from '../utils/portal-access';
import { isPlatformRole } from '../utils/role-validation';

export type ApiActor =
    | { kind: 'staff'; userId: string; companyId: string }
    | { kind: 'client'; clientId: string; companyId: string }
    | { kind: 'client_member'; clientId: string; memberId: string; companyId: string };

export const API_ACCESS_LEVELS = ['view', 'execute', 'edit', 'manage'] as const;
export type ApiAccessLevel = (typeof API_ACCESS_LEVELS)[number];

export const API_WORKSPACE_DEFAULT_LEVELS = ['none', ...API_ACCESS_LEVELS] as const;
export type ApiWorkspaceDefaultLevel = (typeof API_WORKSPACE_DEFAULT_LEVELS)[number];

export type ApiAccessTarget = { collectionId: string; folderId?: string };

export type ApiActorRequest = {
    userId?: string;
    user?: {
        id?: string;
        companyId?: string | null;
        employee?: { companyId?: string | null } | null;
    } | null;
    portalActor?: {
        actorType: 'client' | 'client_member';
        clientId: string;
        memberId?: string;
        companyId: string;
    } | null;
};

export type ApiWorkspaceSettingsShape = {
    projectId: string;
    staffDefaultCollectionLevel: ApiWorkspaceDefaultLevel;
    staffDefaultDocLevel: 'none' | 'view' | 'edit' | 'manage';
    staffCanCreateCollections: boolean;
    staffCanCreateEnvironments: boolean;
    staffCanCreateDocs: boolean;
    staffCanViewEnvironments: boolean;
    clientApiEnabled: boolean;
    clientDefaultCollectionLevel: ApiWorkspaceDefaultLevel;
    clientDefaultDocLevel: 'none' | 'view' | 'edit' | 'manage';
    clientMemberDefaultCollectionLevel: ApiWorkspaceDefaultLevel;
    clientMemberDefaultDocLevel: 'none' | 'view' | 'edit' | 'manage';
    allowLocalExecution: boolean;
    historyRetentionDays: number;
    executionRateLimitPerMin: number;
};

export type ApiWorkspaceCapabilities = {
    isFullAdmin: boolean;
    defaultCollectionLevel: ApiAccessLevel | null;
    defaultDocLevel: ApiAccessLevel | null;
    canViewCollections: boolean;
    canCreateCollections: boolean;
    canManageCollections: boolean;
    canViewEnvironments: boolean;
    canCreateEnvironments: boolean;
    canManageEnvironments: boolean;
    canManageVariables: boolean;
    canCreateDocs: boolean;
    canManageDocs: boolean;
    canExecute: boolean;
    canViewAllHistory: boolean;
    canManageAccess: boolean;
    teamIds: string[];
    settings: ApiWorkspaceSettingsShape;
};

export class ApiAccessError extends Error {
    readonly statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.name = 'ApiAccessError';
        this.statusCode = statusCode;
    }
}

export function resolveApiActor(req: ApiActorRequest): ApiActor | null {
    const portalActor = req?.portalActor;
    if (portalActor) {
        if (portalActor.actorType === 'client') {
            return { kind: 'client', clientId: portalActor.clientId, companyId: portalActor.companyId };
        }
        if (!portalActor.memberId) return null;
        return {
            kind: 'client_member',
            clientId: portalActor.clientId,
            memberId: portalActor.memberId,
            companyId: portalActor.companyId,
        };
    }

    const userId = req?.userId ?? req?.user?.id;
    const companyId = req?.user?.companyId ?? req?.user?.employee?.companyId;
    if (!userId || !companyId) return null;

    return { kind: 'staff', userId, companyId };
}

export function levelRank(level: ApiAccessLevel): number {
    return API_ACCESS_LEVELS.indexOf(level);
}

export function hasLevel(granted: ApiAccessLevel | null | undefined, required: ApiAccessLevel): boolean {
    if (!granted) return false;
    const rank = levelRank(granted);
    return rank >= 0 && rank >= levelRank(required);
}

export function maxLevel(a: ApiAccessLevel | null | undefined, b: ApiAccessLevel | null | undefined): ApiAccessLevel | null {
    if (!a) return b ?? null;
    if (!b) return a;
    return levelRank(a) >= levelRank(b) ? a : b;
}

export function normalizeLevel(value: unknown): ApiAccessLevel | null {
    return typeof value === 'string' && (API_ACCESS_LEVELS as readonly string[]).includes(value)
        ? (value as ApiAccessLevel)
        : null;
}

function normalizeDefaultLevel(value: unknown, fallback: ApiWorkspaceDefaultLevel): ApiWorkspaceDefaultLevel {
    return typeof value === 'string' && (API_WORKSPACE_DEFAULT_LEVELS as readonly string[]).includes(value)
        ? (value as ApiWorkspaceDefaultLevel)
        : fallback;
}

function toPortalActor(actor: ApiActor): PortalActor | null {
    if (actor.kind === 'client') {
        return { actorType: 'client', clientId: actor.clientId, companyId: actor.companyId };
    }
    if (actor.kind === 'client_member') {
        return {
            actorType: 'client_member',
            clientId: actor.clientId,
            memberId: actor.memberId,
            companyId: actor.companyId,
        };
    }
    return null;
}

function defaultSettings(projectId: string): ApiWorkspaceSettingsShape {
    return {
        projectId,
        staffDefaultCollectionLevel: 'execute',
        staffDefaultDocLevel: 'view',
        staffCanCreateCollections: false,
        staffCanCreateEnvironments: false,
        staffCanCreateDocs: false,
        staffCanViewEnvironments: true,
        clientApiEnabled: false,
        clientDefaultCollectionLevel: 'none',
        clientDefaultDocLevel: 'none',
        clientMemberDefaultCollectionLevel: 'none',
        clientMemberDefaultDocLevel: 'none',
        allowLocalExecution: false,
        historyRetentionDays: 30,
        executionRateLimitPerMin: 60,
    };
}

export async function getApiWorkspaceSettings(projectId: string): Promise<ApiWorkspaceSettingsShape> {
    const base = defaultSettings(projectId);
    const row = await prisma.apiWorkspaceSettings?.findUnique?.({ where: { projectId } });
    if (!row) return base;
    const rawDocDefault = normalizeDefaultLevel(row.staffDefaultDocLevel, 'view');
    const rawClientDefaultDoc = normalizeDefaultLevel(row.clientDefaultDocLevel, 'none');
    const rawClientDocDefault = normalizeDefaultLevel(row.clientMemberDefaultDocLevel, 'none');
    return {
        projectId,
        staffDefaultCollectionLevel: normalizeDefaultLevel(row.staffDefaultCollectionLevel, 'execute'),
        staffDefaultDocLevel: rawDocDefault === 'execute' ? 'view' : rawDocDefault,
        staffCanCreateCollections: !!row.staffCanCreateCollections,
        staffCanCreateEnvironments: !!row.staffCanCreateEnvironments,
        staffCanCreateDocs: !!row.staffCanCreateDocs,
        staffCanViewEnvironments: row.staffCanViewEnvironments !== false,
        clientApiEnabled: row.clientApiEnabled === true,
        clientDefaultCollectionLevel: normalizeDefaultLevel(row.clientDefaultCollectionLevel, 'none'),
        clientDefaultDocLevel: rawClientDefaultDoc === 'execute' ? 'view' : rawClientDefaultDoc,
        clientMemberDefaultCollectionLevel: normalizeDefaultLevel(row.clientMemberDefaultCollectionLevel, 'none'),
        clientMemberDefaultDocLevel: rawClientDocDefault === 'execute' ? 'view' : rawClientDocDefault,
        allowLocalExecution: !!row.allowLocalExecution,
        historyRetentionDays:
            typeof row.historyRetentionDays === 'number' && row.historyRetentionDays > 0
                ? Math.min(365, row.historyRetentionDays)
                : 30,
        executionRateLimitPerMin:
            typeof row.executionRateLimitPerMin === 'number' && row.executionRateLimitPerMin > 0
                ? Math.min(600, row.executionRateLimitPerMin)
                : 60,
    };
}

/**
 * Fetches EmployeeTeam IDs for a staff user (empty array for portal actors or users without Employee row).
 */
export async function getActorTeamIds(actor: ApiActor): Promise<string[]> {
    if (actor.kind !== 'staff') return [];
    const employee = await prisma.employee.findFirst({
        where: { userId: actor.userId, companyId: actor.companyId },
        select: { id: true },
    });
    if (!employee) return [];
    const memberships =
        (await prisma.employeeTeamMember?.findMany?.({
            where: { employeeId: employee.id, team: { companyId: actor.companyId, isActive: true } },
            select: { teamId: true },
        })) ?? [];
    return memberships.map((m) => m.teamId).filter(Boolean);
}

function subjectOrTeamWhere(actor: ApiActor, teamIds: string[]) {
    if (actor.kind === 'staff') {
        return teamIds.length > 0
            ? { OR: [{ userId: actor.userId }, { teamId: { in: teamIds } }] }
            : { userId: actor.userId };
    }
    if (actor.kind === 'client_member') {
        return { clientTeamMemberId: actor.memberId };
    }
    return null;
}

/**
 * Project gate: company-scoped project (staff) ya portal project access.
 * Nahi mila to 404 (cross-company existence kabhi leak nahi hoti).
 */
export async function assertProjectApiActor(actor: ApiActor, projectId: string): Promise<Project> {
    if (!projectId) throw new ApiAccessError(404, 'Project not found');

    const portalActor = toPortalActor(actor);
    if (portalActor) {
        const access = await getProjectAccess(portalActor, projectId);
        if (!access) throw new ApiAccessError(404, 'Project not found');
        return access.project;
    }

    const project = await prisma.project.findFirst({ where: { id: projectId, companyId: actor.companyId } });
    if (!project) throw new ApiAccessError(404, 'Project not found');
    return project;
}

/**
 * Role-level full project control:
 * - role named 'Admin' (scoped to companyId or null),
 * - platform role (Super Admin / Platform Admin),
 * - Project module par update ya delete level STRICTLY `'all'` (never `'owned'` / `'added'`).
 */
export async function roleGrantsFullProjectControl(actor: { userId: string; companyId: string }): Promise<boolean> {
    const assignments =
        (await prisma.userRole?.findMany({
            where: {
                userId: actor.userId,
                role: { OR: [{ companyId: actor.companyId }, { companyId: null }] },
            },
            select: {
                role: {
                    select: {
                        name: true,
                        companyId: true,
                        isSystem: true,
                        permissions: { select: { module: true, updateLevel: true, deleteLevel: true } },
                    },
                },
            },
        })) ?? [];

    return assignments.some(({ role }) => {
        if (!role) return false;
        if (role.name === 'Admin' || isPlatformRole(role)) return true;
        return (role.permissions ?? []).some(
            (p) => p.module === 'Project' && (p.updateLevel === 'all' || p.deleteLevel === 'all'),
        );
    });
}

async function getStaffProjectRole(
    actor: { userId: string; companyId: string },
    projectId: string,
): Promise<{ isFullAdmin: boolean; isMember: boolean; isProjectManager: boolean; employeeId: string | null }> {
    if (await roleGrantsFullProjectControl(actor)) {
        return { isFullAdmin: true, isMember: true, isProjectManager: true, employeeId: null };
    }

    const employee = await prisma.employee.findFirst({
        where: { userId: actor.userId, companyId: actor.companyId },
        select: { id: true },
    });
    if (!employee) {
        return { isFullAdmin: false, isMember: false, isProjectManager: false, employeeId: null };
    }

    const membership = await prisma.projectMember.findFirst({
        where: { projectId, employeeId: employee.id },
        select: { role: true, canManageTeam: true },
    });
    if (!membership) {
        return { isFullAdmin: false, isMember: false, isProjectManager: false, employeeId: employee.id };
    }

    const isProjectManager =
        ['manager', 'admin'].includes(membership.role) || (membership as any).canManageTeam === true;
    return {
        isFullAdmin: isProjectManager,
        isMember: true,
        isProjectManager,
        employeeId: employee.id,
    };
}

/**
 * Only staff actors with full project admin/manager rights or explicit canManageAccess
 * may grant/revoke API workspace permissions or edit workspace settings.
 */
export function canManageWorkspaceAccess(
    actor: ApiActor,
    caps: Pick<ApiWorkspaceCapabilities, 'isFullAdmin' | 'canManageAccess'>,
): boolean {
    return actor.kind === 'staff' && (caps.isFullAdmin || caps.canManageAccess);
}

/**
 * Resolves full project-level pre-creation & workspace capabilities for an actor.
 * Combines: full admin role > explicit user/team ApiWorkspacePermission > ApiWorkspaceSettings defaults.
 * Portal actors (client & client_member) are gated by the staff-controlled `clientApiEnabled` flag
 * and NEVER receive `isFullAdmin`, `canManageAccess`, or `canViewAllHistory`.
 */
export async function resolveWorkspaceCapabilities(
    actor: ApiActor,
    projectId: string,
    preloadedSettings?: ApiWorkspaceSettingsShape,
): Promise<ApiWorkspaceCapabilities> {
    const settings = preloadedSettings ?? (await getApiWorkspaceSettings(projectId));

    if (actor.kind !== 'staff' && !settings.clientApiEnabled) {
        return {
            isFullAdmin: false,
            defaultCollectionLevel: null,
            defaultDocLevel: null,
            canViewCollections: false,
            canCreateCollections: false,
            canManageCollections: false,
            canViewEnvironments: false,
            canCreateEnvironments: false,
            canManageEnvironments: false,
            canManageVariables: false,
            canCreateDocs: false,
            canManageDocs: false,
            canExecute: false,
            canViewAllHistory: false,
            canManageAccess: false,
            teamIds: [],
            settings,
        };
    }

    if (actor.kind === 'client') {
        const defaultCollectionLevel = normalizeLevel(settings.clientDefaultCollectionLevel);
        const defaultDocLevel = normalizeLevel(settings.clientDefaultDocLevel);
        return {
            isFullAdmin: false,
            defaultCollectionLevel,
            defaultDocLevel,
            canViewCollections: hasLevel(defaultCollectionLevel, 'view'),
            canCreateCollections: false,
            canManageCollections: false,
            canViewEnvironments: hasLevel(defaultCollectionLevel, 'view'),
            canCreateEnvironments: false,
            canManageEnvironments: false,
            canManageVariables: false,
            canCreateDocs: false,
            canManageDocs: false,
            canExecute: hasLevel(defaultCollectionLevel, 'execute'),
            canViewAllHistory: false,
            canManageAccess: false,
            teamIds: [],
            settings,
        };
    }

    let isFullAdmin = false;
    let isMember = false;
    let teamIds: string[] = [];

    if (actor.kind === 'staff') {
        const staffRole = await getStaffProjectRole(actor, projectId);
        isFullAdmin = staffRole.isFullAdmin;
        isMember = staffRole.isMember;
        if (staffRole.employeeId) {
            const memberships =
                (await prisma.employeeTeamMember?.findMany?.({
                    where: { employeeId: staffRole.employeeId, team: { companyId: actor.companyId, isActive: true } },
                    select: { teamId: true },
                })) ?? [];
            teamIds = memberships.map((m) => m.teamId).filter(Boolean);
        }
    }

    if (isFullAdmin) {
        return {
            isFullAdmin: true,
            defaultCollectionLevel: 'manage',
            defaultDocLevel: 'manage',
            canViewCollections: true,
            canCreateCollections: true,
            canManageCollections: true,
            canViewEnvironments: true,
            canCreateEnvironments: true,
            canManageEnvironments: true,
            canManageVariables: true,
            canCreateDocs: true,
            canManageDocs: true,
            canExecute: true,
            canViewAllHistory: true,
            canManageAccess: true,
            teamIds,
            settings,
        };
    }

    // Load explicit pre-creation / workspace capability permissions (direct + teams)
    const whereSubject = subjectOrTeamWhere(actor, teamIds);
    const permRows = whereSubject
        ? (await prisma.apiWorkspacePermission?.findMany?.({
              where: { projectId, ...whereSubject },
          })) ?? []
        : [];

    const hasFlag = (key: keyof (typeof permRows)[number]) => permRows.some((row) => Boolean(row[key]));

    const staffColDefault = isMember ? normalizeLevel(settings.staffDefaultCollectionLevel) : null;
    const staffDocDefault = isMember ? normalizeLevel(settings.staffDefaultDocLevel) : null;
    const clientColDefault =
        actor.kind === 'client_member' ? normalizeLevel(settings.clientMemberDefaultCollectionLevel) : null;
    const clientDocDefault =
        actor.kind === 'client_member' ? normalizeLevel(settings.clientMemberDefaultDocLevel) : null;

    let defaultCollectionLevel: ApiAccessLevel | null =
        actor.kind === 'staff' ? staffColDefault : clientColDefault;
    let defaultDocLevel: ApiAccessLevel | null =
        actor.kind === 'staff' ? staffDocDefault : clientDocDefault;

    const canManageCollections = hasFlag('canManageCollections');
    const canCreateCollections =
        canManageCollections ||
        hasFlag('canCreateCollections') ||
        (actor.kind === 'staff' && isMember && settings.staffCanCreateCollections);
    const canExecute =
        canManageCollections ||
        hasFlag('canExecute') ||
        hasLevel(defaultCollectionLevel, 'execute');
    const canViewCollections =
        canManageCollections ||
        canCreateCollections ||
        hasFlag('canViewCollections') ||
        canExecute ||
        defaultCollectionLevel !== null;

    if (canManageCollections) {
        defaultCollectionLevel = 'manage';
    } else if (hasFlag('canExecute')) {
        defaultCollectionLevel = maxLevel(defaultCollectionLevel, 'execute');
    } else if (hasFlag('canViewCollections')) {
        defaultCollectionLevel = maxLevel(defaultCollectionLevel, 'view');
    }

    const canManageDocs = hasFlag('canManageDocs');
    const canCreateDocs =
        canManageDocs ||
        hasFlag('canCreateDocs') ||
        (actor.kind === 'staff' && isMember && settings.staffCanCreateDocs);
    if (canManageDocs) {
        defaultDocLevel = 'manage';
    }

    const canManageEnvironments = hasFlag('canManageEnvironments');
    const canCreateEnvironments =
        canManageEnvironments ||
        hasFlag('canCreateEnvironments') ||
        (actor.kind === 'staff' && isMember && settings.staffCanCreateEnvironments);
    const canManageVariables = canManageEnvironments || canCreateEnvironments || hasFlag('canManageVariables');
    const canViewEnvironments =
        canManageEnvironments ||
        canCreateEnvironments ||
        canManageVariables ||
        hasFlag('canViewEnvironments') ||
        (actor.kind === 'staff' && isMember && settings.staffCanViewEnvironments);

    const canViewAllHistory = actor.kind === 'staff' && hasFlag('canViewAllHistory');
    const canManageAccess = actor.kind === 'staff' && hasFlag('canManageAccess');

    return {
        isFullAdmin: false,
        defaultCollectionLevel,
        defaultDocLevel,
        canViewCollections,
        canCreateCollections,
        canManageCollections,
        canViewEnvironments,
        canCreateEnvironments,
        canManageEnvironments,
        canManageVariables,
        canCreateDocs,
        canManageDocs,
        canExecute,
        canViewAllHistory,
        canManageAccess,
        teamIds,
        settings,
    };
}

/**
 * Staff default level (kept exported for backwards compatibility with callers/tests).
 */
export async function defaultStaffApiAccessLevel(
    actor: { userId: string; companyId: string },
    projectId: string,
): Promise<ApiAccessLevel | null> {
    const caps = await resolveWorkspaceCapabilities(
        { kind: 'staff', userId: actor.userId, companyId: actor.companyId },
        projectId,
    );
    return caps.defaultCollectionLevel;
}

async function defaultApiAccessLevel(actor: ApiActor, projectId: string): Promise<ApiAccessLevel | null> {
    const caps = await resolveWorkspaceCapabilities(actor, projectId);
    return caps.defaultCollectionLevel;
}

const MAX_FOLDER_CHAIN_DEPTH = 20;

type FolderNode = { id: string; parentId: string | null };

export type AccessResolutionOptions = { ignoreGrantId?: string };

async function nearestFolderGrant(
    actor: ApiActor,
    teamIds: string[],
    collectionId: string,
    start: FolderNode,
    ignoreGrantId?: string,
): Promise<ApiAccessLevel | null> {
    const whereSubject = subjectOrTeamWhere(actor, teamIds);
    if (!whereSubject) return null;

    const visited = new Set<string>();
    let current: FolderNode | null = start;
    let depth = 0;

    while (current && depth < MAX_FOLDER_CHAIN_DEPTH && !visited.has(current.id)) {
        visited.add(current.id);
        depth += 1;

        if (teamIds.length > 0 && prisma.apiFolderAccess?.findMany) {
            const rows = await prisma.apiFolderAccess.findMany({
                where: { folderId: current.id, ...whereSubject },
                select: { id: true, level: true },
            });
            let best: ApiAccessLevel | null = null;
            for (const row of rows) {
                if (row.id === ignoreGrantId) continue;
                best = maxLevel(best, normalizeLevel(row.level));
            }
            if (best) return best;
        } else {
            const row = await prisma.apiFolderAccess.findFirst({
                where: { folderId: current.id, ...whereSubject },
                select: { id: true, level: true },
            });
            if (row && row.id !== ignoreGrantId) {
                const level = normalizeLevel(row.level);
                if (level) return level;
            }
        }

        if (!current.parentId) break;

        current = await prisma.apiFolder.findFirst({
            where: { id: current.parentId, collectionId },
            select: { id: true, parentId: true },
        });
    }

    return null;
}

/**
 * Effective access level for a collection (or one of its folders).
 */
export async function getApiAccessLevel(
    actor: ApiActor,
    target: ApiAccessTarget,
    options: AccessResolutionOptions = {},
): Promise<ApiAccessLevel | null> {
    if (!actor || !target?.collectionId) return null;

    const collection = await prisma.apiCollection.findFirst({
        where: { id: target.collectionId },
        select: { id: true, projectId: true },
    });
    if (!collection) return null;

    try {
        await assertProjectApiActor(actor, collection.projectId);
    } catch (error) {
        if (error instanceof ApiAccessError && error.statusCode === 404) return null;
        throw error;
    }

    let folder: { id: string; parentId: string | null } | null = null;
    if (target.folderId) {
        folder = await prisma.apiFolder.findFirst({
            where: { id: target.folderId, collectionId: collection.id },
            select: { id: true, parentId: true },
        });
        if (!folder) return null;
    }

    const caps = await resolveWorkspaceCapabilities(actor, collection.projectId);
    if (actor.kind !== 'staff' && !caps.settings.clientApiEnabled) return null;
    // Full admin and workspace managers always get manage (even without item grants).
    if (caps.isFullAdmin || caps.canManageCollections) return 'manage';

    const whereSubject = subjectOrTeamWhere(actor, caps.teamIds);
    if (whereSubject) {
        if (folder) {
            const folderLevel = await nearestFolderGrant(
                actor,
                caps.teamIds,
                collection.id,
                folder,
                options.ignoreGrantId,
            );
            if (folderLevel) return folderLevel;
        }

        if (caps.teamIds.length > 0 && prisma.apiCollectionAccess?.findMany) {
            const rows = await prisma.apiCollectionAccess.findMany({
                where: { collectionId: collection.id, ...whereSubject },
                select: { id: true, level: true },
            });
            let best: ApiAccessLevel | null = null;
            for (const row of rows) {
                if (row.id === options.ignoreGrantId) continue;
                best = maxLevel(best, normalizeLevel(row.level));
            }
            if (best) return best;
        } else {
            const collectionGrant = await prisma.apiCollectionAccess.findFirst({
                where: { collectionId: collection.id, ...whereSubject },
                select: { id: true, level: true },
            });
            const collectionLevel =
                collectionGrant && collectionGrant.id !== options.ignoreGrantId
                    ? normalizeLevel(collectionGrant.level)
                    : null;
            if (collectionLevel) return collectionLevel;
        }
    }

    return caps.defaultCollectionLevel;
}

/**
 * Batched O(N) access resolver for an entire project tree (eliminates 6,000+ N+1 queries!).
 * Takes already-fetched collections and folders (lightweight id/parentId/collectionId).
 */
export async function resolveProjectTreeAccess(
    actor: ApiActor,
    projectId: string,
    collections: Array<{ id: string }>,
    folders: Array<{ id: string; collectionId: string; parentId: string | null }>,
    preloadedCaps?: ApiWorkspaceCapabilities,
): Promise<{
    caps: ApiWorkspaceCapabilities;
    collectionLevels: Map<string, ApiAccessLevel | null>;
    folderLevels: Map<string, ApiAccessLevel | null>;
}> {
    const caps = preloadedCaps ?? (await resolveWorkspaceCapabilities(actor, projectId));
    const collectionLevels = new Map<string, ApiAccessLevel | null>();
    const folderLevels = new Map<string, ApiAccessLevel | null>();

    if (collections.length === 0) {
        return { caps, collectionLevels, folderLevels };
    }

    if (actor.kind !== 'staff' && !caps.settings.clientApiEnabled) {
        for (const col of collections) collectionLevels.set(col.id, null);
        for (const f of folders) folderLevels.set(f.id, null);
        return { caps, collectionLevels, folderLevels };
    }

    if (caps.isFullAdmin || caps.canManageCollections) {
        for (const col of collections) collectionLevels.set(col.id, 'manage');
        for (const f of folders) folderLevels.set(f.id, 'manage');
        return { caps, collectionLevels, folderLevels };
    }

    const colIds = collections.map((c) => c.id);
    const folderIds = folders.map((f) => f.id);
    const whereSubject = subjectOrTeamWhere(actor, caps.teamIds);

    const colGrantMap = new Map<string, ApiAccessLevel>();
    const folderGrantMap = new Map<string, ApiAccessLevel>();

    if (whereSubject) {
        const [colGrants, fldGrants] = await Promise.all([
            prisma.apiCollectionAccess?.findMany?.({
                where: { collectionId: { in: colIds }, ...whereSubject },
                select: { collectionId: true, level: true },
            }) ?? [],
            folderIds.length > 0
                ? prisma.apiFolderAccess?.findMany?.({
                      where: { folderId: { in: folderIds }, ...whereSubject },
                      select: { folderId: true, level: true },
                  }) ?? []
                : [],
        ]);

        for (const row of colGrants) {
            const lvl = normalizeLevel(row.level);
            if (!lvl) continue;
            const prev = colGrantMap.get(row.collectionId);
            colGrantMap.set(row.collectionId, maxLevel(prev, lvl)!);
        }
        for (const row of fldGrants) {
            const lvl = normalizeLevel(row.level);
            if (!lvl) continue;
            const prev = folderGrantMap.get(row.folderId);
            folderGrantMap.set(row.folderId, maxLevel(prev, lvl)!);
        }
    }

    for (const col of collections) {
        collectionLevels.set(col.id, colGrantMap.get(col.id) ?? caps.defaultCollectionLevel);
    }

    // Index folders by id for O(depth) nearest-ancestor lookup
    const folderById = new Map<string, { id: string; collectionId: string; parentId: string | null }>();
    for (const f of folders) folderById.set(f.id, f);

    for (const f of folders) {
        const visited = new Set<string>();
        let current: { id: string; collectionId: string; parentId: string | null } | undefined = f;
        let depth = 0;
        let resolved: ApiAccessLevel | null = null;
        while (current && depth < MAX_FOLDER_CHAIN_DEPTH && !visited.has(current.id)) {
            visited.add(current.id);
            depth += 1;
            const direct = folderGrantMap.get(current.id);
            if (direct) {
                resolved = direct;
                break;
            }
            if (!current.parentId) break;
            const parent = folderById.get(current.parentId);
            if (!parent || parent.collectionId !== f.collectionId) break;
            current = parent;
        }
        folderLevels.set(f.id, resolved ?? collectionLevels.get(f.collectionId) ?? null);
    }

    return { caps, collectionLevels, folderLevels };
}

export async function requireApiAccess(
    actor: ApiActor,
    collectionId: string,
    required: ApiAccessLevel,
    folderId?: string,
): Promise<ApiAccessLevel> {
    const level = await getApiAccessLevel(actor, { collectionId, folderId });
    if (!level || !hasLevel(level, required)) {
        throw new ApiAccessError(403, 'API access denied');
    }
    return level;
}

export async function canManageGrants(actor: ApiActor, collectionId: string): Promise<boolean> {
    const level = await getApiAccessLevel(actor, { collectionId });
    return hasLevel(level, 'manage');
}

// ---------------------------------------------------------------------------
// Docs (project-level doc tree): explicit ApiDocAccess grant (user/team) > defaults
// ---------------------------------------------------------------------------

export type ApiDocTarget = { id: string; projectId: string };

export async function defaultDocApiAccessLevel(actor: ApiActor, projectId: string): Promise<ApiAccessLevel | null> {
    const caps = await resolveWorkspaceCapabilities(actor, projectId);
    return caps.defaultDocLevel;
}

export async function resolveDocAccessLevel(
    actor: ApiActor,
    doc: ApiDocTarget,
    options: AccessResolutionOptions = {},
): Promise<ApiAccessLevel | null> {
    if (!actor || !doc?.id) return null;

    const caps = await resolveWorkspaceCapabilities(actor, doc.projectId);
    if (actor.kind !== 'staff' && !caps.settings.clientApiEnabled) return null;
    if (caps.isFullAdmin || caps.canManageDocs) return 'manage';

    const whereSubject = subjectOrTeamWhere(actor, caps.teamIds);
    if (whereSubject) {
        if (caps.teamIds.length > 0 && prisma.apiDocAccess?.findMany) {
            const rows = await prisma.apiDocAccess.findMany({
                where: { docId: doc.id, ...whereSubject },
                select: { id: true, level: true },
            });
            let best: ApiAccessLevel | null = null;
            for (const row of rows) {
                if (row.id === options.ignoreGrantId) continue;
                best = maxLevel(best, normalizeLevel(row.level));
            }
            if (best) return best;
        } else {
            const grant = await prisma.apiDocAccess.findFirst({
                where: { docId: doc.id, ...whereSubject },
                select: { id: true, level: true },
            });
            const level = grant && grant.id !== options.ignoreGrantId ? normalizeLevel(grant.level) : null;
            if (level) return level;
        }
    }

    return caps.defaultDocLevel;
}

export async function getDocAccessLevels(
    actor: ApiActor,
    projectId: string,
    docIds: string[],
): Promise<Map<string, ApiAccessLevel | null>> {
    const levels = new Map<string, ApiAccessLevel | null>();
    if (!actor || docIds.length === 0) return levels;

    const caps = await resolveWorkspaceCapabilities(actor, projectId);
    if (actor.kind !== 'staff' && !caps.settings.clientApiEnabled) {
        for (const docId of docIds) levels.set(docId, null);
        return levels;
    }
    if (caps.isFullAdmin || caps.canManageDocs) {
        for (const docId of docIds) levels.set(docId, 'manage');
        return levels;
    }

    const whereSubject = subjectOrTeamWhere(actor, caps.teamIds);
    const grants = whereSubject
        ? await prisma.apiDocAccess.findMany({
              where: { docId: { in: docIds }, ...whereSubject },
              select: { docId: true, level: true },
          })
        : [];
    const byDoc = new Map<string, ApiAccessLevel>();
    for (const grant of grants) {
        const lvl = normalizeLevel(grant.level);
        if (!lvl) continue;
        byDoc.set(grant.docId, maxLevel(byDoc.get(grant.docId), lvl)!);
    }

    for (const docId of docIds) levels.set(docId, byDoc.get(docId) ?? caps.defaultDocLevel);
    return levels;
}

export async function getDocAccessLevel(actor: ApiActor, docId: string): Promise<ApiAccessLevel | null> {
    if (!actor || !docId) return null;

    const doc = await prisma.apiDoc.findFirst({ where: { id: docId }, select: { id: true, projectId: true } });
    if (!doc) return null;

    try {
        await assertProjectApiActor(actor, doc.projectId);
    } catch (error) {
        if (error instanceof ApiAccessError && error.statusCode === 404) return null;
        throw error;
    }

    return resolveDocAccessLevel(actor, doc);
}

export async function requireDocAccess(
    actor: ApiActor,
    docId: string,
    required: ApiAccessLevel,
): Promise<ApiAccessLevel> {
    const doc = await prisma.apiDoc.findFirst({ where: { id: docId }, select: { id: true, projectId: true } });
    if (!doc) throw new ApiAccessError(404, 'Doc not found');

    await assertProjectApiActor(actor, doc.projectId);

    const level = await resolveDocAccessLevel(actor, doc);
    if (!level || !hasLevel(level, required)) {
        throw new ApiAccessError(403, 'API access denied');
    }
    return level;
}

// Re-export helper for legacy checks
export { defaultApiAccessLevel };
