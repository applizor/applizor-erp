import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { NotificationService } from '@/services/notification.service';
import { sendEmail } from '@/services/email.service';
import { submitTimesheets, exportTimesheetsCsv } from '@/controllers/timesheet.controller';
import { CSV_BOM, stripCsvBom } from '@/utils/csv';

// P3b (audit P3 items 30 + MEDIUM "no approver notification on timesheet submit"):
// timesheet CSV export + approver in-app/email notification on submission.
jest.mock('@/prisma/client', () => ({
    timesheet: { findMany: jest.fn(), updateMany: jest.fn() },
    projectMember: { findMany: jest.fn() },
    project: { findMany: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { createNotification: jest.fn().mockResolvedValue({ id: 'n1' }), emitProjectUpdate: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn().mockResolvedValue(undefined) }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    return res;
};

const req = (params: any = {}, query: any = {}, body: any = {}) => ({
    params, query, body,
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1', firstName: 'Sub', lastName: 'Mitter' }, roles: [] },
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (NotificationService.createNotification as jest.Mock).mockResolvedValue({ id: 'n1' });
    (sendEmail as jest.Mock).mockResolvedValue(undefined);
});

describe('P3b item 4: approver notification on timesheet submission', () => {
    it('project managers/admins ko in-app notification + email milta hai (dedupe, bina userId wale skip)', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([
            { id: 'ts1', projectId: 'p1' },
            { id: 'ts2', projectId: 'p1' },
        ]);
        (prisma.timesheet.updateMany as jest.Mock).mockResolvedValue({ count: 2 });
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([
            { projectId: 'p1', employee: { userId: 'm1', email: 'm1@x.com', firstName: 'M', lastName: 'One' } },
            { projectId: 'p1', employee: { userId: 'm1', email: 'm1@x.com', firstName: 'M', lastName: 'One' } },
            { projectId: 'p1', employee: { userId: null, email: 'no-user@x.com', firstName: 'N', lastName: 'U' } },
        ]);
        (prisma.project.findMany as jest.Mock).mockResolvedValue([{ id: 'p1', name: 'Alpha' }]);

        const res = mockRes();
        await submitTimesheets(req({}, {}, { ids: ['ts1', 'ts2'] }), res);

        expect(res.json).toHaveBeenCalledWith({ message: 'Timesheets submitted successfully', count: 2 });
        expect(NotificationService.createNotification).toHaveBeenCalledTimes(1);
        expect(NotificationService.createNotification).toHaveBeenCalledWith(expect.objectContaining({
            companyId: 'comp-1',
            userId: 'm1',
            link: '/projects/p1/timesheets',
        }));
        expect(sendEmail).toHaveBeenCalledTimes(1);
        expect(sendEmail).toHaveBeenCalledWith(
            'm1@x.com',
            expect.any(String),
            expect.stringContaining('Alpha'),
            [],
            undefined, undefined, undefined, true,
            'comp-1',
            'projects',
        );
    });

    it('email HTML me user-supplied names escape hote hain (XSS)', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([{ id: 'ts1', projectId: 'p1' }]);
        (prisma.timesheet.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
        (prisma.projectMember.findMany as jest.Mock).mockResolvedValue([
            {
                projectId: 'p1',
                employee: { userId: 'm1', email: 'm1@x.com', firstName: '<script>alert(1)</script>', lastName: 'M' },
            },
        ]);
        (prisma.project.findMany as jest.Mock).mockResolvedValue([{ id: 'p1', name: '<script>evil</script>' }]);

        const request = req({}, {}, { ids: ['ts1'] });
        (request.user as any).employee = { id: 'emp-1', firstName: '<script>sub</script>', lastName: 'Mitter' };

        const res = mockRes();
        await submitTimesheets(request, res);

        const html = (sendEmail as jest.Mock).mock.calls[0][2] as string;
        expect(html).toContain('&lt;script&gt;evil&lt;/script&gt;');
        expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(html).toContain('&lt;script&gt;sub&lt;/script&gt;');
        expect(html).not.toContain('<script>');
    });

    it('notification/email failure request ko fail nahi karta', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([{ id: 'ts1', projectId: 'p1' }]);
        (prisma.timesheet.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
        (prisma.projectMember.findMany as jest.Mock).mockRejectedValue(new Error('db down'));
        (sendEmail as jest.Mock).mockRejectedValue(new Error('smtp down'));

        const res = mockRes();
        await submitTimesheets(req({}, {}, { ids: ['ts1'] }), res);

        expect(res.status).not.toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ message: 'Timesheets submitted successfully', count: 1 });
    });

    it('koi entry submit na ho to koi notification nahi', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.timesheet.updateMany as jest.Mock).mockResolvedValue({ count: 0 });

        const res = mockRes();
        await submitTimesheets(req({}, {}, { ids: ['ts1'] }), res);

        expect(prisma.projectMember.findMany).not.toHaveBeenCalled();
        expect(NotificationService.createNotification).not.toHaveBeenCalled();
    });
});

describe('P3b item 30: timesheet CSV export', () => {
    it('scope-filtered rows export karta hai aur status filter lagata hai', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue([
            {
                id: 'ts1', date: new Date('2026-01-02T00:00:00Z'), hours: 8, status: 'approved', isBillable: true,
                project: { name: 'Alpha' }, task: { title: 'Dev' },
                employee: { firstName: 'Asha', lastName: 'Verma', email: 'a@x.com' },
            },
        ]);

        const res = mockRes();
        await exportTimesheetsCsv(req({}, { status: 'approved' }), res);

        expect(prisma.timesheet.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'comp-1', status: 'approved' }),
        }));
        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv.startsWith(CSV_BOM)).toBe(true);
        const body = stripCsvBom(csv);
        expect(body.split(/\r?\n/)[0]).toBe('id,date,employee,email,project,task,hours,billable,status');
        expect(body).toContain('ts1,2026-01-02,Asha Verma,a@x.com,Alpha,Dev,8,true,approved');
    });

    it('5000 cap hit hone par X-Export-Truncated header set hota hai', async () => {
        (prisma.timesheet.findMany as jest.Mock).mockResolvedValue(
            Array.from({ length: 5000 }, (_, i) => ({
                id: `ts${i}`, date: new Date('2026-01-02T00:00:00Z'), hours: 1, status: 'approved',
                isBillable: false, project: null, task: null, employee: null,
            })),
        );

        const res = mockRes();
        await exportTimesheetsCsv(req({}, {}), res);

        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
    });

    it('read permission na ho to 403 deta hai', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();
        await exportTimesheetsCsv(req({}, {}), res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.timesheet.findMany).not.toHaveBeenCalled();
    });
});
