import prisma from '@/prisma/client';
import { getCompany, updateCompany } from '@/controllers/company.controller';

// MC-HYBRID-B item 2: Company fiscal year + taxRegistrations config API.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { getFileUrl: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const updateReq = (body: any) => ({
    params: { id: 'profile' },
    userId: 'u-1',
    user: { userId: 'u-1', companyId: 'comp-1' },
    body,
});

describe('updateCompany fiscal/tax registration config (MC-HYBRID-B)', () => {
    beforeEach(() => {
        (prisma.company.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'comp-1', ...data }));
    });

    it('naye fields validate hokar persist hote hain', async () => {
        const res = mockRes();
        await updateCompany(updateReq({
            fiscalYearStartMonth: 7,
            fiscalYearStartDay: 15,
            taxRegistrations: { ein: '12-3456789', gstin: '27AAAAA0000A1Z5' },
        }) as any, res);

        expect(prisma.company.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'comp-1' },
            data: expect.objectContaining({
                fiscalYearStartMonth: 7,
                fiscalYearStartDay: 15,
                taxRegistrations: { ein: '12-3456789', gstin: '27AAAAA0000A1Z5' },
            }),
        }));
        expect(res.json).toHaveBeenCalled();
        expect(res.status).not.toHaveBeenCalledWith(400);
    });

    it('fiscalYearStartMonth range se bahar (13) → 400, update nahi chalta', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ fiscalYearStartMonth: 13 }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('fiscalYearStartMonth non-integer ("abc") → 400', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ fiscalYearStartMonth: 'abc' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('fiscalYearStartDay range se bahar (0 / 32) → 400', async () => {
        for (const day of [0, 32]) {
            const res = mockRes();
            await updateCompany(updateReq({ fiscalYearStartDay: day }) as any, res);
            expect(res.status).toHaveBeenCalledWith(400);
        }
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('taxRegistrations array ya non-string value → 400', async () => {
        for (const taxRegistrations of [[{ ein: 'x' }], { ein: 123 }, { ein: null }, 'ein']) {
            const res = mockRes();
            await updateCompany(updateReq({ taxRegistrations }) as any, res);
            expect(res.status).toHaveBeenCalledWith(400);
        }
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('taxRegistrations 50 keys se zyada → 400', async () => {
        const taxRegistrations: Record<string, string> = {};
        for (let i = 0; i < 51; i++) taxRegistrations[`key${i}`] = 'v';

        const res = mockRes();
        await updateCompany(updateReq({ taxRegistrations }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });
});

describe('getCompany fiscal/tax registration config (MC-HYBRID-B)', () => {
    beforeEach(() => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u-1', companyId: 'comp-1' });
    });

    it('persisted config fields response me aate hain', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            id: 'comp-1',
            name: 'Acme',
            fiscalYearStartMonth: 7,
            fiscalYearStartDay: 15,
            taxRegistrations: { ein: '12-3456789' },
        });

        const res = mockRes();
        await getCompany({ userId: 'u-1' } as any, res);

        expect(res.json).toHaveBeenCalledWith({
            company: expect.objectContaining({
                fiscalYearStartMonth: 7,
                fiscalYearStartDay: 15,
                taxRegistrations: { ein: '12-3456789' },
            }),
        });
    });

    it('legacy company (fields null) → defaults 4 / 1 / {} exposed', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            id: 'comp-1',
            name: 'Acme',
            fiscalYearStartMonth: null,
            fiscalYearStartDay: null,
            taxRegistrations: null,
        });

        const res = mockRes();
        await getCompany({ userId: 'u-1' } as any, res);

        expect(res.json).toHaveBeenCalledWith({
            company: expect.objectContaining({
                fiscalYearStartMonth: 4,
                fiscalYearStartDay: 1,
                taxRegistrations: {},
            }),
        });
    });
});
