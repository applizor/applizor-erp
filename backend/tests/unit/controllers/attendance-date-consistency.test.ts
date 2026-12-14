import prisma from '@/prisma/client';
import { deleteAttendance } from '@/controllers/attendance.controller';
import { PermissionService } from '@/services/permission.service';

// QA fix 4: @db.Date column company-TZ calendar date par consistent (server-local nahi).
jest.mock('@/prisma/client', () => ({
    employee: { findFirst: jest.fn() },
    attendance: { delete: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (query: any) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    query,
}) as any;

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1', company: { timezone: 'Asia/Kolkata' } });
    (prisma.attendance.delete as jest.Mock).mockResolvedValue({ id: 'att-1' });
});

describe('deleteAttendance date normalization (QA fix 4)', () => {
    it('plain YYYY-MM-DD seedha calendar date (UTC-midnight) banata hai', async () => {
        const res = mockRes();
        await deleteAttendance(req({ employeeId: 'emp-1', date: '2026-01-05' }), res);

        expect(prisma.attendance.delete).toHaveBeenCalledWith({
            where: { employeeId_date: { employeeId: 'emp-1', date: new Date('2026-01-05T00:00:00.000Z') } },
        });
        expect(res.json).toHaveBeenCalled();
    });

    it('full timestamp company timezone me convert hota hai (IST 20:00Z = agla din)', async () => {
        const res = mockRes();
        await deleteAttendance(req({ employeeId: 'emp-1', date: '2026-01-05T20:00:00Z' }), res);

        expect(prisma.attendance.delete).toHaveBeenCalledWith({
            where: { employeeId_date: { employeeId: 'emp-1', date: new Date('2026-01-06T00:00:00.000Z') } },
        });
    });
});
