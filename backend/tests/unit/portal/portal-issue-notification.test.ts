import prisma from '@/prisma/client';
import { NotificationService } from '@/services/notification.service';
import { createPortalTask } from '@/controllers/portal.task.controller';
import { AutomationService } from '@/services/automation.service';
import type { PortalActor } from '@/utils/portal-access';

// PM-4 item 4: portal issue create par project managers/admins ko in-app
// Notification (+ socket emit via NotificationService) milti hai.
jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    task: { create: jest.fn() },
    projectMember: { findMany: jest.fn() },
    projectStatus: { findMany: jest.fn() },
    document: { create: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: {
        emitProjectUpdate: jest.fn(),
        handleMentions: jest.fn(),
        createNotification: jest.fn().mockResolvedValue({ id: 'n1' }),
    },
}));
jest.mock('@/services/automation.service', () => ({
    AutomationService: { evaluateRules: jest.fn().mockResolvedValue(undefined) },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: { uploadFile: jest.fn() } }));
jest.mock('@/services/email.service', () => ({ sendClientMemberTaskAssigned: jest.fn() }));

const PROJECT = {
    id: 'p1', companyId: 'co-1', clientId: 'c1', name: 'Proj', status: 'active',
    updatedAt: new Date('2026-01-01'), clientMembers: [],
};

const mainClient: PortalActor = { actorType: 'client', clientId: 'c1', companyId: 'co-1' };
const member: PortalActor = { actorType: 'client_member', clientId: 'c1', memberId: 'tm1', companyId: 'co-1' };

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const reqFor = (actor: PortalActor, overrides: any = {}) => ({
    portalActor: actor,
    clientId: actor.clientId,
    client: { id: actor.clientId, name: 'Acme', companyId: actor.companyId },
    headers: {}, params: {}, query: {}, body: {},
    ...overrides,
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.projectStatus.findMany as jest.Mock).mockResolvedValue([]);
    (NotificationService.createNotification as jest.Mock).mockResolvedValue({ id: 'n1' });
    (AutomationService.evaluateRules as jest.Mock).mockResolvedValue(undefined);
    (prisma.project.findFirst as jest.Mock).mockResolvedValue({ ...PROJECT });
    (prisma.task.create as jest.Mock).mockResolvedValue({
        id: 't1', title: 'Login broken', priority: 'high', projectId: 'p1', status: 'todo',
    });
    (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([
        { employee: { userId: 'u-mgr' } },
        { employee: { userId: 'u-admin' } },
        { employee: { userId: 'u-mgr' } }, // duplicate manager
        { employee: { userId: null } },    // bina user link
    ]);
});

describe('PM-4 item 4: portal issue -> staff notification', () => {
    it('main client issue create par managers/admins ko unique notifications (title/priority/link)', async () => {
        const res = mockRes();
        await createPortalTask(reqFor(mainClient, { body: { projectId: 'p1', title: 'Login broken', priority: 'high' } }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(prisma.projectMember.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { projectId: 'p1', role: { in: ['manager', 'admin'] } },
        }));
        expect(NotificationService.createNotification).toHaveBeenCalledTimes(2);
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            companyId: 'co-1', userId: 'u-mgr', title: 'New client issue',
            message: expect.stringContaining('Login broken'),
            link: '/projects/p1/tasks?taskId=t1',
        }));
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u-admin' }));
    });

    it('member (assigned project with canManageTasks) ke issue par bhi staff notify hota hai', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            ...PROJECT,
            clientMembers: [{ id: 'pcm1', projectId: 'p1', clientTeamMemberId: 'tm1', role: 'member', canManageTasks: true }],
        });
        const res = mockRes();
        await createPortalTask(reqFor(member, { body: { projectId: 'p1', title: 'Docs missing', priority: 'low' } }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(NotificationService.createNotification).toHaveBeenCalledTimes(2);
    });

    it('member bina canManageTasks → 403 aur koi staff notification nahi', async () => {
        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            ...PROJECT,
            clientMembers: [{ id: 'pcm1', projectId: 'p1', clientTeamMemberId: 'tm1', role: 'viewer', canManageTasks: false }],
        });
        const res = mockRes();
        await createPortalTask(reqFor(member, { body: { projectId: 'p1', title: 'Unauthorized', priority: 'low' } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(NotificationService.createNotification).not.toHaveBeenCalled();
    });

    it('koi manager/admin na ho to koi notification nahi', async () => {
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([]);
        const res = mockRes();
        await createPortalTask(reqFor(mainClient, { body: { projectId: 'p1', title: 'Issue' } }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        expect(NotificationService.createNotification).not.toHaveBeenCalled();
    });
});
