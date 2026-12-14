import prisma from '@/prisma/client';
import { InvoiceService } from '@/services/invoice.service';

// B2b-1 item 4: atomic invoice numbering.
// The sequence row is claimed with an atomic upsert increment inside the same
// transaction as the invoice create; a P2002 collision retries with the next number.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        taxRate: { findMany: jest.fn() },
        invoice: { findFirst: jest.fn() },
        invoiceSequence: { upsert: jest.fn(), update: jest.fn() },
        auditLog: { create: jest.fn() },
        $transaction: jest.fn(),
    },
}));

const mockPrisma = prisma as any;

describe('B2b-1 invoice numbering', () => {
    it('sequence increment se consecutive calls unique numbers deti hain', async () => {
        let seq = 0;
        mockPrisma.invoiceSequence.upsert.mockImplementation(async () => ({ lastSeq: ++seq }));
        mockPrisma.invoice.findFirst.mockResolvedValue(null);

        const year = new Date().getFullYear();
        const n1 = await InvoiceService.generateNextNumber('comp-1', 'INV', year);
        const n2 = await InvoiceService.generateNextNumber('comp-1', 'INV', year);

        expect(n1).toBe(`INV-${year}-00001`);
        expect(n2).toBe(`INV-${year}-00002`);
        expect(mockPrisma.invoiceSequence.upsert).toHaveBeenCalledWith(expect.objectContaining({
            update: { lastSeq: { increment: 1 } },
            create: expect.objectContaining({ lastSeq: 1 }),
        }));
    });

    it('P2002 par create retry karta hai aur next sequence number use karta hai', async () => {
        const p2002 = Object.assign(new Error('Unique constraint failed on the fields: (`invoiceNumber`)'), { code: 'P2002' });
        const tx = {
            invoiceSequence: {
                upsert: jest.fn()
                    .mockResolvedValueOnce({ lastSeq: 6 })
                    .mockResolvedValueOnce({ lastSeq: 7 }),
                update: jest.fn(),
            },
            invoice: {
                findFirst: jest.fn().mockResolvedValue(null),
                create: jest.fn()
                    .mockRejectedValueOnce(p2002)
                    .mockImplementationOnce(async ({ data }: any) => ({ id: 'inv-2', ...data, items: [] })),
            },
            auditLog: { create: jest.fn().mockResolvedValue({}) },
        };
        mockPrisma.taxRate.findMany.mockResolvedValue([]);
        mockPrisma.$transaction.mockImplementation(async (cb: any) => cb(tx));

        const year = new Date().getFullYear();
        const invoice = await InvoiceService.createInvoice({
            companyId: 'comp-1',
            clientId: 'client-1',
            invoiceDate: new Date(),
            dueDate: new Date(),
            items: [{ description: 'item', quantity: 1, rate: 100 }],
        });

        expect(tx.invoice.create).toHaveBeenCalledTimes(2);
        expect(invoice.invoiceNumber).toBe(`INV-${year}-00007`);
    });
});
