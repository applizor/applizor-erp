/**
 * API Workspace access resolver (Phase A1).
 *
 * Ek hi jagah decide hota hai ki API workspace actor (staff user ya client
 * portal actor) ek collection/folder par kya kar sakta hai:
 *
 * 1. Project gate: collection apne project ke andar hai aur actor us project
 *    tak pahunch sakta hai (staff = same company; portal = getProjectAccess).
 * 2. ACL: sabse specific explicit grant jeetta hai.
 *    nearest folder grant (folder ka parent chain upar tak) > collection grant > defaults.
 * 3. Defaults: staff Admin/platform role/Project update-delete permission =
 *    manage (Employee row ke bina bhi), staff project manager/admin = manage,
 *    staff project member = execute, main client = manage, client team member
 *    = kuch nahi.
 *
 * Folder chain walk cycle-safe hai: visited set + max depth cap, aur ek folder
 * kabhi apni collection se bahar wale parent ko follow nahi karta.
 *
 * Access levels (ascending): view < execute < edit < manage.
 *
 * Revoke policy: koi 'none' level store nahi hota. Revoke = access row delete,
 * jiske baad resolution parent grant ya default par wapas chali jati hai.
 * Unknown/invalid levels (legacy data) ko grant nahi maana jata.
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

export type ApiAccessTarget = { collectionId: string; folderId?: string };

/** Structural request shape: works for both `AuthRequest` and `ClientAuthRequest`. */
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

/** Controllers ke liye HTTP-mapped error (statusCode directly response me jata hai). */
export class ApiAccessError extends Error {
    readonly statusCode: number;

    constructor(statusCode: number, message: string) {
        super(message);
        this.name = 'ApiAccessError';
        this.statusCode = statusCode;
    }
}

/** Staff user ya portal actor se normalized API actor. Kuch authenticated nahi to null. */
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

/** Ascending rank: view=0, execute=1, edit=2, manage=3. */
export function levelRank(level: ApiAccessLevel): number {
    return API_ACCESS_LEVELS.indexOf(level);
}

/** Granted level required level se kam nahi hona chahiye. */
export function hasLevel(granted: ApiAccessLevel | null | undefined, required: ApiAccessLevel): boolean {
    if (!granted) return false;
    const rank = levelRank(granted);
    return rank >= 0 && rank >= levelRank(required);
}

/** DB se aaya level sirf tab valid hai jab wo known enum ho ('none' grant nahi hai). */
function normalizeLevel(value: unknown): ApiAccessLevel | null {
    return typeof value === 'string' && (API_ACCESS_LEVELS as readonly string[]).includes(value)
        ? (value as ApiAccessLevel)
        : null;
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

function accessSubjectWhere(actor: ApiActor): { userId: string } | { clientTeamMemberId: string } | null {
    if (actor.kind === 'staff') return { userId: actor.userId };
    if (actor.kind === 'client_member') return { clientTeamMemberId: actor.memberId };
    return null; // main client ka default manage hai, ACL rows uske liye nahi hain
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
 * Role-level full project control: wahi decision jo route-level RBAC karta hai
 * (`checkPermission('Project', 'update')` in middleware/auth.ts):
 * - role named 'Admin' (existing tenant/global convention),
 * - platform role (Super Admin / Platform Admin) bypass,
 * - Project module par update ya delete level (non-'none').
 *
 * Query actor.companyId tak scoped hai: sirf apni company ke roles aur
 * global/system roles (companyId null) count hote hain - dusri company ka
 * 'Admin' kabhi bypass nahi kar sakta.
 */
async function roleGrantsFullProjectControl(actor: { userId: string; companyId: string }): Promise<boolean> {
    // Role lookup additive permission source hai (route-level RBAC pehle hi
    // enforce karta hai): model available na ho (partial client / purana test
    // double) to koi role grant nahi maana jata aur purane Employee/ProjectMember
    // defaults hi chalte hain - request isi wajah se fail nahi hoti.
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
            (p) => p.module === 'Project' && [p.updateLevel, p.deleteLevel].some((level) => !!level && level !== 'none'),
        );
    });
}

