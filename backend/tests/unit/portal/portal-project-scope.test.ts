/**
 * Client Portal Team (P3): portal project scoping via the access resolver.
 *
 * Prisma is mocked "where-honouring": the where clauses the controllers build are
 * actually applied to fixture rows, so a filter that silently matches everything
 * (e.g. a membership check that was never wired in) cannot pass shape-only tests.
 */
import prisma from '@/prisma/client';
import { AutomationService } from '@/services/automation.service';
import { getDocuments, getMyProjects, getPortalProjectMilestones } from '@/controllers/portal.controller';
import { createPortalTask, getPortalTasks, updatePortalTask } from '@/controllers/portal.task.controller';
import type { PortalActor } from '@/utils/portal-access';

jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    projectMember: { findMany: jest.fn() },
    projectStatus: { findFirst: jest.fn(), findMany: jest.fn() },
    task: { findUnique: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), groupBy: jest.fn() },
    milestone: { findMany: jest.fn() },
    document: { findMany: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn(), createNotification: jest.fn() },
}));
jest.mock('@/services/automation.service', () => ({
    AutomationService: { evaluateRules: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({ PermissionService: {} }));
jest.mock('@/services/history.service', () => ({ HistoryService: {} }));

type Membership = {
    id: string;
    projectId: string;
    clientTeamMemberId: string;
    role: string;
    canManageTasks: boolean;
};

const membership = (
    projectId: string,
    clientTeamMemberId: string,
    role = 'member',
    canManageTasks = true,
): Membership => ({
    id: `pcm-${projectId}-${clientTeamMemberId}`,
    projectId,
    clientTeamMemberId,
    role,
    canManageTasks,
});

type ProjectFixture = {
    id: string;
    companyId: string;
    clientId: string | null;
    name: string;
    status: string;
    updatedAt: Date;
    clientMembers: Membership[];
};

const projects: ProjectFixture[] = [
    {
        id: 'p-main-1',
        companyId: 'co-1',
        clientId: 'client-1',
        name: 'Main project 1',
        status: 'active',
        updatedAt: new Date('2026-01-02'),
        clientMembers: [membership('p-main-1', 'tm-1')],
    },
    {
        id: 'p-main-2',
        companyId: 'co-1',
        clientId: 'client-1',
        name: 'Main project 2 (no client members)',
        status: 'active',
        updatedAt: new Date('2026-01-01'),
        clientMembers: [],
    },
    {
        id: 'p-other-client',
        companyId: 'co-1',
        clientId: 'client-2',
        name: 'Other client project',
        status: 'active',
        updatedAt: new Date('2026-01-03'),
        clientMembers: [membership('p-other-client', 'tm-9')],
    },
    {
        id: 'p-other-company',
        companyId: 'co-2',
        clientId: 'client-1',
        name: 'Same client id but other company',
        status: 'active',
        updatedAt: new Date('2026-01-04'),
        clientMembers: [membership('p-other-company', 'tm-1')],
    },
];

const tasks = [
    { id: 't-main-1', projectId: 'p-main-1', title: 'Task main 1', status: 'todo', visibility: 'client' },
    { id: 't-main-2', projectId: 'p-main-2', title: 'Task main 2', status: 'todo', visibility: 'client' },
    { id: 't-other-company', projectId: 'p-other-company', title: 'Other company task', status: 'todo' },
];

const milestones = [
    { id: 'm-main-1', projectId: 'p-main-1', title: 'Milestone main 1' },
    { id: 'm-main-2', projectId: 'p-main-2', title: 'Milestone main 2' },
    { id: 'm-other-company', projectId: 'p-other-company', title: 'Milestone other company' },
];

type DocumentFixture = {
    id: string;
    clientId: string | null;
    projectId: string | null;
    name: string;
    status: string;
    uploadedById?: string | null;
};

const documents: DocumentFixture[] = [
    { id: 'd-client', clientId: 'client-1', projectId: null, name: 'Client doc', status: 'submitted', uploadedById: null },
    { id: 'd-main-1', clientId: null, projectId: 'p-main-1', name: 'Main 1 doc', status: 'approved' },
    { id: 'd-main-2', clientId: null, projectId: 'p-main-2', name: 'Main 2 doc', status: 'approved' },
    { id: 'd-other-client', clientId: null, projectId: 'p-other-client', name: 'Other client doc', status: 'approved' },
    { id: 'd-other-company', clientId: null, projectId: 'p-other-company', name: 'Other company doc', status: 'approved' },
];

const projectById = (id: string | null | undefined) => projects.find((p) => p.id === id);

const projectMatches = (project: ProjectFixture, where: any = {}): boolean => {
    if (where.id !== undefined && project.id !== where.id) return false;
    if (where.companyId !== undefined && project.companyId !== where.companyId) return false;
    if (where.clientId !== undefined && project.clientId !== where.clientId) return false;

    const some = where.clientMembers?.some;
    if (some) {
        if (some.clientTeamMemberId !== undefined) {
            if (!project.clientMembers.some((m) => m.clientTeamMemberId === some.clientTeamMemberId)) {
                return false;
            }
        } else if (project.clientMembers.length === 0) {
            // Mirrors Prisma: `some` with no field filter still requires a related row.
            return false;
        }
    }
    return true;
};

const relationMatches = (row: { projectId: string | null }, where: any = {}): boolean => {
    if (where.id !== undefined && (row as any).id !== where.id) return false;
    if (where.projectId !== undefined && row.projectId !== where.projectId) return false;
    if (where.project) {
        const project = projectById(row.projectId);
        if (!project || !projectMatches(project, where.project)) return false;
    }
    return true;
};

const documentMatches = (doc: (typeof documents)[number], where: any = {}): boolean => {
    if (where.id !== undefined && doc.id !== where.id) return false;
    // PM-5c: portal visibility AND array (access OR + visibility OR).
    if (where.AND) return where.AND.every((branch: any) => documentMatches(doc, branch));
    if (where.projectId !== undefined && doc.projectId !== where.projectId) return false;
    if (!where.OR) return true;
    return where.OR.some((branch: any) => {
        if (branch.status?.in) return branch.status.in.includes(doc.status);
        if (branch.clientId !== undefined && branch.uploadedById !== undefined) {
            return doc.clientId === branch.clientId && doc.uploadedById == null;
        }
        if (branch.clientId !== undefined) return doc.clientId === branch.clientId;
        if (branch.project) {
            const project = projectById(doc.projectId);
            return !!project && projectMatches(project, branch.project);
        }
        return false;
    });
};

const mainClient: PortalActor = { actorType: 'client', clientId: 'client-1', companyId: 'co-1' };
const member: PortalActor = {
    actorType: 'client_member',
    clientId: 'client-1',
    memberId: 'tm-1',
    companyId: 'co-1',
};

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const reqFor = (actor: PortalActor, overrides: any = {}) =>
    ({
        portalActor: actor,
        clientId: actor.clientId,
        client: { id: actor.clientId, name: 'Acme Admin', companyId: actor.companyId },
        headers: {},
        params: {},
        query: {},
        body: {},
        ...overrides,
    }) as any;

const jsonPayload = (res: any) => res.json.mock.calls[0][0];
const idsOf = (rows: any[]) => rows.map((row) => row.id);

describe('portal project scoping (P3)', () => {
    beforeEach(() => {
        (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([]);
        // Custom workflow: koi ProjectStatus row nahi -> legacy portal behavior.
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const found = projects.find((p) => projectMatches(p, args?.where ?? {}));
            if (!found) return null;

            const result: any = { ...found };
            const include = args?.include;
            if (include && include.clientMembers) {
                const includeWhere = include.clientMembers.where ?? {};
                result.clientMembers = found.clientMembers.filter(
                    (m) =>
                        includeWhere.clientTeamMemberId === undefined ||
                        m.clientTeamMemberId === includeWhere.clientTeamMemberId,
                );
            } else {
                delete result.clientMembers;
            }
            return result;
        });
        (prisma.project.findMany as jest.Mock).mockImplementation(async (args: any) =>
            projects.filter((p) => projectMatches(p, args?.where ?? {})).map((p) => ({ ...p })),
        );
        (prisma.task.findUnique as jest.Mock).mockImplementation(async (args: any) => {
            const task = tasks.find((t) => t.id === args?.where?.id);
            if (!task) return null;
            return args?.include?.project ? { ...task, project: { ...projectById(task.projectId) } } : { ...task };
        });
        (prisma.task.findMany as jest.Mock).mockImplementation(async (args: any) =>
            tasks.filter((t) => relationMatches(t, args?.where ?? {})),
        );
        (prisma.task.create as jest.Mock).mockImplementation(async (args: any) => ({ id: 't-created', ...args.data }));
        (prisma.task.update as jest.Mock).mockImplementation(async (args: any) => ({ id: args.where.id, ...args.data }));
        (prisma.task.groupBy as jest.Mock).mockResolvedValue([]);
        (prisma.milestone.findMany as jest.Mock).mockImplementation(async (args: any) =>
            milestones.filter((m) => relationMatches(m, args?.where ?? {})),
        );
        (prisma.document.findMany as jest.Mock).mockImplementation(async (args: any) =>
            documents.filter((d) => documentMatches(d, args?.where ?? {})),
        );
    });

    describe('getMyProjects', () => {
        it('main client keeps all of its own projects', async () => {
            const res = mockRes();
            await getMyProjects(reqFor(mainClient), res);

            expect(idsOf(jsonPayload(res))).toEqual(['p-main-1', 'p-main-2']);
        });

        it('member gets only the projects it is a member of', async () => {
            const res = mockRes();
            await getMyProjects(reqFor(member), res);

            expect(idsOf(jsonPayload(res))).toEqual(['p-main-1']);
        });
    });

    describe('getDocuments', () => {
        it('main client keeps client documents + own project documents, never another company project', async () => {
            const res = mockRes();
            await getDocuments(reqFor(mainClient), res);

            expect(idsOf(jsonPayload(res))).toEqual(['d-client', 'd-main-1', 'd-main-2']);
        });

        it('member gets client documents + only assigned project documents', async () => {
            const res = mockRes();
            await getDocuments(reqFor(member), res);

            expect(idsOf(jsonPayload(res))).toEqual(['d-client', 'd-main-1']);
        });
    });

    describe('getPortalProjectMilestones', () => {
        it('main client can open a project without any client member rows', async () => {
            const res = mockRes();
            await getPortalProjectMilestones(reqFor(mainClient, { params: { id: 'p-main-2' } }), res);

            expect(res.status).not.toHaveBeenCalled();
            expect(idsOf(jsonPayload(res))).toEqual(['m-main-2']);
        });

        it('member can open its assigned project', async () => {
            const res = mockRes();
            await getPortalProjectMilestones(reqFor(member, { params: { id: 'p-main-1' } }), res);

            expect(res.status).not.toHaveBeenCalled();
            expect(idsOf(jsonPayload(res))).toEqual(['m-main-1']);
        });

        it('member gets 404 for a project it is not a member of', async () => {
            const res = mockRes();
            await getPortalProjectMilestones(reqFor(member, { params: { id: 'p-main-2' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });

        it('404 for a project of the same client id but another company (main + member)', async () => {
            for (const actor of [mainClient, member]) {
                const res = mockRes();
                await getPortalProjectMilestones(reqFor(actor, { params: { id: 'p-other-company' } }), res);
                expect(res.status).toHaveBeenCalledWith(404);
            }
        });
    });

    describe('createPortalTask', () => {
        it('member cannot create a task on an unassigned project', async () => {
            const res = mockRes();
            await createPortalTask(
                reqFor(member, { body: { projectId: 'p-main-2', title: 'Issue' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.task.create).not.toHaveBeenCalled();
        });

        it('member can create a task on its assigned project', async () => {
            const res = mockRes();
            await createPortalTask(
                reqFor(member, { body: { projectId: 'p-main-1', title: 'Issue' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
            expect(prisma.task.create).toHaveBeenCalled();
        });

        it('main client behaviour unchanged on its own project', async () => {
            const res = mockRes();
            await createPortalTask(
                reqFor(mainClient, { body: { projectId: 'p-main-2', title: 'Issue' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
        });
    });

    describe('getPortalTasks', () => {
        it('member gets tasks only from its assigned project', async () => {
            const res = mockRes();
            await getPortalTasks(reqFor(member, { query: { projectId: 'p-main-1' } }), res);

            expect(idsOf(jsonPayload(res))).toEqual(['t-main-1']);
        });

        it('member gets 403 for an unassigned project', async () => {
            const res = mockRes();
            await getPortalTasks(reqFor(member, { query: { projectId: 'p-main-2' } }), res);

            expect(res.status).toHaveBeenCalledWith(403);
        });

        it('main client keeps access to its own project and gets 403 on another company project', async () => {
            const own = mockRes();
            await getPortalTasks(reqFor(mainClient, { query: { projectId: 'p-main-2' } }), own);
            expect(idsOf(jsonPayload(own))).toEqual(['t-main-2']);

            const foreign = mockRes();
            await getPortalTasks(reqFor(mainClient, { query: { projectId: 'p-other-company' } }), foreign);
            expect(foreign.status).toHaveBeenCalledWith(403);
        });
    });

    describe('updatePortalTask', () => {
        it('member cannot update a task of an unassigned project', async () => {
            const res = mockRes();
            await updatePortalTask(reqFor(member, { params: { id: 't-main-2' }, body: { title: 'x' } }), res);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.task.update).not.toHaveBeenCalled();
        });

        it('member can update a task of its assigned project', async () => {
            const res = mockRes();
            await updatePortalTask(reqFor(member, { params: { id: 't-main-1' }, body: { title: 'x' } }), res);

            expect(res.status).not.toHaveBeenCalledWith(403);
            expect(prisma.task.update).toHaveBeenCalled();
        });

        it('main client keeps its own task access and is denied another company task', async () => {
            const own = mockRes();
            await updatePortalTask(reqFor(mainClient, { params: { id: 't-main-2' }, body: { title: 'x' } }), own);
            expect(own.status).not.toHaveBeenCalledWith(403);

            const foreign = mockRes();
            await updatePortalTask(reqFor(mainClient, { params: { id: 't-other-company' }, body: { title: 'x' } }), foreign);
            expect(foreign.status).toHaveBeenCalledWith(403);
        });
    });
});
