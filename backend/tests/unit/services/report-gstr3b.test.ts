// D10-T5: GSTR-3B summary - underlying GSTR-1/GST summary mapping, net computation,
// CSV rows, filename, controller RBAC.
// accounting.service (data sources) mocked hai; real DB integration test alag file me hai.

import {
    generateGstr3bCsv,
    getGstr3b,
    GSTR3B_CSV_HEADERS,
    GSTR3B_NOTE,
    gstr3bCsvRows,
    parseGstr3bQuery,
} from '@/services/reports/gstr3b.service';
import { getGstr3bReport } from '@/controllers/reports/gstr3b.controller';
import { getGstr1Data, getGstSummary } from '@/services/accounting.service';

jest.mock('@/services/accounting.service', () => ({
    __esModule: true,
    default: {},
    getGstr1Data: jest.fn(),
    getGstSummary: jest.fn(),
}));

const gstr1Mock = getGstr1Data as jest.Mock;
const gstSummaryMock = getGstSummary as jest.Mock;

const gstr1Fixture = {
    gstin: '27ABCDE1234F1Z5',
    companyName: 'Acme Pvt Ltd',
    summary: {
        invoiceCount: 3,
        creditNoteCount: 2,
        taxableValue: 1000,
        cgst: 90,
        sgst: 90,
        igst: 45,
        creditNoteTaxableValue: 200,
        creditNoteCgst: 18,
        creditNoteSgst: 18,
        creditNoteIgst: 9,
    },
};

const gstSummaryFixture = {
    summary: {
        CGST: { input: 30, output: 90 },
        SGST: { input: 25, output: 90 },
        IGST: { input: 10, output: 45 },
    },
    b2bTransactions: [],
    b2cTransactions: [],
};

const q = (overrides: Record<string, unknown> = {}) =>
    parseGstr3bQuery({ startDate: '2026-12-01', endDate: '2026-12-31', ...overrides });

const makeRes = () => {
    const res: any = {};
    res.status = jest.fn(() => res);
    res.json = jest.fn(() => res);
    res.setHeader = jest.fn();
    res.send = jest.fn(() => res);
    return res;
};

const adminUser = {
    id: 'user-1',
    companyId: 'company-1',
    roles: [{ role: { name: 'Admin', permissions: [] } }],
};

const makeReq = (queryParams: Record<string, unknown> = {}, user: any = adminUser) =>
    ({ user, query: queryParams }) as any;

beforeEach(() => {
    gstr1Mock.mockResolvedValue(gstr1Fixture);
    gstSummaryMock.mockResolvedValue(gstSummaryFixture);
});

describe('parseGstr3bQuery', () => {
    it('default json; csv accepted', () => {
        expect(q()).toMatchObject({
            startDateKey: '2026-12-01',
            endDateKey: '2026-12-31',
            format: 'json',
        });
        expect(q({ format: 'csv' }).format).toBe('csv');
    });

    it('shared date validation ke exact messages', () => {
        expect(() => parseGstr3bQuery({})).toThrow('startDate and endDate are required');
        expect(() => parseGstr3bQuery({ startDate: '2026-02-30', endDate: '2026-03-01' })).toThrow(
            'startDate and endDate must be valid dates'
        );
        expect(() =>
            parseGstr3bQuery({ startDate: '2026-12-31', endDate: '2026-12-01' })
        ).toThrow('startDate must be before or equal to endDate');
        expect(() =>
            parseGstr3bQuery({ startDate: '2026-01-01', endDate: '2027-01-03' })
        ).toThrow('Date range must not exceed 366 days');
    });

    it('invalid format → exact message', () => {
        expect(() => q({ format: 'pdf' })).toThrow("format must be 'json' or 'csv'");
    });
});

describe('getGstr3b', () => {
    it('underlying values map hote hain aur nets per head compute hote hain', async () => {
        const report = await getGstr3b('company-1', q());

        expect(report.period).toEqual({ startDate: '2026-12-01', endDate: '2026-12-31' });
        expect(report.gstin).toBe('27ABCDE1234F1Z5');
        expect(report.companyName).toBe('Acme Pvt Ltd');
        expect(report.outward).toEqual({
            invoiceCount: 3,
            taxableValue: 1000,
            cgst: 90,
            sgst: 90,
            igst: 45,
        });
        expect(report.creditNotes).toEqual({
            count: 2,
            taxableValue: 200,
            cgst: 18,
            sgst: 18,
            igst: 9,
        });
        expect(report.netOutward).toEqual({ cgst: 72, sgst: 72, igst: 36 });
        expect(report.itc).toEqual({ cgst: 30, sgst: 25, igst: 10 });
        expect(report.netPayable).toEqual({ cgst: 42, sgst: 47, igst: 26 });
        expect(report.note).toBe(GSTR3B_NOTE);
    });

    it('negative net payable allowed (ITC > net outward = credit)', async () => {
        gstSummaryMock.mockResolvedValue({
            ...gstSummaryFixture,
            summary: { ...gstSummaryFixture.summary, CGST: { input: 100, output: 90 } },
        });

        const report = await getGstr3b('company-1', q());

        expect(report.netPayable.cgst).toBe(-28);
    });

    it('data sources companyId + UTC dates ke saath call hote hain', async () => {
        await getGstr3b('company-1', q());

        expect(gstr1Mock).toHaveBeenCalledWith(
            'company-1',
            new Date('2026-12-01T00:00:00.000Z'),
            new Date('2026-12-31T00:00:00.000Z')
        );
        expect(gstSummaryMock).toHaveBeenCalledWith(
            'company-1',
            new Date('2026-12-01T00:00:00.000Z'),
            new Date('2026-12-31T00:00:00.000Z')
        );
    });

    it('missing GSTIN/company name null rahte hain', async () => {
        gstr1Mock.mockResolvedValue({ ...gstr1Fixture, gstin: null, companyName: null });

        const report = await getGstr3b('company-1', q());

        expect(report.gstin).toBeNull();
        expect(report.companyName).toBeNull();
    });
});

