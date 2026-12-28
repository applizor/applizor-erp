/**
 * Client Portal Team (P7): task assignment emails for client team members.
 *
 * Email service is mocked; Prisma assignee rows are a mutable fixture so the
 * old-set vs new-set diff is actually exercised (same set -> no email,
 * replace -> sirf naye members).
 */
import prisma from '@/prisma/client';
import { sendClientMemberTaskAssigned } from '@/services/email.service';
import { NotificationService } from '@/services/notification.service';
import { AutomationService } from '@/services/automation.service';
import { createPortalTask, updatePortalTask } from '@/controllers/portal.task.controller';
import type { PortalActor } from '@/utils/portal-access';

jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    task: {
        findUnique: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
    },
    taskClientAssignee: { findMany: jest.fn(), deleteMany: jest.fn(), createMany: jest.fn() },
    projectClientMember: { findMany: jest.fn() },
    projectMember: { findMany: jest.fn() },
    projectStatus: { findMany: jest.fn(), findFirst: jest.fn() },
    clientTeamMember: { findMany: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn(), handleMentions: jest.fn(), createNotification: jest.fn().mockResolvedValue(null) },
}));
jest.mock('@/services/automation.service', () => ({
    AutomationService: { evaluateRules: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), getFileUrl: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({
    sendClientMemberTaskAssigned: jest.fn(),
}));

type Membership = {
    id: string;
    projectId: string;
    clientTeamMemberId: string;
    role: string;
    canManageTasks: boolean;
    canReviewMilestones: boolean;
};

const projects = [
    {
        id: 'p-1',
        companyId: 'co-1',
        clientId: 'client-1',
        name: 'Project One',
        clientMembers: ['tm-a', 'tm-b', 'tm-c'].map(
            (memberId, index): Membership => ({
                id: `pcm-${index}`,
                projectId: 'p-1',
                clientTeamMemberId: memberId,
                role: 'member',
                canManageTasks: false,
                canReviewMilestones: false,
            }),
        ),
    },
];

const members = [
    { id: 'tm-a', companyId: 'co-1', name: 'Alice Member', email: 'alice@client.example' },
    { id: 'tm-b', companyId: 'co-1', name: 'Bob Member', email: 'bob@client.example' },
    { id: 'tm-c', companyId: 'co-1', name: 'Carol Member', email: 'carol@client.example' },
];

const tasks = [{ id: 't-open', projectId: 'p-1', title: 'Open task', status: 'todo', visibility: 'client' }];

const mainClient: PortalActor = { actorType: 'client', clientId: 'client-1', companyId: 'co-1' };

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

/** Fire-and-forget email chain settle hone do. */
const flushAsync = () => new Promise<void>((resolve) => setImmediate(resolve));

describe('client member task assignment emails (P7)', () => {
    let assigneeRows: Array<{ taskId: string; clientTeamMemberId: string }>;

    beforeEach(() => {
        assigneeRows = [];
        (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.projectStatus.findFirst as jest.Mock).mockResolvedValue(null);
        (sendClientMemberTaskAssigned as jest.Mock).mockReset().mockResolvedValue(undefined);
        (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([]);

        (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const where = args?.where ?? {};
            const found = projects.find(
                (p) =>
                    (where.id === undefined || p.id === where.id) &&
                    (where.companyId === undefined || p.companyId === where.companyId) &&
                    (where.clientId === undefined || p.clientId === where.clientId),
            );
            if (!found) return null;

            const result: any = { ...found };
            const include = args?.include;
            if (include?.clientMembers) {
                const memberId = include.clientMembers.where?.clientTeamMemberId;
                result.clientMembers = found.clientMembers.filter(
                    (m) => memberId === undefined || m.clientTeamMemberId === memberId,
                );
            } else {
                delete result.clientMembers;
            }
            return result;
        });

        (prisma.task.findUnique as jest.Mock).mockImplementation(async (args: any) => {
            const task = tasks.find((t) => t.id === args?.where?.id);
            if (!task) return null;
            return args?.include?.project ? { ...task, project: { ...projects[0] } } : { ...task };
        });
        (prisma.task.create as jest.Mock).mockImplementation(async (args: any) => ({ id: 't-created', ...args.data }));
        (prisma.task.update as jest.Mock).mockImplementation(async (args: any) => ({ id: args.where.id, ...args.data }));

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

        (prisma.clientTeamMember.findMany as jest.Mock).mockImplementation(async (args: any) => {
            const where = args?.where ?? {};
            const ids: string[] | undefined = where.id?.in;
            return members
                .filter(
                    (m) =>
                        (ids === undefined || ids.includes(m.id)) &&
                        (where.companyId === undefined || m.companyId === where.companyId),
                )
                .map((m) => ({ id: m.id, name: m.name, email: m.email }));
        });

        (prisma.taskClientAssignee.findMany as jest.Mock).mockImplementation(async (args: any) =>
            assigneeRows
                .filter((row) => row.taskId === args?.where?.taskId)
                .map((row) => ({ clientTeamMemberId: row.clientTeamMemberId })),
        );
        (prisma.taskClientAssignee.deleteMany as jest.Mock).mockImplementation(async (args: any) => {
            const before = assigneeRows.length;
            assigneeRows = assigneeRows.filter((row) => row.taskId !== args?.where?.taskId);
            return { count: before - assigneeRows.length };
        });
        (prisma.taskClientAssignee.createMany as jest.Mock).mockImplementation(async (args: any) => {
            for (const row of args.data) {
                assigneeRows.push({ taskId: row.taskId, clientTeamMemberId: row.clientTeamMemberId });
            }
            return { count: args.data.length };
        });
        (prisma.$transaction as jest.Mock).mockImplementation(async (ops: any[]) => Promise.all(ops));
    });

    it('create with 2 assignees sends 2 emails', async () => {
        const res = mockRes();
        await createPortalTask(
            reqFor(mainClient, {
                body: { projectId: 'p-1', title: 'Issue One', clientAssigneeIds: ['tm-a', 'tm-b'] },
            }),
            res,
        );
        await flushAsync();

        expect(res.status).toHaveBeenCalledWith(201);
        expect(sendClientMemberTaskAssigned).toHaveBeenCalledTimes(2);
        expect(sendClientMemberTaskAssigned).toHaveBeenCalledWith(
            { name: 'Alice Member', email: 'alice@client.example' },
            expect.objectContaining({
                taskTitle: 'Issue One',
                projectName: 'Project One',
                projectId: 'p-1',
                companyId: 'co-1',
            }),
        );
        expect(sendClientMemberTaskAssigned).toHaveBeenCalledWith(
            { name: 'Bob Member', email: 'bob@client.example' },
            expect.objectContaining({ taskTitle: 'Issue One', projectName: 'Project One', projectId: 'p-1' }),
        );

        // Phase 2.5: in-app notification bhi har naye assignee ke liye.
        expect(NotificationService.createNotification).toHaveBeenCalledTimes(2);
        expect(NotificationService.createNotification).toHaveBeenCalledWith(
            expect.objectContaining({
                companyId: 'co-1',
                clientTeamMemberId: 'tm-a',
                type: 'task_assigned',
                link: '/portal/projects/p-1',
            }),
        );
        expect(NotificationService.createNotification).toHaveBeenCalledWith(
            expect.objectContaining({ clientTeamMemberId: 'tm-b' }),
        );
    });

    it('update replace (1 old, 2 new) emails only the newly added members', async () => {
        assigneeRows = [{ taskId: 't-open', clientTeamMemberId: 'tm-a' }];
        const res = mockRes();
        await updatePortalTask(
            reqFor(mainClient, {
                params: { id: 't-open' },
                body: { clientAssigneeIds: ['tm-a', 'tm-b', 'tm-c'] },
            }),
            res,
        );
        await flushAsync();

        expect(res.json).toHaveBeenCalled();
        expect(sendClientMemberTaskAssigned).toHaveBeenCalledTimes(2);
        const emailed = (sendClientMemberTaskAssigned as jest.Mock).mock.calls.map((call) => call[0].email);
        expect(emailed.sort()).toEqual(['bob@client.example', 'carol@client.example']);

        const notified = (NotificationService.createNotification as jest.Mock).mock.calls.map((call) => call[0].clientTeamMemberId);
        expect(notified.sort()).toEqual(['tm-b', 'tm-c']);
    });

    it('update with the same set sends no emails', async () => {
        assigneeRows = [
            { taskId: 't-open', clientTeamMemberId: 'tm-a' },
            { taskId: 't-open', clientTeamMemberId: 'tm-b' },
        ];
        const res = mockRes();
        await updatePortalTask(
            reqFor(mainClient, {
                params: { id: 't-open' },
                body: { clientAssigneeIds: ['tm-b', 'tm-a'] },
            }),
            res,
        );
        await flushAsync();

        expect(prisma.$transaction).toHaveBeenCalled();
        expect(sendClientMemberTaskAssigned).not.toHaveBeenCalled();
    });

    it('empty assignee set sends no emails', async () => {
        assigneeRows = [{ taskId: 't-open', clientTeamMemberId: 'tm-a' }];
        const res = mockRes();
        await updatePortalTask(
            reqFor(mainClient, { params: { id: 't-open' }, body: { clientAssigneeIds: [] } }),
            res,
        );
        await flushAsync();

        expect(assigneeRows).toEqual([]);
        expect(sendClientMemberTaskAssigned).not.toHaveBeenCalled();
    });

    it('create without assignees sends no emails', async () => {
        const res = mockRes();
        await createPortalTask(reqFor(mainClient, { body: { projectId: 'p-1', title: 'No assignee' } }), res);
        await flushAsync();

        expect(res.status).toHaveBeenCalledWith(201);
        expect(sendClientMemberTaskAssigned).not.toHaveBeenCalled();
    });
});
