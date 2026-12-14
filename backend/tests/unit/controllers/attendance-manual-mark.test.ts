import prisma from '@/prisma/client';
import { manualMarkAttendance } from '@/controllers/attendance.controller';
import { PermissionService } from '@/services/permission.service';
import { logAction } from '@/services/audit.service';

// HRMS item 4: manual marking — scope-filtered employees, status whitelist,
// IST date normalize (Company.timezone), audit log.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    employee: { count: jest.fn() },
    attendance: { upsert: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn().mockReturnValue(true),
        getScopedWhereClause: jest.fn(),
    },
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (assignments: any[]) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body: { assignments },
    headers: {},
}) as any;

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ timezone: 'Asia/Kolkata' });
    (prisma.employee.count as jest.Mock).mockResolvedValue(1);
    (prisma.attendance.upsert as jest.Mock).mockResolvedValue({ id: 'att-1' });
    (prisma as any).$transaction.mockResolvedValue([{ id: 'att-1' }]);
});

describe('manualMarkAttendance (HRMS item 4)', () => {
    it('invalid status → 400, koi write nahi', async () => {
        const res = mockRes();
        await manualMarkAttendance(req([{ employeeId: 'emp-1', date: '2026-01-05', status: 'bogus' }]), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.attendance.upsert).not.toHaveBeenCalled();
        expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('scope ke bahar employee → 403', async () => {
        (prisma.employee.count as jest.Mock).mockResolvedValue(0);

        const res = mockRes();
        await manualMarkAttendance(req([{ employeeId: 'emp-other', date: '2026-01-05', status: 'present' }]), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect((prisma as any).$transaction).not.toHaveBeenCalled();
    });

    it('IST date normalize + audit log', async () => {
        const res = mockRes();
        await manualMarkAttendance(req([{ employeeId: 'emp-1', date: '2026-01-05', status: 'present' }]), res);

        expect(prisma.attendance.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                employeeId_date: {
                    employeeId: 'emp-1',
                    date: new Date('2026-01-05T00:00:00.000Z'), // 2026-01-05 (IST calendar din, @db.Date)
                },
            },
        }));
        expect(logAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            module: 'HRMS',
            entityType: 'Attendance',
        }));
        expect(res.json).toHaveBeenCalled();
    });
});