describe('CSV', () => {
    it('exact header, rows aur MMYYYY filename', async () => {
        const report = await getGstr3b('company-1', q());
        const { filename, rows } = generateGstr3bCsv(report);

        expect(GSTR3B_CSV_HEADERS).toEqual([
            'Section',
            'Particulars',
            'Taxable Value',
            'CGST',
            'SGST',
            'IGST',
        ]);
        expect(filename).toBe('GSTR3B_122026.csv');
        expect(rows).toEqual([
            ['3.1(a)', 'Outward taxable supplies (invoices)', 1000, 90, 90, 45],
            ['3.1(a)', 'Less: Credit notes', -200, -18, -18, -9],
            ['3.1(a)', 'Net outward supplies', 800, 72, 72, 36],
            ['4(A)(5)', 'ITC availed', '', 30, 25, 10],
            ['5', 'Net tax payable (no cross-utilization)', '', 42, 47, 26],
            ['Meta', GSTR3B_NOTE, '', '', '', ''],
        ]);
    });

    it('filename endDate ke month/year se banta hai', async () => {
        const report = await getGstr3b('company-1', q({ startDate: '2027-01-01', endDate: '2027-01-15' }));

        expect(generateGstr3bCsv(report).filename).toBe('GSTR3B_012027.csv');
    });

    it('zero credit notes par -0 nahi aata', () => {
        const rows = gstr3bCsvRows({
            period: { startDate: '2026-12-01', endDate: '2026-12-31' },
            gstin: null,
            companyName: null,
            outward: { invoiceCount: 0, taxableValue: 0, cgst: 0, sgst: 0, igst: 0 },
            creditNotes: { count: 0, taxableValue: 0, cgst: 0, sgst: 0, igst: 0 },
            netOutward: { cgst: 0, sgst: 0, igst: 0 },
            itc: { cgst: 0, sgst: 0, igst: 0 },
            netPayable: { cgst: 0, sgst: 0, igst: 0 },
            note: GSTR3B_NOTE,
        });

        expect(rows[1]).toEqual(['3.1(a)', 'Less: Credit notes', 0, 0, 0, 0]);
    });
});

describe('getGstr3bReport (controller)', () => {
    it('Accounting.read ke bina 403 Access denied, sources call nahi hote', async () => {
        const res = makeRes();

        await getGstr3bReport(
            makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }, { companyId: 'company-1', roles: [] }),
            res
        );

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Access denied' });
        expect(gstr1Mock).not.toHaveBeenCalled();
        expect(gstSummaryMock).not.toHaveBeenCalled();
    });

    it('invalid date → 400 exact message', async () => {
        const res = makeRes();

        await getGstr3bReport(makeReq({ startDate: '2026-13-01', endDate: '2026-12-31' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'startDate and endDate must be valid dates' });
    });

    it('JSON success path report deta hai', async () => {
        const res = makeRes();

        await getGstr3bReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }), res);

        expect(res.json).toHaveBeenCalledWith(
            expect.objectContaining({
                netOutward: { cgst: 72, sgst: 72, igst: 36 },
                netPayable: { cgst: 42, sgst: 47, igst: 26 },
                note: GSTR3B_NOTE,
            })
        );
    });

    it('format=csv par BOM, header, Meta row aur filename', async () => {
        const res = makeRes();

        await getGstr3bReport(
            makeReq({ startDate: '2026-12-01', endDate: '2026-12-31', format: 'csv' }),
            res
        );

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('GSTR3B_122026.csv')
        );
        const body = (res.send as jest.Mock).mock.calls[0][0] as string;
        expect(body.startsWith('\uFEFF')).toBe(true);
        expect(body).toContain('"Section","Particulars","Taxable Value","CGST","SGST","IGST"');
        expect(body).toContain('"3.1(a)","Less: Credit notes","-200","-18","-18","-9"');
        expect(body).toContain(`"Meta","${GSTR3B_NOTE}","","","",""`);
    });

    it('unexpected source error par 500 generic message', async () => {
        gstr1Mock.mockRejectedValue(new Error('db down'));
        const res = makeRes();

        await getGstr3bReport(makeReq({ startDate: '2026-12-01', endDate: '2026-12-31' }), res);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ error: 'Failed to generate GSTR-3B report' });
    });
});
