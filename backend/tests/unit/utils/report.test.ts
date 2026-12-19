import {
    parseReportDateRange,
    REPORT_EXPORT_ROW_CAP,
    REPORT_MAX_RANGE_DAYS,
    ReportValidationError,
    sendCsv,
    toCsv,
} from '@/utils/report';
import { generateGstr1Csv } from '@/services/accounting.service';

// D10-T1: shared report helpers - date-range validation (spec §3.0) + CSV hardening.

describe('report constants', () => {
    it('spec values export hote hain', () => {
        expect(REPORT_MAX_RANGE_DAYS).toBe(366);
        expect(REPORT_EXPORT_ROW_CAP).toBe(5000);
    });
});

describe('parseReportDateRange', () => {
    // Exact message nikalne ke liye: substring match ke bajaye poora message check hota hai.
    const rangeError = (query: Record<string, unknown>): string => {
        try {
            parseReportDateRange(query);
        } catch (error) {
            expect(error).toBeInstanceOf(ReportValidationError);
            expect((error as ReportValidationError).statusCode).toBe(400);
            return (error as Error).message;
        }
        throw new Error('Expected parseReportDateRange to reject');
    };

    it('valid range → UTC-midnight {start,end} (no timezone shift)', () => {
        const range = parseReportDateRange({ startDate: '2026-12-01', endDate: '2026-12-31' });

        expect(range).toEqual({
            start: new Date('2026-12-01T00:00:00.000Z'),
            end: new Date('2026-12-31T00:00:00.000Z'),
        });
    });

    it('missing startDate/endDate → exact required message', () => {
        expect(rangeError({})).toBe('startDate and endDate are required');
        expect(rangeError({ startDate: '2026-12-01' })).toBe('startDate and endDate are required');
        expect(rangeError({ endDate: '2026-12-01' })).toBe('startDate and endDate are required');
        expect(rangeError({ startDate: '', endDate: '2026-12-01' })).toBe('startDate and endDate are required');
        // Repeated query param (array) bhi required treat hota hai.
        expect(rangeError({ startDate: ['2026-12-01'], endDate: '2026-12-31' }))
            .toBe('startDate and endDate are required');
    });

    it('invalid format ya rollover date → exact valid-dates message', () => {
        expect(rangeError({ startDate: '01/12/2026', endDate: '2026-12-31' }))
            .toBe('startDate and endDate must be valid dates');
        expect(rangeError({ startDate: '2026-12-01', endDate: '2026-1-1' }))
            .toBe('startDate and endDate must be valid dates');
        expect(rangeError({ startDate: '2026-02-30', endDate: '2026-12-31' }))
            .toBe('startDate and endDate must be valid dates');
        expect(rangeError({ startDate: '2026-13-01', endDate: '2026-12-31' }))
            .toBe('startDate and endDate must be valid dates');
        expect(rangeError({ startDate: 'abc', endDate: '2026-12-31' }))
            .toBe('startDate and endDate must be valid dates');
    });

    it('reversed range → exact order message', () => {
        expect(rangeError({ startDate: '2026-12-31', endDate: '2026-12-01' }))
            .toBe('startDate must be before or equal to endDate');
    });

    it('367-day range reject, exactly 366 days accepted', () => {
        // 2026-01-01 → 2027-01-03 = 367 days
        expect(rangeError({ startDate: '2026-01-01', endDate: '2027-01-03' }))
            .toBe('Date range must not exceed 366 days');

        // 2026-01-01 → 2027-01-02 = 366 days (boundary accepted)
        const range = parseReportDateRange({ startDate: '2026-01-01', endDate: '2027-01-02' });
        expect(range.start.toISOString()).toBe('2026-01-01T00:00:00.000Z');
        expect(range.end.toISOString()).toBe('2027-01-02T00:00:00.000Z');
    });

    it('same day accepted', () => {
        const range = parseReportDateRange({ startDate: '2026-12-01', endDate: '2026-12-01' });
        expect(range.start.getTime()).toBe(range.end.getTime());
    });
});

