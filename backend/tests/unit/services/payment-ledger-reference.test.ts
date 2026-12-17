import prisma from '@/prisma/client';
import * as accountingService from '@/services/accounting.service';
import { deletePayment } from '@/controllers/payment.controller';

// Batch R1 item 4: payment ledger reference collision.
// `PAY-${id.slice(-6)}` ki jagah poora payment id use hota hai, warna do payments
// ka last-6 same hone par ek dusre ki ledger entries delete ho jati hain.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        payment: { findFirst: jest.fn() },
        $transaction: jest.fn(),
    },
}));
jest.mock('@/services/accounting.service', () => {
    const actual = jest.requireActual('@/services/accounting.service');
    return { ...actual, deleteLedgerPostings: jest.fn() };
});
jest.mock('@/services/payment.service', () => ({ __esModule: true, default: {} }));
jest.mock('@/utils/crypto.util', () => ({ decryptPII: jest.fn((value: any) => value) }));

const FULL_ID = 'a1b2c3d4-e5f6-7890-abcd-ef1234567890';
const EXPECTED_REF = `PAY-${FULL_ID.toUpperCase()}`;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

describe('payment ledger reference (full payment id)', () => {
    it('helper poora payment id use karta hai (last 6 nahi)', () => {
        expect(accountingService.paymentLedgerReference(FULL_ID)).toBe(EXPECTED_REF);
        expect(accountingService.paymentLedgerReference('abc')).toBe('PAY-ABC');
    });

    it('deletePayment ledger cleanup full-id reference se karta hai', async () => {
        (prisma.payment.findFirst as jest.Mock).mockResolvedValue({
            id: FULL_ID,
            amount: 100,
            invoiceId: 'inv-1',
            invoice: {
                id: 'inv-1',
                companyId: 'comp-1',
                invoiceNumber: 'INV-1',
                paidAmount: 100,
                total: 100,
                status: 'paid',
            },
        });
        const tx = {
            invoice: {
                findUnique: jest.fn().mockResolvedValue({ id: 'inv-1', paidAmount: 100, total: 100, status: 'paid' }),
                update: jest.fn(),
            },
            payment: { delete: jest.fn() },
            auditLog: { create: jest.fn() },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));

        const res = mockRes();
        await deletePayment({
            params: { id: FULL_ID },
            userId: 'u1',
            user: { companyId: 'comp-1' },
        } as any, res);

        expect(accountingService.deleteLedgerPostings).toHaveBeenCalledWith(EXPECTED_REF, 'comp-1', tx);
        expect(res.json).toHaveBeenCalledWith({ message: 'Payment deleted successfully' });
    });
});
