import axios from 'axios';
import prisma from '@/prisma/client';
import { getMicrosoftGraphToken } from '@/services/graph-token.service';
import { graphDelete, graphPatch, graphPost } from '@/services/graph.client';
import { CALENDAR_SYNC_BATCH_SIZE, syncProjectCalendar } from '@/services/calendar.service';
import { syncProjectCalendarEvents } from '@/controllers/project.controller';

// Wave 3A (Microsoft 365): Outlook Calendar sync for project tasks + milestones.
// prisma / graph token / graph client mocked. Idempotent: create once, patch after.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        project: { findFirst: jest.fn() },
        task: { findMany: jest.fn(), update: jest.fn() },
        milestone: { findMany: jest.fn(), update: jest.fn() },
        employee: { findUnique: jest.fn() },
        projectMember: { findFirst: jest.fn() },
    },
}));
jest.mock('@/services/graph-token.service', () => ({
    getMicrosoftGraphToken: jest.fn(),
    MICROSOFT_NOT_CONNECTED_MESSAGE: 'Microsoft 365 is not connected for this company',
}));
jest.mock('@/services/graph.client', () => {
    const actual = jest.requireActual('@/services/graph.client');
    return {
        ...actual,
        graphPost: jest.fn(),
        graphPatch: jest.fn(),
        graphDelete: jest.fn(),
    };
});
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/notification.service', () => ({ NotificationService: { emitProjectUpdate: jest.fn() } }));
jest.mock('axios');

const { PermissionService } = jest.requireMock('@/services/permission.service');

const projectFindFirst = prisma.project.findFirst as jest.Mock;
const taskFindMany = prisma.task.findMany as jest.Mock;
const taskUpdate = prisma.task.update as jest.Mock;
const milestoneFindMany = prisma.milestone.findMany as jest.Mock;
const milestoneUpdate = prisma.milestone.update as jest.Mock;
const mockedGraphToken = getMicrosoftGraphToken as jest.Mock;
const mockedGraphPost = graphPost as jest.Mock;
const mockedGraphPatch = graphPatch as jest.Mock;
const mockedGraphDelete = graphDelete as jest.Mock;
const mockedAxiosRequest = axios.request as jest.Mock;

const NOT_CONNECTED = 'Microsoft 365 is not connected for this company';
const PROJECT = { id: 'p1', name: 'Apollo ERP' };
const DUE = new Date('2026-12-20T15:30:00.000Z');

/**
 * Active queries (dueDate wale, not done) me `outlookEventId` filter nahi hota;
 * stale queries (delete ke liye) me hota hai.
 */
const mockCalendarData = (data: {
    activeTasks?: any[];
    staleTasks?: any[];
    activeMilestones?: any[];
    staleMilestones?: any[];
}) => {
    taskFindMany.mockImplementation((args: any) =>
        Promise.resolve(args?.where?.outlookEventId ? data.staleTasks ?? [] : data.activeTasks ?? [])
    );
    milestoneFindMany.mockImplementation((args: any) =>
        Promise.resolve(args?.where?.outlookEventId ? data.staleMilestones ?? [] : data.activeMilestones ?? [])
    );
};

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    projectFindFirst.mockResolvedValue({ ...PROJECT });
    mockedGraphToken.mockResolvedValue('graph-token');
    taskUpdate.mockResolvedValue({});
    milestoneUpdate.mockResolvedValue({});
    mockedGraphPost.mockResolvedValue({ id: 'evt-new' });
    mockedGraphPatch.mockResolvedValue({ id: 'evt-existing' });
    mockedGraphDelete.mockResolvedValue(undefined);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    mockCalendarData({});
});

