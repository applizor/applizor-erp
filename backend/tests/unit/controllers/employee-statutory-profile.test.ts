import prisma from '@/prisma/client';
import { createEmployee, updateEmployee } from '@/controllers/employee.controller';
import { decryptPII, encryptPII } from '@/utils/crypto.util';

// MC-HYBRID-B item 2: Employee nationality/residency/statutoryIdentifiers.
// Identifiers encryptPII se encrypt hote hain; response me sirf last-4 masked dikhta hai.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
    employee: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn(), findMany: jest.fn() },
    role: { findUnique: jest.fn(), findFirst: jest.fn() },
    department: { findUnique: jest.fn() },
    position: { findUnique: jest.fn() },
    candidate: { findUnique: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) },
}));
jest.mock('@/services/leave-balance.service', () => ({
    seedLeaveBalance: jest.fn(),
    reconcileLeaveBalancesForEmployee: jest.fn(),
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/crypto.util', () => ({
    encryptPII: jest.fn((v: any) => (v ? `enc:${v}` : v)),
    decryptPII: jest.fn((v: any) => (typeof v === 'string' && v.startsWith('enc:') ? v.slice(4) : v)),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const mockTx = () => {
    const tx = {
        employee: {
            create: jest.fn(async ({ data }: any) => ({ id: 'emp-new', ...data })),
            update: jest.fn(async ({ data }: any) => ({ id: 'emp-1', firstName: 'A', lastName: 'B', ...data })),
            findMany: jest.fn().mockResolvedValue([]),
        },
        user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
        userRole: { create: jest.fn(), deleteMany: jest.fn() },
        candidate: { update: jest.fn() },
        leaveType: { findMany: jest.fn().mockResolvedValue([]) },
    };
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
    return tx;
};

beforeEach(() => {
    jest.clearAllMocks();
    // resetMocks factory implementations clear kar deta hai - dobara set karo.
    (encryptPII as jest.Mock).mockImplementation((v: any) => (v ? `enc:${v}` : v));
    (decryptPII as jest.Mock).mockImplementation((v: any) => (typeof v === 'string' && v.startsWith('enc:') ? v.slice(4) : v));
    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'admin1', companyId: 'comp-1' });
});

describe('createEmployee statutory profile (MC-HYBRID-B)', () => {
    const baseBody = {
        firstName: 'Asha',
        lastName: 'Rao',
        email: 'asha@x.com',
        dateOfJoining: '2026-01-01',
        employeeId: 'EMP-0001',
    };

    it('nationality uppercase, residency fields aur encrypted identifiers persist hote hain; response masked', async () => {
        const tx = mockTx();
        const res = mockRes();

        await createEmployee({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            body: {
                ...baseBody,
                nationality: 'us',
                residencyStatus: 'pr',
                residencyStartDate: '2024-01-15',
                statutoryIdentifiers: { ssn: '123-45-6789', passport: 'P1234567' },
            },
        } as any, res);

        expect(tx.employee.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                nationality: 'US',
                residencyStatus: 'pr',
                residencyStartDate: new Date('2024-01-15'),
                statutoryIdentifiers: { ssn: 'enc:123-45-6789', passport: 'enc:P1234567' },
            }),
        });

        expect(res.status).toHaveBeenCalledWith(201);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            statutoryIdentifiers: { ssn: '****6789', passport: '****4567' },
        }));
    });

    it('create par masked/empty placeholder values store nahi hote (frontend response wapas aaya value)', async () => {
        const tx = mockTx();
        const res = mockRes();

        await createEmployee({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            body: {
                ...baseBody,
                statutoryIdentifiers: { ssn: '••••6789', nino: 'QQ123', pan: '************', uan: '' },
            },
        } as any, res);

        expect(tx.employee.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                statutoryIdentifiers: { nino: 'enc:QQ123' },
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('invalid residencyStatus → 400, transaction nahi chalta', async () => {
        const res = mockRes();
        await createEmployee({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            body: { ...baseBody, residencyStatus: 'resident' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('invalid nationality (3 letters / digits) → 400', async () => {
        for (const nationality of ['USA', '1x', 'u']) {
            const res = mockRes();
            await createEmployee({
                userId: 'admin1',
                user: { companyId: 'comp-1', roles: [] },
                body: { ...baseBody, nationality },
            } as any, res);
            expect(res.status).toHaveBeenCalledWith(400);
        }
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('invalid residencyStartDate → 400', async () => {
        const res = mockRes();
        await createEmployee({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            body: { ...baseBody, residencyStartDate: 'not-a-date' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('statutoryIdentifiers array / non-string value → 400', async () => {
        for (const statutoryIdentifiers of [['ssn'], { ssn: 123 }, { ssn: { value: 'x' } }]) {
            const res = mockRes();
            await createEmployee({
                userId: 'admin1',
                user: { companyId: 'comp-1', roles: [] },
                body: { ...baseBody, statutoryIdentifiers },
            } as any, res);
            expect(res.status).toHaveBeenCalledWith(400);
        }
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });
});

describe('updateEmployee statutory profile (MC-HYBRID-B)', () => {
    beforeEach(() => {
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue({
            id: 'emp-1',
            companyId: 'comp-1',
            userId: null,
            departmentId: null,
            positionId: null,
        });
    });

    it('identifiers encrypt hokar update hote hain; response masked', async () => {
        const tx = mockTx();
        const res = mockRes();

        await updateEmployee({
            userId: 'u-1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'emp-1' },
            body: { nationality: 'gb', residencyStatus: 'citizen', statutoryIdentifiers: { nino: 'QQ123456C' } },
        } as any, res);

        expect(tx.employee.update).toHaveBeenCalledWith({
            where: { id: 'emp-1' },
            data: expect.objectContaining({
                nationality: 'GB',
                residencyStatus: 'citizen',
                statutoryIdentifiers: { nino: 'enc:QQ123456C' },
            }),
        });
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            statutoryIdentifiers: { nino: '****456C' },
        }));
    });

    it('invalid statutoryIdentifiers → 400, transaction nahi chalta', async () => {
        const res = mockRes();
        await updateEmployee({
            userId: 'u-1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'emp-1' },
            body: { statutoryIdentifiers: { ssn: 123 } },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.$transaction).not.toHaveBeenCalled();
    });

    it('merge-preserve: masked/empty values purani encrypted value chhod dete hain, baaki keys nahi khoti', async () => {
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue({
            id: 'emp-1',
            companyId: 'comp-1',
            userId: null,
            departmentId: null,
            positionId: null,
            statutoryIdentifiers: { ssn: 'enc:123-45-6789', pan: 'enc:ABCDE1234F' },
        });
        const tx = mockTx();
        const res = mockRes();

        await updateEmployee({
            userId: 'u-1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'emp-1' },
            body: { statutoryIdentifiers: { ssn: '••••6789', nino: 'QQ123', pan: '' } },
        } as any, res);

        const stored = (tx.employee.update as jest.Mock).mock.calls[0][0].data.statutoryIdentifiers;
        expect(stored).toEqual({
            ssn: 'enc:123-45-6789', // masked placeholder → purani value preserved
            pan: 'enc:ABCDE1234F',  // empty string → purani value preserved
            nino: 'enc:QQ123',     // nayi key set
        });
        // Masked placeholder khud kabhi store nahi hota.
        expect(JSON.stringify(stored)).not.toContain('••••');
    });

    it('merge-preserve: pure mask (************) bhi preserve karta hai', async () => {
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue({
            id: 'emp-1',
            companyId: 'comp-1',
            userId: null,
            departmentId: null,
            positionId: null,
            statutoryIdentifiers: { nino: 'enc:QQ123456C' },
        });
        const tx = mockTx();
        const res = mockRes();

        await updateEmployee({
            userId: 'u-1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'emp-1' },
            body: { statutoryIdentifiers: { nino: '************' } },
        } as any, res);

        expect((tx.employee.update as jest.Mock).mock.calls[0][0].data.statutoryIdentifiers).toEqual({
            nino: 'enc:QQ123456C',
        });
    });
});
