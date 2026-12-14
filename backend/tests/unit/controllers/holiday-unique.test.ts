import prisma from '@/prisma/client';
import { createHoliday, updateHoliday } from '@/controllers/holiday.controller';
import { PermissionService } from '@/services/permission.service';

// HRMS item 9: Holiday ab (companyId, date) par unique hai — duplicate par 409.
jest.mock('@/prisma/client', () => ({
    holiday: { create: jest.fn(), update: jest.fn(), findFirst: jest.fn() },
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

const req = (body: any = {}, params: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body,
    params,
}) as any;

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
});

describe('Holiday unique handling (HRMS item 9)', () => {
    it('create par P2002 → 409 (500 nahi)', async () => {
        (prisma.holiday.create as jest.Mock).mockRejectedValue({ code: 'P2002' });

        const res = mockRes();
        await createHoliday(req({ name: 'Diwali', date: '2026-11-08' }), res);

        expect(res.status).toHaveBeenCalledWith(409);
    });

    it('update par P2002 → 409', async () => {
        (prisma.holiday.findFirst as jest.Mock)
            .mockResolvedValueOnce({ id: 'h-1', companyId: 'comp-1' }) // existing row
            .mockResolvedValueOnce(null); // clash check
        (prisma.holiday.update as jest.Mock).mockRejectedValue({ code: 'P2002' });

        const res = mockRes();
        await updateHoliday(req({ name: 'Diwali', date: '2026-11-08' }, { id: 'h-1' }), res);

        expect(res.status).toHaveBeenCalledWith(409);
    });

    it('same date global holiday dobara create → 409 (app-level check, NULL distinct ka gap)', async () => {
        (prisma.holiday.findFirst as jest.Mock).mockResolvedValue({ id: 'h-existing', companyId: null });

        const res = mockRes();
        const base = req({ name: 'Diwali', date: '2026-11-08' });
        await createHoliday({ ...base, user: { ...base.user, companyId: null } } as any, res);

        expect(prisma.holiday.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: null }),
        }));
        expect(res.status).toHaveBeenCalledWith(409);
        expect(prisma.holiday.create).not.toHaveBeenCalled();
    });
});
