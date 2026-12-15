import prisma from '@/prisma/client';
import { getProjectCalendarFeed } from '@/controllers/project.controller';

// iCal feed: GET /api/projects/:id/calendar.ics
// VCALENDAR shape, TEXT escaping, 75-octet folding, CRLF, company scope, done exclusion.

jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    projectStatus: { findMany: jest.fn() },
    task: { findMany: jest.fn() },
    milestone: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/utils/role-validation', () => ({ userIsPlatformAdmin: jest.fn().mockReturnValue(false) }));

const projectFindFirst = prisma.project.findFirst as jest.Mock;
const projectStatusFindMany = prisma.projectStatus.findMany as jest.Mock;
const taskFindMany = prisma.task.findMany as jest.Mock;
const milestoneFindMany = prisma.milestone.findMany as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    return res;
};

const req = (params: any = {}) => ({
    params,
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
} as any);

const bodyOf = (res: any): string => (res.send as jest.Mock).mock.calls[0][0];

const ORIGINAL_FRONTEND_URL = process.env.FRONTEND_URL;

beforeEach(() => {
    process.env.FRONTEND_URL = 'https://erp.applizor.test';
    projectFindFirst.mockResolvedValue({ id: 'p1', name: 'Alpha', companyId: 'comp-1' });
    projectStatusFindMany.mockResolvedValue([
        { key: 'todo', category: 'todo' },
        { key: 'shipped', category: 'done' },
    ]);
    taskFindMany.mockResolvedValue([]);
    milestoneFindMany.mockResolvedValue([]);
});

afterAll(() => {
    if (ORIGINAL_FRONTEND_URL === undefined) {
        delete process.env.FRONTEND_URL;
    } else {
        process.env.FRONTEND_URL = ORIGINAL_FRONTEND_URL;
    }
});

describe('GET /api/projects/:id/calendar.ics', () => {
    it('valid ICS shape deta hai (VCALENDAR props + task/milestone VEVENT)', async () => {
        taskFindMany.mockResolvedValue([
            { id: 't1', title: 'Design review', status: 'todo', dueDate: new Date('2026-02-01T00:00:00.000Z') },
        ]);
        milestoneFindMany.mockResolvedValue([
            { id: 'm1', title: 'Launch', status: 'pending', dueDate: new Date('2026-03-01T00:00:00.000Z') },
        ]);

        const res = mockRes();
        await getProjectCalendarFeed(req({ id: 'p1' }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/calendar; charset=utf-8');
        const body = bodyOf(res);
        expect(body.startsWith('BEGIN:VCALENDAR\r\n')).toBe(true);
        expect(body.endsWith('END:VCALENDAR\r\n')).toBe(true);
        expect(body).toContain('PRODID:-//Applizor//ERP//EN');
        expect(body).toContain('VERSION:2.0');
        expect(body).toContain('CALSCALE:GREGORIAN');
        expect(body).toContain('X-WR-CALNAME:Alpha');

        expect(body).toContain('BEGIN:VEVENT');
        expect(body).toContain('UID:task-t1@applizor');
        expect(body).toContain('DTSTART;VALUE=DATE:20260201');
        expect(body).toContain('DTEND;VALUE=DATE:20260202');
        expect(body).toContain('SUMMARY:[Alpha] Design review');
        expect(body).toContain('DESCRIPTION:https://erp.applizor.test/projects/p1');
        expect(body).toContain('STATUS:CONFIRMED');
        expect(body).toMatch(/DTSTAMP:\d{8}T\d{6}Z/);

        expect(body).toContain('UID:milestone-m1@applizor');
        expect(body).toContain('SUMMARY:[Alpha] Launch');
        expect(body).toContain('DTSTART;VALUE=DATE:20260301');

        // CRLF hi line ending hai (bare LF nahi).
        expect(body.replace(/\r\n/g, '')).not.toContain('\n');
    });

    it('done tasks (done category + legacy done) aur completed milestone exclude hote hain', async () => {
        taskFindMany.mockResolvedValue([
            { id: 't-active', title: 'Active', status: 'todo', dueDate: new Date('2026-02-01T00:00:00.000Z') },
            { id: 't-custom-done', title: 'Shipped', status: 'shipped', dueDate: new Date('2026-02-02T00:00:00.000Z') },
            { id: 't-legacy-done', title: 'Legacy', status: 'done', dueDate: new Date('2026-02-03T00:00:00.000Z') },
            { id: 't-no-due', title: 'No due date', status: 'todo', dueDate: null },
        ]);
        milestoneFindMany.mockResolvedValue([
            { id: 'm-done', title: 'Done milestone', status: 'completed', dueDate: new Date('2026-03-01T00:00:00.000Z') },
        ]);

        const res = mockRes();
        await getProjectCalendarFeed(req({ id: 'p1' }), res);
        const body = bodyOf(res);

        expect(body).toContain('UID:task-t-active@applizor');
        expect(body).not.toContain('UID:task-t-custom-done@applizor');
        expect(body).not.toContain('UID:task-t-legacy-done@applizor');
        expect(body).not.toContain('UID:task-t-no-due@applizor');
        expect(body).not.toContain('UID:milestone-m-done@applizor');
    });

    it('TEXT escaping (backslash, comma, semicolon, newline) aur 75-octet folding', async () => {
        projectFindFirst.mockResolvedValue({ id: 'p1', name: 'Alpha, Inc; R&D', companyId: 'comp-1' });
        const longTitle = 'Fix login, logout; retry\nnow ' + 'é'.repeat(80);
        taskFindMany.mockResolvedValue([
            { id: 't1', title: longTitle, status: 'todo', dueDate: new Date('2026-02-01T00:00:00.000Z') },
        ]);

        const res = mockRes();
        await getProjectCalendarFeed(req({ id: 'p1' }), res);
        const body = bodyOf(res);

        // Escaped TEXT: \ , ; newline -> \n (literal).
        expect(body).toContain('X-WR-CALNAME:Alpha\\, Inc\\; R&D');
        const expectedSummary = 'SUMMARY:[Alpha\\, Inc\\; R&D] Fix login\\, logout\\; retry\\nnow ' + 'é'.repeat(80);

        // Har physical line 75 octets se choti, aur folding ke baad content wapas milta hai.
        const lines = body.split('\r\n');
        for (const line of lines) {
            expect(Buffer.byteLength(line, 'utf8')).toBeLessThanOrEqual(75);
            expect(line).not.toContain('\uFFFD');
        }
        const unfolded = body.replace(/\r\n /g, '');
        expect(unfolded).toContain(expectedSummary);
    });

    it('foreign/unknown project par 404 deta hai', async () => {
        projectFindFirst.mockResolvedValue(null);

        const res = mockRes();
        await getProjectCalendarFeed(req({ id: 'p-foreign' }), res);

        expect(projectFindFirst).toHaveBeenCalledWith({ where: { id: 'p-foreign', companyId: 'comp-1' } });
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Project not found' });
        expect(res.send).not.toHaveBeenCalled();
    });
});
