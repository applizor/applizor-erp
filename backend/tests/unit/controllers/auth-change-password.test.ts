import prisma from '@/prisma/client';
import { comparePassword, hashPassword } from '@/utils/password';
import { logAction } from '@/services/audit.service';
import { changePassword } from '@/controllers/auth.controller';
import { PASSWORD_POLICY_ERROR } from '@/utils/password-policy';

// Staff self-service password change (D3).
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn(), update: jest.fn() },
}));
jest.mock('@/utils/password', () => ({
    hashPassword: jest.fn(),
    comparePassword: jest.fn(),
}));
jest.mock('@/services/audit.service', () => ({ logAction: jest.fn().mockResolvedValue(undefined) }));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn() }));
jest.mock('@/services/permission.service', () => ({ PermissionService: { hasBasicPermission: jest.fn() } }));
jest.mock('@/controllers/platform.controller', () => ({ initializeCompanyDefaults: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const mockReq = (body: any, overrides: any = {}) => ({
    userId: 'u-1',
    user: { userId: 'u-1', companyId: 'comp-1' },
    headers: {},
    socket: {},
    body,
    ...overrides,
});

describe('changePassword (staff, authenticated)', () => {
    beforeEach(() => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u-1', email: 'me@x.com', password: 'old-hash' });
        (prisma.user.update as jest.Mock).mockResolvedValue({ id: 'u-1' });
        (comparePassword as jest.Mock).mockResolvedValue(true);
        (hashPassword as jest.Mock).mockResolvedValue('new-hash');
    });

    it('sahi current password + strong new password → hash update + audit log', async () => {
        const res = mockRes();
        await changePassword(mockReq({ currentPassword: 'OldPass123', newPassword: 'NewPass456' }) as any, res);

        expect(comparePassword).toHaveBeenCalledWith('OldPass123', 'old-hash');
        expect(hashPassword).toHaveBeenCalledWith('NewPass456');
        expect(prisma.user.update).toHaveBeenCalledWith({
            where: { id: 'u-1' },
            data: { password: 'new-hash' },
        });
        expect(logAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            action: 'CHANGE_PASSWORD',
            module: 'AUTH',
            entityId: 'u-1',
        }));
        expect(res.json).toHaveBeenCalledWith({ message: 'Password updated successfully' });
    });

    it('galat current password → 400, update nahi chalta', async () => {
        (comparePassword as jest.Mock).mockResolvedValue(false);
        const res = mockRes();
        await changePassword(mockReq({ currentPassword: 'WrongPass1', newPassword: 'NewPass456' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('weak new password policy se reject hota hai', async () => {
        const res = mockRes();
        await changePassword(mockReq({ currentPassword: 'OldPass123', newPassword: 'short' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: PASSWORD_POLICY_ERROR });
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('bina auth (userId missing) → 401', async () => {
        const res = mockRes();
        await changePassword(mockReq({ currentPassword: 'OldPass123', newPassword: 'NewPass456' }, { userId: undefined, user: undefined }) as any, res);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(prisma.user.update).not.toHaveBeenCalled();
    });

    it('doosre user ka password change nahi ho sakta (body ka userId/id ignore)', async () => {
        const res = mockRes();
        await changePassword(mockReq({
            currentPassword: 'OldPass123',
            newPassword: 'NewPass456',
            userId: 'other-user',
            id: 'other-user',
        }) as any, res);

        expect(prisma.user.findUnique).toHaveBeenCalledWith({ where: { id: 'u-1' } });
        expect(prisma.user.update).toHaveBeenCalledWith({
            where: { id: 'u-1' },
            data: { password: 'new-hash' },
        });
    });

    it('currentPassword missing → 400', async () => {
        const res = mockRes();
        await changePassword(mockReq({ newPassword: 'NewPass456' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.user.update).not.toHaveBeenCalled();
    });
});
