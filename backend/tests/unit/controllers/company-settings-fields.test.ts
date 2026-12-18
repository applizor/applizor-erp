import prisma from '@/prisma/client';
import { updateCompany } from '@/controllers/company.controller';

// D3 settings reachability: timezone/locale persist + nullable fields ki
// clear semantics (undefined = untouched, null/'' = clear).
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn() },
    country: { findFirst: jest.fn() },
    state: { findFirst: jest.fn() },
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

const lastUpdateData = () =>
    (prisma.company.update as jest.Mock).mock.calls[0][0].data;

describe('updateCompany settings fields (D3)', () => {
    beforeEach(() => {
        (prisma.company.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'comp-1', ...data }));
    });

    it('valid timezone + locale persist hote hain', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ timezone: 'America/New_York', locale: 'en-US' }) as any, res);

        expect(prisma.company.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'comp-1' },
            data: expect.objectContaining({ timezone: 'America/New_York', locale: 'en-US' }),
        }));
        expect(res.status).not.toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalled();
    });

    it('invalid timezone ("Mars/Olympus") → 400, update nahi chalta', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ timezone: 'Mars/Olympus' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('timezone offset-style ("+05:30") reject hota hai (IANA name chahiye)', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ timezone: '+05:30' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('invalid locale ("not a locale!") → 400, update nahi chalta', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ locale: 'not a locale!' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('non-string timezone/locale (number) → 400', async () => {
        for (const body of [{ timezone: 123 }, { locale: 42 }]) {
            const res = mockRes();
            await updateCompany(updateReq(body) as any, res);
            expect(res.status).toHaveBeenCalledWith(400);
        }
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('null explicitly bheja to latitude/longitude/accountingLockDate clear hote hain', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ latitude: null, longitude: null, accountingLockDate: null }) as any, res);

        const data = lastUpdateData();
        expect(data.latitude).toBeNull();
        expect(data.longitude).toBeNull();
        expect(data.accountingLockDate).toBeNull();
        expect(res.status).not.toHaveBeenCalledWith(400);
    });

    it('empty string bhi clear karta hai', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ latitude: '', longitude: '', accountingLockDate: '' }) as any, res);

        const data = lastUpdateData();
        expect(data.latitude).toBeNull();
        expect(data.longitude).toBeNull();
        expect(data.accountingLockDate).toBeNull();
    });

    it('undefined fields untouched rehte hain', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ name: 'Acme' }) as any, res);

        const data = lastUpdateData();
        expect(data.name).toBe('Acme');
        expect(data.latitude).toBeUndefined();
        expect(data.longitude).toBeUndefined();
        expect(data.radius).toBeUndefined();
        expect(data.accountingLockDate).toBeUndefined();
    });

    it('latitude/longitude 0 valid hai (truthy-check bug fix)', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ latitude: 0, longitude: 0 }) as any, res);

        const data = lastUpdateData();
        expect(data.latitude).toBe(0);
        expect(data.longitude).toBe(0);
    });

    it('numeric strings parse hote hain (FormData payload)', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ latitude: '12.34', longitude: '77.56', radius: '250' }) as any, res);

        const data = lastUpdateData();
        expect(data.latitude).toBe(12.34);
        expect(data.longitude).toBe(77.56);
        expect(data.radius).toBe(250);
    });

    it('radius null → schema non-nullable hai isliye default 100 par reset hota hai', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ radius: null }) as any, res);

        expect(lastUpdateData().radius).toBe(100);
    });

    it('valid accountingLockDate ISO string Date ban kar persist hoti hai', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ accountingLockDate: '2026-04-01T00:00:00.000Z' }) as any, res);

        const data = lastUpdateData();
        expect(data.accountingLockDate).toBeInstanceOf(Date);
        expect(data.accountingLockDate.toISOString()).toBe('2026-04-01T00:00:00.000Z');
    });

    it('out-of-range latitude (200) → 400', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ latitude: 200 }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('invalid accountingLockDate ("not-a-date") → 400', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ accountingLockDate: 'not-a-date' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('garbage radius ("abc") → 400', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ radius: 'abc' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.company.update).not.toHaveBeenCalled();
    });

    it('existing fields (name/email/currency) pehle jaise persist hote hain', async () => {
        const res = mockRes();
        await updateCompany(updateReq({ name: 'Acme', email: 'a@x.com', currency: 'INR' }) as any, res);

        const data = lastUpdateData();
        expect(data.name).toBe('Acme');
        expect(data.email).toBe('a@x.com');
        expect(data.currency).toBe('INR');
    });
});
