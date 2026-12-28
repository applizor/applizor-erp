/**
 * Client Portal Team (P4): task collaboration for client team members.
 *
 * Prisma is mocked "where-honouring": the where clauses the controllers build
 * are actually applied to fixture rows, so a membership filter that silently
 * matches everything (or a foreign member id that sneaks through) cannot pass.
 */
import prisma from '@/prisma/client';
import { AutomationService } from '@/services/automation.service';
import { PermissionService } from '@/services/permission.service';
import {
    addPortalComment,
    createPortalTask,
    updatePortalTask,
    updatePortalTaskStatus,
} from '@/controllers/portal.task.controller';
import { reviewPortalMilestone } from '@/controllers/portal.controller';
import { getTaskById, getTasks } from '@/controllers/task.controller';
import type { PortalActor } from '@/utils/portal-access';

jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn(), findUnique: jest.fn() },
    task: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
    },
    taskClientAssignee: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    projectClientMember: { findMany: jest.fn() },
    projectMember: { findMany: jest.fn() },
    taskComment: { findUnique: jest.fn(), findFirst: jest.fn(), create: jest.fn() },
    taskHistory: { createMany: jest.fn() },
    projectStatus: { findFirst: jest.fn(), findMany: jest.fn() },
    milestone: { findFirst: jest.fn(), update: jest.fn() },
    timesheet: { aggregate: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: {
        emitProjectUpdate: jest.fn(),
        handleMentions: jest.fn(),
        createNotification: jest.fn(),
    },
}));
jest.mock('@/services/automation.service', () => ({
    AutomationService: { evaluateRules: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), getFileUrl: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { getPermissionScope: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/teams.service', () => ({ TeamsService: {} }));

type Membership = {
    id: string;
    projectId: string;
    clientTeamMemberId: string;
    role: string;
    canManageTasks: boolean;
    canReviewMilestones: boolean;
    canComment: boolean;
};

const membership = (
    projectId: string,
    clientTeamMemberId: string,
    overrides: Partial<Membership> = {},
): Membership => ({
    id: `pcm-${projectId}-${clientTeamMemberId}`,
    projectId,
    clientTeamMemberId,
    role: 'member',
    canManageTasks: false,
    canReviewMilestones: false,
    canComment: false,
    ...overrides,
});

type ProjectFixture = {
    id: string;
    companyId: string;
    clientId: string | null;
    name: string;
    clientMembers: Membership[];
};

const projects: ProjectFixture[] = [
    {
        id: 'p-1',
        companyId: 'co-1',
        clientId: 'client-1',
        name: 'Project One',
        clientMembers: [
            membership('p-1', 'tm-manager', { canManageTasks: true, canReviewMilestones: true, canComment: true }),
            membership('p-1', 'tm-viewer'),
        ],
    },
    {
        id: 'p-2',
        companyId: 'co-1',
        clientId: 'client-2',
        name: 'Project Two',
        clientMembers: [membership('p-2', 'tm-foreign', { canManageTasks: true })],
    },
];

const tasks = [
    {
        id: 't-manage',
        projectId: 'p-1',
        title: 'Approve me',
        status: 'review',
        visibility: 'client',
        assignedToId: null,
        createdById: null,
        assignee: { email: 'staff@example.com' },
    },
    {
        id: 't-open',
        projectId: 'p-1',
        title: 'Open task',
        status: 'todo',
        visibility: 'client',
        assignedToId: null,
        createdById: null,
    },
];

const comments = [
    { id: 'c-on-open', taskId: 't-open', parentId: null },
    { id: 'c-on-manage', taskId: 't-manage', parentId: null },
];

const milestones = [
    {
        id: 'm-1',
        projectId: 'p-1',
        title: 'Milestone One',
        status: 'in-progress',
        description: null as string | null,
    },
];

const staffClientAssignees = [
    {
        id: 'tca-1',
        taskId: 't-staff',
        clientTeamMemberId: 'tm-manager',
        clientTeamMember: { id: 'tm-manager', name: 'Manager Member', email: 'manager@client.example' },
    },
];

const staffTask = {
    id: 't-staff',
    projectId: 'p-1',
    title: 'Staff task',
    status: 'todo',
    assignedToId: null,
    createdById: null,
    assignees: [],
    documents: [],
    comments: [],
};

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

const mainClient: PortalActor = { actorType: 'client', clientId: 'client-1', companyId: 'co-1' };
const memberManager: PortalActor = {
    actorType: 'client_member',
    clientId: 'client-1',
    memberId: 'tm-manager',
    companyId: 'co-1',
};
const memberViewer: PortalActor = {
    actorType: 'client_member',
    clientId: 'client-1',
    memberId: 'tm-viewer',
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
        clientTeamMember: actor.memberId
            ? { id: actor.memberId, name: `Member ${actor.memberId}` }
            : undefined,
        headers: {},
        params: {},
        query: {},
        body: {},
        ...overrides,
    }) as any;

const staffReq = (overrides: any = {}) =>
    ({
        user: { id: 'user-1', companyId: 'co-1', firstName: 'Staff', lastName: 'User' },
        params: {},
        query: {},
        body: {},
        ...overrides,
    }) as any;

const jsonPayload = (res: any) => res.json.mock.calls[0][0];

describe('portal task members (P4)', () => {
    beforeEach(() => {
        (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([]);
        // Custom workflow: koi ProjectStatus row nahi -> legacy portal status fallback.
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
        // P3a: getTaskById approved timesheet hours aggregate karta hai.
        (prisma.timesheet.aggregate as jest.Mock).mockResolvedValue({ _sum: { hours: 0 } });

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
        (prisma.project.findUnique as jest.Mock).mockResolvedValue({ companyId: 'co-1', members: [] });

        (prisma.task.findUnique as jest.Mock).mockImplementation(async (args: any) => {
            const task = tasks.find((t) => t.id === args?.where?.id);
            if (!task) return null;
            return args?.include?.project ? { ...task, project: { ...projectById(task.projectId) } } : { ...task };
        });
        (prisma.task.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            if (args?.where?.id !== staffTask.id) return null;
            const result: any = { ...staffTask };
            if (args?.include?.clientAssignees) result.clientAssignees = staffClientAssignees;
            if (args?.include?.comments) result.comments = [];
            return result;
        });
        (prisma.task.create as jest.Mock).mockImplementation(async (args: any) => ({ id: 't-created', ...args.data }));
        (prisma.task.update as jest.Mock).mockImplementation(async (args: any) => ({ id: args.where.id, ...args.data }));
        (prisma.task.count as jest.Mock).mockResolvedValue(1);
        (prisma.task.findMany as jest.Mock).mockImplementation(async (args: any) => {
            const result: any = { ...staffTask };
            if (args?.include?.clientAssignees) result.clientAssignees = staffClientAssignees;
            if (args?.include?.comments) result.comments = [];
            return [result];
        });

        (prisma.projectClientMember.findMany as jest.Mock).mockImplementation(async (args: any) => {
            const where = args?.where ?? {};
            const rows = projects.flatMap((p) => p.clientMembers);
            return rows.filter(
                (m) =>
                    (where.projectId === undefined || m.projectId === where.projectId) &&
                    (where.clientTeamMemberId?.in === undefined ||
                        where.clientTeamMemberId.in.includes(m.clientTeamMemberId)),
            );
        });
        (prisma.taskClientAssignee.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.taskClientAssignee.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });
        (prisma.taskClientAssignee.createMany as jest.Mock).mockResolvedValue({ count: 1 });
        (prisma.$transaction as jest.Mock).mockImplementation(async (ops: any[]) => Promise.all(ops));

        (prisma.taskComment.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const comment = comments.find((c) => c.id === args?.where?.id);
            if (!comment) return null;
            if (args?.where?.taskId && comment.taskId !== args.where.taskId) return null;
            return { parentId: comment.parentId };
        });
        (prisma.taskComment.create as jest.Mock).mockImplementation(async (args: any) => ({
            id: 'c-created',
            ...args.data,
        }));
        (prisma.taskHistory.createMany as jest.Mock).mockResolvedValue({ count: 1 });

        (prisma.milestone.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const milestone = milestones.find((m) => m.id === args?.where?.id);
            return milestone ? { ...milestone, project: { ...projectById(milestone.projectId) } } : null;
        });
        (prisma.milestone.update as jest.Mock).mockImplementation(async (args: any) => ({
            id: args.where.id,
            ...args.data,
        }));

        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    });

    describe('client assignees', () => {
        it('main client can assign an in-project member on create', async () => {
            const res = mockRes();
            await createPortalTask(
                reqFor(mainClient, { body: { projectId: 'p-1', title: 'Issue', clientAssigneeIds: ['tm-manager'] } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
            const data = (prisma.task.create as jest.Mock).mock.calls[0][0].data;
            expect(data.clientAssignees).toEqual({ create: [{ clientTeamMemberId: 'tm-manager' }] });
        });

        it('rejects a member id that is not in the project', async () => {
            const res = mockRes();
            await createPortalTask(
                reqFor(mainClient, { body: { projectId: 'p-1', title: 'Issue', clientAssigneeIds: ['tm-foreign'] } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.task.create).not.toHaveBeenCalled();
        });

        it('member without canManageTasks cannot assign on create', async () => {
            const res = mockRes();
            await createPortalTask(
                reqFor(memberViewer, { body: { projectId: 'p-1', title: 'Issue', clientAssigneeIds: ['tm-manager'] } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.task.create).not.toHaveBeenCalled();
        });

        it('update replaces the assignee set inside a transaction', async () => {
            const res = mockRes();
            await updatePortalTask(
                reqFor(mainClient, { params: { id: 't-open' }, body: { clientAssigneeIds: ['tm-manager'] } }),
                res,
            );

            expect(res.json).toHaveBeenCalled();
            expect(prisma.taskClientAssignee.deleteMany).toHaveBeenCalledWith({ where: { taskId: 't-open' } });
            expect(prisma.taskClientAssignee.createMany).toHaveBeenCalledWith({
                data: [{ taskId: 't-open', clientTeamMemberId: 'tm-manager' }],
            });
            expect(prisma.$transaction).toHaveBeenCalled();
        });

        it('member without canManageTasks cannot replace assignees', async () => {
            const res = mockRes();
            await updatePortalTask(
                reqFor(memberViewer, { params: { id: 't-open' }, body: { clientAssigneeIds: ['tm-manager'] } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.taskClientAssignee.deleteMany).not.toHaveBeenCalled();
        });
    });

    describe('comment authorship', () => {
        it('member comment stores clientMemberId with clientId null', async () => {
            const res = mockRes();
            await addPortalComment(
                reqFor(memberManager, { params: { id: 't-open' }, body: { content: 'Hi team' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
            const data = (prisma.taskComment.create as jest.Mock).mock.calls[0][0].data;
            expect(data.clientMemberId).toBe('tm-manager');
            expect(data.clientId).toBeNull();
        });

        it('main client comment keeps clientId', async () => {
            const res = mockRes();
            await addPortalComment(reqFor(mainClient, { params: { id: 't-open' }, body: { content: 'Hi team' } }), res);

            const data = (prisma.taskComment.create as jest.Mock).mock.calls[0][0].data;
            expect(data.clientId).toBe('client-1');
            expect(data.clientMemberId).toBeNull();
        });

        it('rejects a parent comment that belongs to another task', async () => {
            const res = mockRes();
            await addPortalComment(
                reqFor(mainClient, { params: { id: 't-open' }, body: { content: 'Hi', parentId: 'c-on-manage' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.taskComment.create).not.toHaveBeenCalled();
        });
    });

    describe('status approve/reject', () => {
        it('member without canManageTasks gets 403', async () => {
            const res = mockRes();
            await updatePortalTaskStatus(
                reqFor(memberViewer, { params: { id: 't-manage' }, body: { action: 'approve' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.task.update).not.toHaveBeenCalled();
        });

        it('member with canManageTasks records member history', async () => {
            const res = mockRes();
            await updatePortalTaskStatus(
                reqFor(memberManager, { params: { id: 't-manage' }, body: { action: 'approve' } }),
                res,
            );

            expect(res.json).toHaveBeenCalled();
            const historyData = (prisma.taskHistory.createMany as jest.Mock).mock.calls[0][0].data;
            expect(historyData[0]).toMatchObject({ clientId: null, clientMemberId: 'tm-manager', userId: null });
        });

        it('main client history keeps clientId', async () => {
            const res = mockRes();
            await updatePortalTaskStatus(
                reqFor(mainClient, { params: { id: 't-manage' }, body: { action: 'approve' } }),
                res,
            );

            const historyData = (prisma.taskHistory.createMany as jest.Mock).mock.calls[0][0].data;
            expect(historyData[0]).toMatchObject({ clientId: 'client-1', clientMemberId: null });
        });
    });

    describe('milestone review role', () => {
        it('member without canReviewMilestones gets 403', async () => {
            const res = mockRes();
            await reviewPortalMilestone(
                reqFor(memberViewer, { params: { id: 'm-1' }, body: { action: 'approve' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.milestone.update).not.toHaveBeenCalled();
        });

        it('member with canReviewMilestones can review', async () => {
            const res = mockRes();
            await reviewPortalMilestone(
                reqFor(memberManager, { params: { id: 'm-1' }, body: { action: 'approve' } }),
                res,
            );

            expect(res.json).toHaveBeenCalled();
            expect(prisma.milestone.update).toHaveBeenCalled();
        });

        it('main client can review', async () => {
            const res = mockRes();
            await reviewPortalMilestone(
                reqFor(mainClient, { params: { id: 'm-1' }, body: { action: 'reject', remarks: 'Please fix' } }),
                res,
            );

            expect(prisma.milestone.update).toHaveBeenCalled();
        });
    });

    describe('staff task payloads', () => {
        it('getTaskById includes client assignees with member details', async () => {
            const res = mockRes();
            await getTaskById(staffReq({ params: { id: 't-staff' } }), res);

            const payload = jsonPayload(res);
            expect(payload.clientAssignees).toEqual(staffClientAssignees);
            expect(prisma.task.findFirst).toHaveBeenCalledWith(
                expect.objectContaining({
                    include: expect.objectContaining({
                        clientAssignees: expect.objectContaining({
                            include: expect.objectContaining({ clientTeamMember: expect.anything() }),
                        }),
                    }),
                }),
            );
        });

        it('getTasks includes client assignees', async () => {
            const res = mockRes();
            await getTasks(staffReq(), res);

            expect(jsonPayload(res).tasks[0].clientAssignees).toEqual(staffClientAssignees);
        });
    });
});
