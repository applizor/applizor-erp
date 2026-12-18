import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getGstr1Data, generateGstr1Csv } from '@/services/accounting.service';
import { getGstr1Export } from '@/controllers/accounting.controller';

// D4: GSTR-1 export - invoice-based B2B/B2CS split, applied credit notes in
// CDNR/CDNUR, period format, CSV rows aur controller validation.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn() },
        invoice: { findMany: jest.fn() },
        creditNote: { findMany: jest.fn() }
    }
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() }
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.set = jest.fn().mockReturnValue(res);
    return res;
};

const callerReq = (overrides: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body: {},
    params: {},
    query: {},
    headers: {},
    ...overrides
} as any);

const invoiceRow = (overrides: any = {}) => ({
    id: 'inv-1',
    invoiceNumber: 'INV-2026-00001',
    invoiceDate: new Date('2026-06-10'),
    status: 'sent',
    subtotal: 1000,
    total: 1180,
    client: { name: 'Acme', gstin: '27BBBBB0000B1Z5', state: 'Maharashtra' },
    items: [
        {
            appliedTaxes: [
                { name: 'CGST', percentage: 9, amount: 90 },
                { name: 'SGST', percentage: 9, amount: 90 }
            ]
        }
    ],
    ...overrides
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ gstin: '27AAAAA0000A1Z5', name: 'My Co' });
    (prisma.invoice.findMany as jest.Mock).mockResolvedValue([
        invoiceRow(),
        invoiceRow({
            id: 'inv-2',
            invoiceNumber: 'INV-2026-00002',
            subtotal: 500,
            total: 590,
            client: { name: 'Walk-in', gstin: null, state: null },
            items: [
                {
                    appliedTaxes: [
                        { name: 'CGST', percentage: 9, amount: 45 },
                        { name: 'SGST', percentage: 9, amount: 45 }
                    ]
                }
            ]
        })
    ]);
    (prisma.creditNote.findMany as jest.Mock).mockResolvedValue([
        {
            creditNoteNumber: 'CN-2026-00001',
            creditNoteDate: new Date('2026-06-15'),
            reason: 'Return',
            amount: 100,
            taxAmount: 18,
            totalAmount: 118,
            taxBreakup: [{ name: 'IGST', amount: 18 }],
            invoice: null,
            client: { name: 'Walk-in', gstin: null }
        }
    ]);
});

describe('getGstr1Data', () => {
    it('splits B2B vs B2CS, aggregates B2C by rate and includes applied credit notes', async () => {
        const data = await getGstr1Data('comp-1', new Date('2026-06-01'), new Date('2026-06-30'));

        expect(prisma.invoice.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({
                companyId: 'comp-1',
                status: { in: ['sent', 'paid', 'partial'] }
            })
        }));
        expect(prisma.creditNote.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'comp-1', status: 'applied' })
        }));

        expect(data.gstin).toBe('27AAAAA0000A1Z5');
        expect(data.period).toBe('062026');
        expect(data.b2b).toHaveLength(1);
        expect(data.b2b[0]).toEqual(expect.objectContaining({
            invoiceNumber: 'INV-2026-00001',
            clientGstin: '27BBBBB0000B1Z5',
            cgst: 90,
            sgst: 90,
            igst: 0,
            totalTax: 180
        }));
        expect(data.b2cs).toHaveLength(1);
        expect(data.b2cs[0]).toEqual(expect.objectContaining({ taxRate: 18, taxableValue: 500, totalTax: 90 }));
        expect(data.cdnur).toHaveLength(1);
        expect(data.cdnr).toHaveLength(0);
        expect(data.cdnur[0]).toEqual(expect.objectContaining({ creditNoteNumber: 'CN-2026-00001', igst: 18 }));

        expect(data.summary).toEqual(expect.objectContaining({
            invoiceCount: 2,
            b2bCount: 1,
            creditNoteCount: 1,
            taxableValue: 1500,
            cgst: 135,
            sgst: 135,
            totalTax: 270,
            creditNoteTaxableValue: 100,
            creditNoteIgst: 18
        }));
    });

    it('classifies credit notes with client GSTIN into CDNR', async () => {
        (prisma.creditNote.findMany as jest.Mock).mockResolvedValue([
            {
                creditNoteNumber: 'CN-2026-00002',
                creditNoteDate: new Date('2026-06-16'),
                reason: 'Rate difference',
                amount: 200,
                taxAmount: 36,
                totalAmount: 236,
                taxBreakup: [{ name: 'CGST', amount: 18 }, { name: 'SGST', amount: 18 }],
                invoice: { client: { name: 'Acme', gstin: '27BBBBB0000B1Z5' } },
                client: null
            }
        ]);

        const data = await getGstr1Data('comp-1', new Date('2026-06-01'), new Date('2026-06-30'));
        expect(data.cdnr).toHaveLength(1);
        expect(data.cdnr[0]).toEqual(expect.objectContaining({ cgst: 18, sgst: 18 }));
        expect(data.cdnur).toHaveLength(0);
    });
});

describe('generateGstr1Csv', () => {
    it('writes B2B, B2CS and CDN sections', async () => {
        const data = await getGstr1Data('comp-1', new Date('2026-06-01'), new Date('2026-06-30'));
        const csv = generateGstr1Csv(data);
        const lines = csv.split('\n');
        expect(lines[0]).toContain('Section');
        expect(csv).toContain('"B2B","INV-2026-00001"');
        expect(csv).toContain('"B2CS","B2CS-18"');
        expect(csv).toContain('"CDNUR","CN-2026-00001"');
    });
});

describe('getGstr1Export controller', () => {
    it('requires startDate and endDate', async () => {
        const res = mockRes();
        await getGstr1Export(callerReq({ query: {} }), res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('rejects invalid dates and ranges', async () => {
        const res = mockRes();
        await getGstr1Export(callerReq({ query: { startDate: 'nope', endDate: '2026-06-30' } }), res);
        expect(res.status).toHaveBeenCalledWith(400);

        const res2 = mockRes();
        await getGstr1Export(callerReq({ query: { startDate: '2026-07-01', endDate: '2026-06-30' } }), res2);
        expect(res2.status).toHaveBeenCalledWith(400);
    });

    it('rejects unknown format', async () => {
        const res = mockRes();
        await getGstr1Export(callerReq({
            query: { startDate: '2026-06-01', endDate: '2026-06-30', format: 'xml' }
        }), res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('returns JSON data by default', async () => {
        const res = mockRes();
        await getGstr1Export(callerReq({ query: { startDate: '2026-06-01', endDate: '2026-06-30' } }), res);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ period: '062026', gstin: '27AAAAA0000A1Z5' }));
    });

    it('returns a BOM-prefixed CSV attachment', async () => {
        const res = mockRes();
        await getGstr1Export(callerReq({
            query: { startDate: '2026-06-01', endDate: '2026-06-30', format: 'csv' }
        }), res);

        expect(res.set).toHaveBeenCalledWith(expect.objectContaining({
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="GSTR1_062026.csv"'
        }));
        expect(res.send).toHaveBeenCalledWith(expect.stringContaining('\uFEFF'));
    });

    it('returns 403 without Accounting.read permission', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();
        await getGstr1Export(callerReq({ query: { startDate: '2026-06-01', endDate: '2026-06-30' } }), res);
        expect(res.status).toHaveBeenCalledWith(403);
    });
});