describe('syncProjectCalendar', () => {
    it('naya task event create karta hai aur outlookEventId persist karta hai', async () => {
        mockCalendarData({ activeTasks: [{ id: 't1', title: 'Design review', dueDate: DUE, outlookEventId: null }] });

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(projectFindFirst).toHaveBeenCalledWith({
            where: { id: 'p1', companyId: 'comp-1' },
            select: { id: true, name: true },
        });
        expect(mockedGraphToken).toHaveBeenCalledWith('comp-1');
        expect(mockedGraphPost).toHaveBeenCalledWith('/me/events', 'graph-token', {
            subject: '[Apollo ERP] Design review',
            bodyPreview: expect.stringContaining('/projects/p1'),
            isAllDay: true,
            start: { dateTime: '2026-12-20T00:00:00', timeZone: 'UTC' },
            end: { dateTime: '2026-12-21T00:00:00', timeZone: 'UTC' },
            categories: ['Applizor'],
        });
        expect(mockedGraphPatch).not.toHaveBeenCalled();
        expect(taskUpdate).toHaveBeenCalledWith({ where: { id: 't1' }, data: { outlookEventId: 'evt-new' } });
        expect(summary).toEqual({ synced: 1, updated: 0, removed: 0, failed: 0 });
    });

    it('milestone event create karta hai aur milestone.outlookEventId persist karta hai', async () => {
        mockCalendarData({
            activeMilestones: [{ id: 'm1', title: 'Go live', dueDate: DUE, outlookEventId: null }],
        });

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(mockedGraphPost).toHaveBeenCalledWith(
            '/me/events',
            'graph-token',
            expect.objectContaining({ subject: '[Apollo ERP] Go live' })
        );
        expect(milestoneUpdate).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { outlookEventId: 'evt-new' } });
        expect(summary).toEqual({ synced: 1, updated: 0, removed: 0, failed: 0 });
    });

    it('existing outlookEventId ho to create nahi, patch hota hai (idempotent)', async () => {
        mockCalendarData({
            activeTasks: [{ id: 't1', title: 'Design review', dueDate: DUE, outlookEventId: 'evt-1' }],
        });

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(mockedGraphPatch).toHaveBeenCalledWith(
            '/me/events/evt-1',
            'graph-token',
            expect.objectContaining({ subject: '[Apollo ERP] Design review' })
        );
        expect(mockedGraphPost).not.toHaveBeenCalled();
        expect(taskUpdate).not.toHaveBeenCalled();
        expect(summary).toEqual({ synced: 0, updated: 1, removed: 0, failed: 0 });
    });

    it('done task ka event delete karta hai aur outlookEventId null karta hai', async () => {
        mockCalendarData({ staleTasks: [{ id: 't1', title: 'Old task', dueDate: DUE, outlookEventId: 'evt-9' }] });

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(mockedGraphDelete).toHaveBeenCalledWith('/me/events/evt-9', 'graph-token');
        expect(taskUpdate).toHaveBeenCalledWith({ where: { id: 't1' }, data: { outlookEventId: null } });
        expect(mockedGraphPost).not.toHaveBeenCalled();
        expect(summary).toEqual({ synced: 0, updated: 0, removed: 1, failed: 0 });
    });

    it('dueDate hat gaya ho to bhi event delete hota hai; Graph 404 par bhi id clear hota hai', async () => {
        mockCalendarData({
            staleMilestones: [{ id: 'm1', title: 'Old milestone', dueDate: null, outlookEventId: 'evt-10' }],
        });
        mockedGraphDelete.mockRejectedValue(Object.assign(new Error('Event not found'), { status: 404 }));

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(milestoneUpdate).toHaveBeenCalledWith({ where: { id: 'm1' }, data: { outlookEventId: null } });
        expect(summary).toEqual({ synced: 0, updated: 0, removed: 1, failed: 0 });
    });

    it('delete fail (404 ke alawa) ho to id clear nahi hota aur failed count hota hai', async () => {
        mockCalendarData({ staleTasks: [{ id: 't1', title: 'Old task', dueDate: DUE, outlookEventId: 'evt-9' }] });
        mockedGraphDelete.mockRejectedValue(Object.assign(new Error('Graph down'), { status: 503 }));

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(taskUpdate).not.toHaveBeenCalled();
        expect(summary).toEqual({ synced: 0, updated: 0, removed: 0, failed: 1 });
    });

    it('Graph connected na ho to 400 status wala clear error deta hai', async () => {
        mockedGraphToken.mockRejectedValue(new Error(NOT_CONNECTED));

        await expect(syncProjectCalendar('p1', 'comp-1')).rejects.toMatchObject({
            message: NOT_CONNECTED,
            status: 400,
        });
        expect(mockedGraphPost).not.toHaveBeenCalled();
    });

    it('dusri company ka project 404 deta hai aur Graph token nahi maangta', async () => {
        projectFindFirst.mockResolvedValue(null);

        await expect(syncProjectCalendar('p-foreign', 'comp-1')).rejects.toMatchObject({
            message: 'Project not found',
            status: 404,
        });
        expect(mockedGraphToken).not.toHaveBeenCalled();
    });

    it('partial failures summary me failed count hota hai, baaki items sync hote hain', async () => {
        mockCalendarData({
            activeTasks: [
                { id: 't1', title: 'OK', dueDate: DUE, outlookEventId: null },
                { id: 't2', title: 'Fail', dueDate: DUE, outlookEventId: null },
            ],
        });
        mockedGraphPost.mockResolvedValueOnce({ id: 'evt-ok' }).mockRejectedValueOnce(new Error('Graph boom'));

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(summary).toEqual({ synced: 1, updated: 0, removed: 0, failed: 1 });
        expect(taskUpdate).toHaveBeenCalledTimes(1);
        expect(taskUpdate).toHaveBeenCalledWith({ where: { id: 't1' }, data: { outlookEventId: 'evt-ok' } });
    });

    it('batched save: ek saath max batch-size Graph calls', async () => {
        mockCalendarData({
            activeTasks: Array.from({ length: 6 }, (_, i) => ({
                id: `t${i}`,
                title: `Task ${i}`,
                dueDate: DUE,
                outlookEventId: null,
            })),
        });
        let inFlight = 0;
        let maxInFlight = 0;
        let created = 0;
        mockedGraphPost.mockImplementation(() => {
            inFlight += 1;
            maxInFlight = Math.max(maxInFlight, inFlight);
            created += 1;
            return Promise.resolve({ id: `evt-${created}` }).finally(() => {
                inFlight -= 1;
            });
        });

        const summary = await syncProjectCalendar('p1', 'comp-1');

        expect(summary.synced).toBe(6);
        expect(mockedGraphPost).toHaveBeenCalledTimes(6);
        expect(maxInFlight).toBe(CALENDAR_SYNC_BATCH_SIZE);
    });
});