/** Project membership/portal defaults jab koi explicit ACL grant na ho. */
async function defaultApiAccessLevel(actor: ApiActor, projectId: string): Promise<ApiAccessLevel | null> {
    if (actor.kind === 'client') return 'manage';
    if (actor.kind === 'client_member') return null;
    return defaultStaffApiAccessLevel(actor, projectId);
}

/**
 * Staff default level (project-scoped, explicit ACL grant ke bina):
 * role-based full project control pehle, phir Employee + ProjectMember
 * (manager/admin = manage, baaki member = execute). Ad-hoc execution bhi isi
 * ko reuse karta hai taaki Admin-without-Employee rule ek hi jagah rahe.
 */
export async function defaultStaffApiAccessLevel(
    actor: { userId: string; companyId: string },
    projectId: string,
): Promise<ApiAccessLevel | null> {
    // Route-level RBAC pehle hi project action allow kar chuka hota hai; ACL ko
    // wahi decision deny nahi karna chahiye. Admin/platform role ya Project
    // update/delete permission = full control, Employee row ke bina bhi.
    if (await roleGrantsFullProjectControl(actor)) return 'manage';

    const employee = await prisma.employee.findFirst({
        where: { userId: actor.userId, companyId: actor.companyId },
        select: { id: true },
    });
    if (!employee) return null;

    const membership = await prisma.projectMember.findFirst({
        where: { projectId, employeeId: employee.id },
        select: { role: true },
    });
    if (!membership) return null;

    return ['manager', 'admin'].includes(membership.role) ? 'manage' : 'execute';
}

/** Folder parent chain safety cap (corrupt/cyclic data par bhi bounded queries). */
const MAX_FOLDER_CHAIN_DEPTH = 20;

type AccessSubject = { userId: string } | { clientTeamMemberId: string };

type FolderNode = { id: string; parentId: string | null };

/**
 * Resolution options: ek specific grant row ko ignore karke level nikalna
 * (self-revoke ka "after" level bina DB mutate kiye check karne ke liye).
 */
export type AccessResolutionOptions = { ignoreGrantId?: string };

/**
 * Folder se upar collection tak nearest explicit grant dhundhta hai.
 * Visited set cycle ko todta hai; parent sirf same collection ka follow hota hai.
 * `ignoreGrantId` wali row skip hoti hai (jaise wo delete ho chuki ho).
 */
