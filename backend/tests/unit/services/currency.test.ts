import prisma from '@/prisma/client';
import { CurrencyService } from '@/services/currency.service';

// B2b-2: nearest-prior rate + provenance, loud failure (silent 1.0 band), fetch timeout.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { exchangeRate: { findFirst: jest.fn(), upsert: jest.fn() } },
}));

const rateRow = (date: string, rate: number, source = 'api') => ({
    date: new Date(`${date}T00:00:00.000Z`),
    rate,
    source,
});

describe('CurrencyService.getRate (B2b-2)', () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        jest.clearAllMocks();
        global.fetch = jest.fn() as any;
    });

    afterAll(() => {
        global.fetch = originalFetch;
    });

    it('same currency par 1 return karta hai, DB touch nahi', async () => {
        await expect(CurrencyService.getRate('inr', 'INR')).resolves.toBe(1);
        expect(prisma.exchangeRate.findFirst).not.toHaveBeenCalled();
    });

    it('exact date miss par nearest PRIOR rate (date <= requested) provenance ke saath', async () => {
        (prisma.exchangeRate.findFirst as jest.Mock).mockResolvedValue(rateRow('2026-01-05', 83.5, 'manual'));

        const meta = await CurrencyService.getRateWithMeta('USD', 'INR', new Date('2026-01-10T12:00:00Z'));

        expect(meta.rate).toBe(83.5);
        expect(meta.rateDate).toEqual(new Date('2026-01-05T00:00:00.000Z'));
        expect(meta.source).toBe('manual');

        const where = (prisma.exchangeRate.findFirst as jest.Mock).mock.calls[0][0].where;
        expect(where.date).toEqual({ lte: new Date('2026-01-10T00:00:00.000Z') });
        expect(where.baseCurrency).toBe('USD');
        expect(where.targetCurrency).toBe('INR');
        expect(global.fetch).not.toHaveBeenCalled();
    });

    it('future-only rate historical date par use nahi hota', async () => {
        // Mock sirf requested date ke BAAD ka rate deta hai agar query lte na ho.
        (prisma.exchangeRate.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
            where.date?.lte ? null : rateRow('2026-02-01', 90),
        );
        (global.fetch as jest.Mock).mockRejectedValue(new Error('network down'));

        await expect(
            CurrencyService.getRate('USD', 'INR', new Date('2026-01-10T00:00:00Z')),
        ).rejects.toThrow('Exchange rate unavailable for USD→INR on 2026-01-10');
    });

    it('koi rate nahi + external fetch fail -> loud error (silent 1.0 nahi)', async () => {
        (prisma.exchangeRate.findFirst as jest.Mock).mockResolvedValue(null);
        (global.fetch as jest.Mock).mockRejectedValue(new Error('network down'));

        await expect(
            CurrencyService.getRate('USD', 'INR', new Date('2026-01-10T00:00:00Z')),
        ).rejects.toThrow('Exchange rate unavailable for USD→INR on 2026-01-10');
    });

    it('API fetch 5s timeout signal ke saath hota hai', async () => {
        (prisma.exchangeRate.findFirst as jest.Mock).mockResolvedValue(null);
        (global.fetch as jest.Mock).mockRejectedValue(new Error('network down'));

        await expect(CurrencyService.getRate('USD', 'INR')).rejects.toThrow(/Exchange rate unavailable/);

        const [, options] = (global.fetch as jest.Mock).mock.calls[0];
        expect(options.signal).toBeInstanceOf(AbortSignal);
    });
});
