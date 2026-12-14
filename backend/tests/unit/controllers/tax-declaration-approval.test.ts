import prisma from '@/prisma/client';
import { reviewInvestment } from '@/controllers/tax-declaration.controller';

// B1b-4a: review ke baad koi investment pending na bache to declaration approved.
jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    taxInvestment: { findFirst: jest.fn(), update: jest.fn(), findMany: jest.fn(), count: jest.fn(), aggregate: jest.fn() },
    taxDeclaration: { update: jest.fn() },
}));

// Transaction client mock: same jest.fn references taaki existing assertions
// prisma.* par kaam karte rahen, aur lock/aggregate tx ke andar verify ho sake.
const txMock = {
    $queryRaw: jest.fn(),
    taxInvestment: prisma.taxInvestment,
    taxDeclaration: prisma.taxDeclaration,
};

const req = (body: any = { approvedAmount: 50000, status: 'approved' }) => ({
    params: { id: 'inv-1' },
    body,
    user: { companyId: 'comp-1' },
} as any);

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

describe('B1b-4a TaxDeclaration approval transition', () => {
    beforeEach(() => {
        (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(txMock));
        txMock.$queryRaw.mockResolvedValue([{ id: 'decl-1' }]);
        (prisma.taxInvestment.findFirst as jest.Mock).mockResolvedValue({
            id: 'inv-1', declarationId: 'decl-1', status: 'pending',
        });
        (prisma.taxInvestment.findMany as jest.Mock).mockResolvedValue([{ approvedAmount: 50000 }]);
        (prisma.taxInvestment.aggregate as jest.Mock).mockResolvedValue({ _sum: { approvedAmount: 50000 } });
    });

    it('last investment approve hote hi declaration approved + updated row response', async () => {
        const updated = { id: 'inv-1', declarationId: 'decl-1', status: 'approved', approvedAmount: 50000 };
        (prisma.taxInvestment.update as jest.Mock).mockResolvedValue(updated);
        (prisma.taxInvestment.count as jest.Mock).mockResolvedValue(0);
        const res = mockRes();

        await reviewInvestment(req(), res);

        expect(prisma.taxDeclaration.update).toHaveBeenCalledWith({
            where: { id: 'decl-1' },
            data: expect.objectContaining({ totalAmount: 50000, status: 'approved' }),
        });
        expect(res.json).toHaveBeenCalledWith(updated);
    });

    it('pending investment bachi ho to declaration approved nahi hoti', async () => {
        (prisma.taxInvestment.update as jest.Mock).mockResolvedValue({ id: 'inv-1', status: 'approved' });
        (prisma.taxInvestment.count as jest.Mock).mockResolvedValue(1);
        const res = mockRes();

        await reviewInvestment(req(), res);

        const data = (prisma.taxDeclaration.update as jest.Mock).mock.calls[0][0].data;
        expect(data.totalAmount).toBe(50000);
        expect(data.status).toBeUndefined();
    });

    it('transaction ke andar row lock + update, total aggregate se (stale reads se nahi)', async () => {
        const updated = { id: 'inv-1', declarationId: 'decl-1', status: 'approved', approvedAmount: 75000 };
        (prisma.taxInvestment.aggregate as jest.Mock).mockResolvedValue({ _sum: { approvedAmount: 123456 } });
        (prisma.taxInvestment.findMany as jest.Mock).mockResolvedValue([{ approvedAmount: 1 }]); // stale read
        (prisma.taxInvestment.count as jest.Mock).mockResolvedValue(0);

        let inTx = false;
        let updateRanInTx = false;
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => {
            inTx = true;
            try {
                return await cb(txMock);
            } finally {
                inTx = false;
            }
        });
        (prisma.taxInvestment.update as jest.Mock).mockImplementation(async () => {
            updateRanInTx = inTx;
            return updated;
        });

        const res = mockRes();
        await reviewInvestment(req(), res);

        // Poora flow ek transaction me
        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        // Declaration row lock pehle
        expect(txMock.$queryRaw).toHaveBeenCalledTimes(1);
        expect(txMock.$queryRaw.mock.calls[0][1]).toBe('decl-1');
        // Update transaction ke andar hua
        expect(updateRanInTx).toBe(true);
        // Total approved aggregate se aata hai
        expect(prisma.taxInvestment.aggregate).toHaveBeenCalledWith({
            where: { declarationId: 'decl-1', status: 'approved' },
            _sum: { approvedAmount: true },
        });
        const data = (prisma.taxDeclaration.update as jest.Mock).mock.calls[0][0].data;
        expect(data.totalAmount).toBe(123456);
        // Purane reads use nahi hue
        expect(prisma.taxInvestment.findMany).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(updated);
    });
});
