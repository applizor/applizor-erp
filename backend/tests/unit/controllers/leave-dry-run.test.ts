import prisma from '@/prisma/client';
import { calculateLeaveDaysValue } from '@/controllers/leave.controller';

// Item 3: dry-run preview aur asal charge ek hi helper se — durationType + includeNonWorkingDays respect.

jest.mock('@/prisma/client', () => ({
    employee: { findUnique: jest.fn() },
    leaveType: { findUnique: jest.fn() },
    holiday: { findMany: jest.fn() },
    shift: { findUnique: jest.fn() },
    shiftRoster: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({
    notifyLeaveRequested: jest.fn(),
    notifyLeaveStatusUpdate: jest.fn(),
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
        id: 'emp1', companyId: 'comp-1', shiftId: null,
    });
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.shift.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.shiftRoster.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ offDays: 'Saturday, Sunday' });
});

describe('calculateLeaveDaysValue (dry run)', () => {
    it('includeNonWorkingDays policy ko respect karta hai (weekend-only range preview)', async () => {
        (prisma.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', name: 'Casual', days: 12, sandwichRule: false,
            policySettings: { includeNonWorkingDays: true },
        });

        const res = mockRes();
        await calculateLeaveDaysValue({
            userId: 'u1',
            user: { companyId: 'comp-1', roles: [] },
            body: { leaveTypeId: 'lt1', startDate: '2026-06-06', endDate: '2026-06-07' }, // Sat-Sun
        } as any, res);

        expect(res.status).not.toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ days: 2 }));
    });

    it('half-day multi-day range par 400 (dry run bhi asal charge jaisa validate karta hai)', async () => {
        (prisma.leaveType.findUnique as jest.Mock).mockResolvedValue({
            id: 'lt1', name: 'Casual', days: 12, sandwichRule: false, policySettings: {},
        });

        const res = mockRes();
        await calculateLeaveDaysValue({
            userId: 'u1',
            user: { companyId: 'comp-1', roles: [] },
            body: { leaveTypeId: 'lt1', startDate: '2026-06-01', endDate: '2026-06-02', durationType: 'first_half' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
    });
});