async function nearestFolderGrant(
    subject: AccessSubject,
    collectionId: string,
    start: FolderNode,
    ignoreGrantId?: string,
): Promise<ApiAccessLevel | null> {
    const visited = new Set<string>();
    let current: FolderNode | null = start;
    let depth = 0;

    while (current && depth < MAX_FOLDER_CHAIN_DEPTH && !visited.has(current.id)) {
        visited.add(current.id);
        depth += 1;

        const row = await prisma.apiFolderAccess.findFirst({
            where: { folderId: current.id, ...subject },
            select: { id: true, level: true },
        });
        if (row && row.id !== ignoreGrantId) {
            const level = normalizeLevel(row.level);
            if (level) return level;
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
 * Effective access level for a collection (ya uske kisi folder) par.
 * Project access nahi / collection unknown / folder dusri collection ka ho to null.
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

    // Folder hamesha isi collection ka hona chahiye; warna reject (parent chain bhi
    // collection ke bahar kabhi follow nahi hoti).
    let folder: { id: string; parentId: string | null } | null = null;
    if (target.folderId) {
        folder = await prisma.apiFolder.findFirst({
            where: { id: target.folderId, collectionId: collection.id },
            select: { id: true, parentId: true },
        });
        if (!folder) return null;
    }

    const subject = accessSubjectWhere(actor);
    if (subject) {
        // Sabse specific explicit grant: folder se upar nearest ancestor tak.
        if (folder) {
            const folderLevel = await nearestFolderGrant(subject, collection.id, folder, options.ignoreGrantId);
            if (folderLevel) return folderLevel;
        }

        // Uske baad collection-level grant.
        const collectionGrant = await prisma.apiCollectionAccess.findFirst({
            where: { collectionId: collection.id, ...subject },
            select: { id: true, level: true },
        });
        const collectionLevel =
            collectionGrant && collectionGrant.id !== options.ignoreGrantId
                ? normalizeLevel(collectionGrant.level)
                : null;
        if (collectionLevel) return collectionLevel;
    }

    return defaultApiAccessLevel(actor, collection.projectId);
}

/**
 * Required level enforce karta hai. Passed level return hota hai, warna
 * `{ statusCode: 403 }` wala ApiAccessError throw (controller map kar sakta hai).
 */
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

/** Grants sirf manage level wala actor manage kar sakta hai. */
export async function canManageGrants(actor: ApiActor, collectionId: string): Promise<boolean> {
    const level = await getApiAccessLevel(actor, { collectionId });
    return hasLevel(level, 'manage');
}

// ---------------------------------------------------------------------------
// Docs (project-level doc tree): explicit ApiDocAccess grant > defaults
// ---------------------------------------------------------------------------

export type ApiDocTarget = { id: string; projectId: string };

/**
 * Doc default level (explicit doc grant ke bina):
 * - staff full project control / project manager = manage,
 * - staff project member = view (collections par execute hota hai),
 * - main client = manage,
 * - client team member = kuch nahi.
 */
export async function defaultDocApiAccessLevel(actor: ApiActor, projectId: string): Promise<ApiAccessLevel | null> {
    if (actor.kind === 'client') return 'manage';
    if (actor.kind === 'client_member') return null;
    const level = await defaultStaffApiAccessLevel(actor, projectId);
    return level === 'execute' ? 'view' : level;
}

/** Caller project gate kar chuka hota hai (doc already loaded). */
export async function resolveDocAccessLevel(
    actor: ApiActor,
    doc: ApiDocTarget,
    options: AccessResolutionOptions = {},
): Promise<ApiAccessLevel | null> {
    if (!actor || !doc?.id) return null;

    const subject = accessSubjectWhere(actor);
    if (subject) {
        const grant = await prisma.apiDocAccess.findFirst({
            where: { docId: doc.id, ...subject },
            select: { id: true, level: true },
        });
        const level = grant && grant.id !== options.ignoreGrantId ? normalizeLevel(grant.level) : null;
        if (level) return level;
    }

    return defaultDocApiAccessLevel(actor, doc.projectId);
}

/** Bulk listing ke liye: ek project ke docs ke effective levels (default ek hi baar compute). */
export async function getDocAccessLevels(
    actor: ApiActor,
    projectId: string,
    docIds: string[],
): Promise<Map<string, ApiAccessLevel | null>> {
    const levels = new Map<string, ApiAccessLevel | null>();
    if (!actor || docIds.length === 0) return levels;

    const defaultLevel = await defaultDocApiAccessLevel(actor, projectId);
    const subject = accessSubjectWhere(actor);
    const grants = subject
        ? await prisma.apiDocAccess.findMany({
              where: { docId: { in: docIds }, ...subject },
              select: { docId: true, level: true },
          })
        : [];
    const byDoc = new Map(grants.map((grant) => [grant.docId, normalizeLevel(grant.level)]));

    for (const docId of docIds) levels.set(docId, byDoc.get(docId) ?? defaultLevel);
    return levels;
}

/** Unknown doc / cross-company project = null (listing ke liye; no existence leak). */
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

/** Required doc level enforce: unknown/cross-company doc 404, level kam ho to 403. */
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
