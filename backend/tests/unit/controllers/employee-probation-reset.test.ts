import prisma from '@/prisma/client';
import { updateEmployee } from '@/controllers/employee.controller';

// Item 6: probationEndDate future me set/re-set ho to probationProcessed reset
// (warna confirmation bonus kabhi dobara fire nahi hota).

const mockTx: any = {
    employee: { update: jest.fn() },
    user: { findUnique: jest.fn(), update: jest.fn() },
    userRole: { deleteMany: jest.fn(), create: jest.fn() },
};

jest.mock('@/prisma/client', () => ({
    employee: { findFirst: jest.fn() },
    role: { findUnique: jest.fn() },
    department: { findUnique: jest.fn() },
    position: { findUnique: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn() } }));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const existingEmployee = {
    id: 'emp1', companyId: 'comp-1', userId: null,
    firstName: 'A', lastName: 'B', email: 'a@x.com',
    probationEndDate: null, probationProcessed: true,
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue(existingEmployee);
    (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
    mockTx.employee.update.mockImplementation(async ({ data }: any) => ({ ...existingEmployee, ...data }));
});

describe('updateEmployee probation reset', () => {
    it('probationEndDate future me set ho to probationProcessed=false reset hota hai', async () => {
        const res = mockRes();
        await updateEmployee({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'emp1' },
            body: { probationEndDate: '2027-06-30' },
        } as any, res);

        expect(mockTx.employee.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'emp1' },
            data: expect.objectContaining({ probationProcessed: false }),
        }));
    });

    it('past probationEndDate par probationProcessed reset nahi hota', async () => {
        const res = mockRes();
        await updateEmployee({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'emp1' },
            body: { probationEndDate: '2020-01-01' },
        } as any, res);

        const data = (mockTx.employee.update as jest.Mock).mock.calls[0][0].data;
        expect(data).not.toHaveProperty('probationProcessed');
    });
});
