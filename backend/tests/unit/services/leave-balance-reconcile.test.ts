import { reconcileLeaveBalancesForEmployee } from '@/services/leave-balance.service';

// HRMS item 8: dept/position transfer par purane type ke balances reconcile hote hain
// (naye applicable types seed, stale retire).
describe('reconcileLeaveBalancesForEmployee (HRMS item 8)', () => {
    const makeTx = (overrides: Record<string, any> = {}) => ({
        leaveType: {
            findMany: jest.fn().mockResolvedValue([
                { id: 'lt-global', departmentIds: [], positionIds: [], days: 12 },
                { id: 'lt-old', departmentIds: ['d-old'], positionIds: [], days: 10 },
                { id: 'lt-new', departmentIds: ['d-new'], positionIds: [], days: 15 },
            ]),
        },
        employeeLeaveBalance: {
            findMany: jest.fn().mockResolvedValue([
                { id: 'bal-old-unused', leaveTypeId: 'lt-old', year: 2026, allocated: 10, carriedOver: 2, used: 0 },
                { id: 'bal-old-used', leaveTypeId: 'lt-old', year: 2025, allocated: 10, carriedOver: 0, used: 4 },
            ]),
            findUnique: jest.fn().mockResolvedValue({ id: 'existing' }),
            delete: jest.fn(),
            update: jest.fn(),
        },
        employee: { findUnique: jest.fn().mockResolvedValue({ dateOfJoining: new Date(2024, 0, 1), probationEndDate: null }) },
        ...overrides,
    });

    it('stale types retire: unused delete, used ka allocation zero', async () => {
        const tx = makeTx();
        await reconcileLeaveBalancesForEmployee(tx, { id: 'emp-1', departmentId: 'd-new', positionId: null }, 2026);

        expect(tx.employeeLeaveBalance.delete).toHaveBeenCalledWith({ where: { id: 'bal-old-unused' } });
        expect(tx.employeeLeaveBalance.update).toHaveBeenCalledWith({
            where: { id: 'bal-old-used' },
            data: { allocated: 0, carriedOver: 0 },
        });
    });

    it('naye applicable types ke liye current year seed hota hai', async () => {
        const tx = makeTx();
        await reconcileLeaveBalancesForEmployee(tx, { id: 'emp-1', departmentId: 'd-new', positionId: null }, 2026);

        const seededTypeIds = tx.employeeLeaveBalance.findUnique.mock.calls.map((c: any[]) => c[0].where.employeeId_leaveTypeId_year.leaveTypeId);
        expect(seededTypeIds).toEqual(expect.arrayContaining(['lt-global', 'lt-new']));
        expect(seededTypeIds).not.toContain('lt-old');
    });
});