describe('toCsv', () => {
    it('har cell quote karta hai aur exactly ek BOM lagata hai', () => {
        const csv = toCsv(['Date', 'Amount'], [['2026-12-01', 1250.5]]);

        expect(csv).toBe('\uFEFF"Date","Amount"\n"2026-12-01","1250.5"');
        expect(csv.split('\uFEFF')).toHaveLength(2); // BOM exactly once
    });

    it.each(['=', '+', '-', '@'])("'%s' se shuru hone wala string cell formula-escaped hota hai", (marker) => {
        const csv = toCsv(['Description'], [[`${marker}SUM(A1:A2)`]]);

        expect(csv).toBe(`\uFEFF"Description"\n"'${marker}SUM(A1:A2)"`);
    });

    it('numbers numeric rahte hain (koi apostrophe prefix nahi)', () => {
        const csv = toCsv(['Debit', 'Credit'], [[-500.25, 0]]);

        expect(csv).toBe('\uFEFF"Debit","Credit"\n"-500.25","0"');
    });

    it('inner quotes double hote hain', () => {
        const csv = toCsv(['Note'], [['He said "hi"']]);

        expect(csv).toBe('\uFEFF"Note"\n"He said ""hi"""');
    });

    it('null/undefined empty cell bante hain', () => {
        expect(toCsv(['A', 'B'], [[null, undefined]])).toBe('\uFEFF"A","B"\n"",""');
    });

    it('empty rows → sirf header (BOM ke saath)', () => {
        expect(toCsv(['Date', 'Amount'], [])).toBe('\uFEFF"Date","Amount"');
    });
});

describe('sendCsv', () => {
    const makeRes = () => ({ setHeader: jest.fn(), send: jest.fn() });

    it('cap ke andar: headers set, koi truncation header nahi', () => {
        const res = makeRes();

        sendCsv(res, { filename: 'day-book_2026-12-01_2026-12-31.csv', headers: ['A'], rows: [['x']] });

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('filename="day-book_2026-12-01_2026-12-31.csv"')
        );
        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', expect.anything());
        expect(res.send).toHaveBeenCalledWith('\uFEFF"A"\n"x"');
    });

    it('exactly cap rows par truncation header nahi (sirf cap se zyada par)', () => {
        const res = makeRes();
        const rows = Array.from({ length: REPORT_EXPORT_ROW_CAP }, (_, i) => [i]);

        sendCsv(res, { filename: 'r.csv', headers: ['N'], rows });

        expect(res.setHeader).not.toHaveBeenCalledWith('X-Export-Truncated', expect.anything());
    });

    it('cap se zyada rows → truncate + X-Export-Truncated: true', () => {
        const res = makeRes();
        const rows = Array.from({ length: REPORT_EXPORT_ROW_CAP + 1 }, (_, i) => [i]);

        sendCsv(res, { filename: 'r.csv', headers: ['N'], rows });

        expect(res.setHeader).toHaveBeenCalledWith('X-Export-Truncated', 'true');
        const body = res.send.mock.calls[0][0] as string;
        expect(body.split('\n')).toHaveLength(1 + REPORT_EXPORT_ROW_CAP); // header + capped rows
    });

    it('filename bina .csv ke ho to extension add hota hai', () => {
        const res = makeRes();

        sendCsv(res, { filename: 'attendance-register_2026-12', headers: ['A'], rows: [] });

        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('filename="attendance-register_2026-12.csv"')
        );
    });
});

describe('accounting CSV hardening (D10-T1)', () => {
    const gstr1Fixture = {
        b2b: [{
            invoiceNumber: 'INV-2026-00001',
            invoiceDate: '2026-12-01',
            clientName: '=Cmd|calc',
            clientGstin: '27ABCDE1234F1Z5',
            placeOfSupply: 'MH',
            taxableValue: 100,
            cgst: 9,
            sgst: 9,
            igst: 0,
            totalTax: 18,
            invoiceValue: 118,
        }],
        b2cs: [],
        cdnr: [],
        cdnur: [],
    } as any;

    it('formula marker se shuru hone wala accounting CSV cell apostrophe prefix pata hai', () => {
        const [, dataRow] = generateGstr1Csv(gstr1Fixture).split('\n');

        expect(dataRow).toContain('"\'=Cmd|calc"');
    });

    it('numeric cells accounting CSV me numeric rehte hain', () => {
        const [, dataRow] = generateGstr1Csv(gstr1Fixture).split('\n');

        expect(dataRow).toContain('"100"');
        expect(dataRow).toContain('"118"');
        expect(dataRow).not.toContain('"\'100"');
    });
});