describe('graph.client calendar methods', () => {
    it('graphPatch PATCH request /me/events/{id} par bhejta hai', async () => {
        const { graphPatch: realPatch } = jest.requireActual('@/services/graph.client');
        mockedAxiosRequest.mockResolvedValue({ data: { id: 'evt-1' } });

        await realPatch('/me/events/evt-1', 'token', { subject: 'x' });

        expect(mockedAxiosRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'PATCH',
                url: 'https://graph.microsoft.com/v1.0/me/events/evt-1',
                data: { subject: 'x' },
                headers: expect.objectContaining({ Authorization: 'Bearer token' }),
                timeout: 15000,
            })
        );
    });

    it('graphDelete DELETE request /me/events/{id} par bhejta hai', async () => {
        const { graphDelete: realDelete } = jest.requireActual('@/services/graph.client');
        mockedAxiosRequest.mockResolvedValue({ data: '' });

        await realDelete('/me/events/evt-1', 'token');

        expect(mockedAxiosRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'DELETE',
                url: 'https://graph.microsoft.com/v1.0/me/events/evt-1',
                headers: expect.objectContaining({ Authorization: 'Bearer token' }),
            })
        );
    });
});

describe('POST /api/projects/:id/calendar/sync handler', () => {
    const reqFor = (id: string) =>
        ({
            params: { id },
            user: { id: 'u1', companyId: 'comp-1', roles: [], employee: { id: 'emp-1' } },
        }) as any;

    it('foreign project par 404 deta hai', async () => {
        projectFindFirst.mockResolvedValue(null);
        const res = mockRes();

        await syncProjectCalendarEvents(reqFor('p-foreign'), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Project not found' });
    });

    it('Graph not connected par 400 clean message deta hai', async () => {
        mockedGraphToken.mockRejectedValue(new Error(NOT_CONNECTED));
        const res = mockRes();

        await syncProjectCalendarEvents(reqFor('p1'), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: NOT_CONNECTED });
    });

    it('sync summary json me return karta hai', async () => {
        mockCalendarData({ activeTasks: [{ id: 't1', title: 'Design review', dueDate: DUE, outlookEventId: null }] });
        const res = mockRes();

        await syncProjectCalendarEvents(reqFor('p1'), res);

        expect(res.json).toHaveBeenCalledWith({ synced: 1, updated: 0, removed: 0, failed: 0 });
    });
});
