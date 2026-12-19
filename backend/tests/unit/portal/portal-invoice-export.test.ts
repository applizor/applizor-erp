/**
 * D9-9: portal invoice CSV export hardening — UTF-8 BOM, formula injection
 * escape on text cells, numeric total untouched, existing column order.
 */
import prisma from '@/prisma/client';
import { exportInvoices } from '@/controllers/portal.controller';

jest.mock('@/prisma/client', () => ({
    invoice: { findMany: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/notification.service', () => ({ NotificationService: {} }));
jest.mock('@/services/permission.service', () => ({ PermissionService: {} }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    return res;
};

describe('portal invoice CSV export', () => {
    it('BOM ke saath CSV deta hai, text cells escape hoti hain, total numeric rehta hai', async () => {
        (prisma.invoice.findMany as jest.Mock).mockResolvedValue([
            {
                invoiceNumber: '=INV-1', invoiceDate: new Date('2026-01-02T00:00:00Z'),
                project: { name: '+Alpha' }, status: '@open', total: -500, currency: 'INR',
            },
        ]);

        const res = mockRes();
        await exportInvoices({ clientId: 'client-1', query: {} } as any, res);

        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv.startsWith('\uFEFF')).toBe(true);
        const body = csv.slice(1);
        // Column order unchanged (portal UI isi par depend karta hai).
        expect(body.split('\n')[0]).toBe('Invoice Number,Date,Project,Status,Total,Currency');
        expect(body).toContain(`"'=INV-1"`);
        expect(body).toContain(`"'+Alpha"`);
        expect(body).toContain(`'@open`);
        expect(body).toContain(`,-500,INR`); // negative total numeric, escape nahi
    });

    it('koi invoice na ho to sirf header line BOM ke saath aati hai', async () => {
        (prisma.invoice.findMany as jest.Mock).mockResolvedValue([]);

        const res = mockRes();
        await exportInvoices({ clientId: 'client-1', query: {} } as any, res);

        const csv: string = (res.send as jest.Mock).mock.calls[0][0];
        expect(csv).toBe('\uFEFFInvoice Number,Date,Project,Status,Total,Currency');
    });
});
