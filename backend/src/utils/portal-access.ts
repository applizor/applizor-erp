/**
 * Client Portal Team (P1) access resolver.
 *
 * Ek hi jagah decide hota hai ki portal actor (main Client ya ClientTeamMember)
 * kaunse projects dekh sakta hai:
 * - main client  -> apne client ke saare projects (`Project.clientId`)
 * - team member  -> sirf woh projects jahan `ProjectClientMember` row hai
 *
 * Company filter yahan bhi lagta hai taaki cross-tenant data kabhi na mile.
 */

import { Prisma, Project, ProjectClientMember } from '@prisma/client';
import prisma from '../prisma/client';

export type PortalActor = {
    actorType: 'client' | 'client_member';
    clientId: string;
    memberId?: string;
    companyId: string;
};

export type ProjectAccess = {
    project: Project;
    membership?: ProjectClientMember;
    isMainClient: boolean;
};

/** Main Client (client admin) hai ya team member. */
export function isMainClient(actor: PortalActor): boolean {
    return actor.actorType === 'client';
}

/** Project list/find ke liye actor-scoped where clause. */
export function accessibleProjectWhere(actor: PortalActor): Prisma.ProjectWhereInput {
    if (actor.actorType === 'client_member') {
        if (!actor.memberId) {
            // Member id ke bina kuch bhi accessible nahi. `some` ko empty chhodna
            // khatarnak hoga (wo har us project se match karega jisme koi bhi member ho).
            return { id: { in: [] } };
        }
        return { clientMembers: { some: { clientTeamMemberId: actor.memberId } } };
    }
    return { clientId: actor.clientId };
}

/**
 * Ek project par actor ka access: project + (member ke liye) membership row.
 * Access nahi hai to null (callers 403/404 same rakhte hain).
 */
export async function getProjectAccess(
    actor: PortalActor,
    projectId: string,
): Promise<ProjectAccess | null> {
    if (!projectId) return null;
    if (actor.actorType === 'client_member' && !actor.memberId) return null;

    const where: Prisma.ProjectWhereInput = {
        id: projectId,
        companyId: actor.companyId,
        ...accessibleProjectWhere(actor),
    };

    if (actor.actorType === 'client_member') {
        const project = await prisma.project.findFirst({
            where,
            include: { clientMembers: { where: { clientTeamMemberId: actor.memberId } } },
        });
        if (!project) return null;

        const membership = project.clientMembers[0];
        if (!membership) return null;

        return { project, membership, isMainClient: false };
    }

    const project = await prisma.project.findFirst({ where });
    if (!project) return null;

    return { project, isMainClient: true };
}
