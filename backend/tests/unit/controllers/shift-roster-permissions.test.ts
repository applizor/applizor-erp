import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getRoster, updateRoster, uploadRosterCSV, syncPreviousWeek } from '@/controllers/shift-roster.controller';

// PM-5b item 4: shift-roster ke har handler par ShiftRoster read/update permission
// + company scope + manager guard (non-global scope sirf apni department/self).

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        shiftRoster: { findMany: jest.fn(), upsert: jest.fn(), deleteMany: jest.fn() },
        leaveRequest: { findMany: jest.fn() },
        employee: { count: jest.fn(), findUnique: jest.fn(), findMany: jest.fn() },
        shift: { count: jest.fn(), findMany: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

jest.mock('@/services/roster-validator.service', () => ({
    RosterValidatorService: { validateAssignments: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (overrides: any = {}) => ({
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    userId: 'user-1',
    query: { startDate: '2026-12-01', endDate: '2026-12-31' },
    body: {},
    params: {},
    headers: {},
    ...overrides,
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: true, added: true });
    (prisma.shiftRoster.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employee.count as jest.Mock).mockResolvedValue(1);
    (prisma.employee.findUnique as jest.Mock).mockResolvedValue({ id: 'emp-1', departmentId: 'dept-1' });
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.shift.count as jest.Mock).mockResolvedValue(1);
    (prisma.$transaction as jest.Mock).mockResolvedValue([]);
});

describe('shift roster permissions + scope (PM-5b item 4)', () => {
    it('getRoster: ShiftRoster read permission na ho to 403, koi query nahi', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = mockRes();
        await getRoster(req(), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.shiftRoster.findMany).not.toHaveBeenCalled();
    });

    it('getRoster: leave entries bhi company-scoped hoti hain', async () => {
        const res = mockRes();
        await getRoster(req(), res);

        expect(prisma.leaveRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                employee: expect.objectContaining({ companyId: 'comp-1' }),
            }),
        }));
    });

    it('getRoster: non-global scope manager sirf apni department/self dekhta hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });

        const res = mockRes();
        await getRoster(req(), res);

        const where = (prisma.shiftRoster.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.employee.companyId).toBe('comp-1');
        expect(where.employee.OR).toEqual(expect.arrayContaining([
            { id: 'emp-1' },
            { departmentId: 'dept-1' },
        ]));
    });

    it('updateRoster: ShiftRoster update permission na ho to 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = mockRes();
        await updateRoster(req({ body: { assignments: [{ employeeId: 'emp-1', shiftId: 'shift-1', date: '2026-12-01' }] } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('updateRoster: foreign company ka employee 404 (existence leak nahi)', async () => {
        (prisma.employee.count as jest.Mock).mockResolvedValue(0);

        const res = mockRes();
        await updateRoster(req({ body: { assignments: [{ employeeId: 'emp-foreign', shiftId: 'shift-1', date: '2026-12-01' }] } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('updateRoster: non-manager dusri department ka roster modify nahi kar sakta (403)', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });
        (prisma.employee.count as jest.Mock)
            .mockResolvedValueOnce(1)  // company check pass
            .mockResolvedValueOnce(0); // department guard fail

        const res = mockRes();
        await updateRoster(req({ body: { assignments: [{ employeeId: 'emp-other', shiftId: 'shift-1', date: '2026-12-01' }] } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('uploadRosterCSV: permission pehle check hoti hai (file ke bina bhi 403)', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = mockRes();
        await uploadRosterCSV(req(), res);

        expect(res.status).toHaveBeenCalledWith(403);
    });

    it('syncPreviousWeek: update permission na ho to 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = mockRes();
        await syncPreviousWeek(req({ body: { currentStartDate: '2026-12-01', currentEndDate: '2026-12-07' } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
    });
});
