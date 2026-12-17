import crypto from 'crypto';
import prisma from '@/prisma/client';
import { createEmployee, updateEmployee } from '@/controllers/employee.controller';
import { createStudent, updateStudent } from '@/controllers/student.controller';
import { inviteTeamMember, resendTeamInvite } from '@/controllers/portal-team.controller';
import { inviteClientTeamMember } from '@/controllers/client-team.controller';
import { hashPassword } from '@/utils/password';
import { isStrongPassword } from '@/utils/password-policy';
import { PermissionService } from '@/services/permission.service';
import { sendPortalTeamInvite } from '@/services/email.service';

// Batch R1 item 3: password policy remaining flows.
// - employee create/update, student create/update: provided password reject hota hai
//   agar policy fail ho (8 chars + letter + number).
// - portal/client team invite: generated temp password ensureStrongTempPassword se
//   policy-compliant banta hai.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        user: { findUnique: jest.fn(), create: jest.fn(), update: jest.fn() },
        employee: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
        student: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
        client: { findFirst: jest.fn() },
        clientTeamMember: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn() },
        role: { findUnique: jest.fn(), findFirst: jest.fn() },
        department: { findUnique: jest.fn() },
        position: { findUnique: jest.fn() },
        $transaction: jest.fn(),
    },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/leave-balance.service', () => ({
    seedLeaveBalance: jest.fn(),
    reconcileLeaveBalancesForEmployee: jest.fn(),
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/services/email.service', () => ({ sendPortalTeamInvite: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/utils/password', () => ({ hashPassword: jest.fn() }));

const mockPrisma = prisma as any;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

// Hex-only random bytes (koi digit nahi) — ensureStrongTempPassword ka RED case.
const weakHexBytes = () => Buffer.from('deadbeefdeadbeef', 'hex');

beforeEach(() => {
    jest.clearAllMocks();
    (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    mockPrisma.user.findUnique.mockResolvedValue({ id: 'admin1', companyId: 'comp-1' });
    mockPrisma.$transaction.mockResolvedValue({ id: 'created-1' });
});

describe('employee password policy', () => {
    it('createEmployee weak password par 400 deta hai, transaction nahi chalta', async () => {
        const res = mockRes();
        await createEmployee({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            body: { firstName: 'A', lastName: 'B', email: 'a@x.com', dateOfJoining: '2026-01-01', password: 'weakpass' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('updateEmployee weak password par 400 deta hai, transaction nahi chalta', async () => {
        mockPrisma.employee.findFirst.mockResolvedValue({ id: 'emp1', companyId: 'comp-1', userId: 'u1', departmentId: null, positionId: null });
        const res = mockRes();
        await updateEmployee({
            userId: 'u1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'emp1' },
            body: { password: 'weakpass' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });
});

describe('student password policy', () => {
    it('createStudent weak password par 400 deta hai, transaction nahi chalta', async () => {
        const res = mockRes();
        await createStudent({
            userId: 'admin1',
            user: { companyId: 'comp-1', roles: [] },
            body: { firstName: 'A', lastName: 'B', email: 's@x.com', password: 'weakpass' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it('updateStudent weak password par 400 deta hai, transaction nahi chalta', async () => {
        mockPrisma.student.findFirst.mockResolvedValue({ id: 'stu1', companyId: 'comp-1', userId: 'u1' });
        const res = mockRes();
        await updateStudent({
            userId: 'u1',
            user: { companyId: 'comp-1', roles: [] },
            params: { id: 'stu1' },
            body: { password: 'weakpass' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });
});

describe('portal/client team generated temp password', () => {
    it('portal team invite ka temp password policy-compliant hota hai', async () => {
        jest.spyOn(crypto, 'randomBytes').mockReturnValue(weakHexBytes() as any);
        mockPrisma.client.findFirst.mockResolvedValue(null);
        mockPrisma.clientTeamMember.findFirst.mockResolvedValue(null);
        mockPrisma.clientTeamMember.create.mockResolvedValue({ id: 'tm1' });

        const res = mockRes();
        await inviteTeamMember({
            portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'co-1' },
            client: { name: 'Acme' },
            body: { name: 'Mia', email: 'mia@acme.com' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(201);
        const plain = (hashPassword as jest.Mock).mock.calls[0][0];
        expect(isStrongPassword(plain)).toBe(true);
        expect(sendPortalTeamInvite).toHaveBeenCalledWith(expect.objectContaining({ temporaryPassword: plain }));
    });

    it('portal team invite resend ka temp password bhi policy-compliant hota hai', async () => {
        jest.spyOn(crypto, 'randomBytes').mockReturnValue(weakHexBytes() as any);
        mockPrisma.clientTeamMember.findFirst.mockResolvedValue({
            id: 'tm1', clientId: 'client-1', companyId: 'co-1', email: 'mia@acme.com', name: 'Mia', status: 'invited',
        });
        mockPrisma.clientTeamMember.update.mockResolvedValue({ id: 'tm1' });

        const res = mockRes();
        await resendTeamInvite({
            portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'co-1' },
            client: { name: 'Acme' },
            params: { memberId: 'tm1' },
        } as any, res);

        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invitation resent' }));
        const plain = (hashPassword as jest.Mock).mock.calls[0][0];
        expect(isStrongPassword(plain)).toBe(true);
    });

    it('client team invite ka temp password policy-compliant hota hai', async () => {
        jest.spyOn(crypto, 'randomBytes').mockReturnValue(weakHexBytes() as any);
        mockPrisma.client.findFirst
            .mockResolvedValueOnce({ id: 'client-1', companyId: 'co-1', name: 'Acme' })
            .mockResolvedValueOnce(null);
        mockPrisma.clientTeamMember.findFirst.mockResolvedValue(null);
        mockPrisma.clientTeamMember.create.mockResolvedValue({ id: 'tm2' });

        const res = mockRes();
        await inviteClientTeamMember({
            user: { companyId: 'co-1', roles: [] },
            params: { id: 'client-1' },
            body: { name: 'Bob', email: 'bob@acme.com' },
        } as any, res);

        expect(res.status).toHaveBeenCalledWith(201);
        const plain = (hashPassword as jest.Mock).mock.calls[0][0];
        expect(isStrongPassword(plain)).toBe(true);
        expect(sendPortalTeamInvite).toHaveBeenCalledWith(expect.objectContaining({ temporaryPassword: plain }));
    });
});
