import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { inviteUser } from '@/controllers/auth.controller';

// T1 (Phase A): inviteUser privilege-escalation band.
// Mock DB semantics: where.companyId='comp-1' (naya safe query) par tenant role milti hai;
// purana OR-query (system roles samet) par Super Admin system role mil jati thi — wahi purana bug test pakadta hai.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), count: jest.fn(), create: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
    role: { findFirst: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn() } }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn().mockResolvedValue({}) }));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/controllers/platform.controller', () => ({ initializeCompanyDefaults: jest.fn().mockResolvedValue(undefined) }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const mockReq = (body: any) => ({ user: { companyId: 'comp-1', roles: [] }, body } as any);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.user.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.user.count as jest.Mock).mockResolvedValue(1);
    (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({ status: 'trial', plan: { maxUsers: 10 } });
    (prisma.user.create as jest.Mock).mockResolvedValue({ id: 'u2', email: 'new@x.com', firstName: 'New', lastName: '', isActive: true });
    (prisma.role.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.companyId === 'comp-1' && where.isSystem === false) {
            return where.name === 'Employee'
                ? { id: 'role-emp', name: 'Employee', companyId: 'comp-1', isSystem: false }
                : null;
        }
        // Purana vulnerable query shape (OR system roles) — bug simulate karta hai
        return { id: 'sys-super', name: 'Super Admin', companyId: null, isSystem: true };
    });
});

describe('inviteUser hardening (T1)', () => {
    it('bina User/create permission invite par 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();
        await inviteUser(mockReq({ email: 'new@x.com' }), res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('role="Super Admin" invite par 400 — system role assign nahi hoti', async () => {
        const res = mockRes();
        await inviteUser(mockReq({ email: 'new@x.com', role: 'Super Admin' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('unknown role name par 400 (chupke se bina role create nahi)', async () => {
        const res = mockRes();
        await inviteUser(mockReq({ email: 'new@x.com', role: 'GalatRole' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.user.create).not.toHaveBeenCalled();
    });

    it('valid tenant role invite success, response me temporaryPassword NAHI', async () => {
        const res = mockRes();
        await inviteUser(mockReq({ email: 'new@x.com', role: 'Employee' }), res);
        expect(res.status).toHaveBeenCalledWith(201);
        const body = (res.json as jest.Mock).mock.calls[0][0];
        expect(body.temporaryPassword).toBeUndefined();
        expect(prisma.user.create).toHaveBeenCalledTimes(1);
    });
});
