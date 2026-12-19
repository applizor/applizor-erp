// D10-T5: GSTR-3B summary (spec §3.6).
//
// Ye filing-ready return nahi hai - outward (GSTR-1 invoice data), credit notes
// aur ITC (GST input accounts) ka summary aid hai. Koi cross-head utilization
// apply nahi hoti; negative net payable ka matlab credit hai.
//
// Read-only: sirf existing `getGstr1Data` + `getGstSummary` call hote hain.

import {
    getGstr1Data,
    getGstSummary,
} from '../accounting.service';
import { CsvCell, parseReportDateRange, ReportValidationError } from '../../utils/report';

export const GSTR3B_NOTE = 'Summary aid only - not a filing-ready GSTR-3B return.';

export const GSTR3B_CSV_HEADERS = [
    'Section',
    'Particulars',
    'Taxable Value',
    'CGST',
    'SGST',
    'IGST',
];

export interface Gstr3bQuery {
    startDate: Date;
    endDate: Date;
    startDateKey: string;
    endDateKey: string;
    format: 'json' | 'csv';
}

export interface Gstr3bTaxHeads {
    cgst: number;
    sgst: number;
    igst: number;
}

export interface Gstr3bOutward {
    invoiceCount: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
}

export interface Gstr3bCreditNotes {
    count: number;
    taxableValue: number;
    cgst: number;
    sgst: number;
    igst: number;
}

export interface Gstr3bReport {
    period: { startDate: string; endDate: string };
    gstin: string | null;
    companyName: string | null;
    outward: Gstr3bOutward;
    creditNotes: Gstr3bCreditNotes;
    netOutward: Gstr3bTaxHeads;
    itc: Gstr3bTaxHeads;
    netPayable: Gstr3bTaxHeads;
    note: string;
}

/** Money 2dp (spec §3.0); -0 ko 0 normalize karta hai. */
const round2 = (value: number): number => {
    const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
    return rounded === 0 ? 0 : rounded;
};

const negate = (value: number): number => (value === 0 ? 0 : -value);

const toDateKey = (date: Date): string => date.toISOString().slice(0, 10);

export function parseGstr3bQuery(query: Record<string, unknown> = {}): Gstr3bQuery {
    const range = parseReportDateRange(query);

    let format: 'json' | 'csv' = 'json';
    if (query.format !== undefined) {
        if (typeof query.format !== 'string' || !['json', 'csv'].includes(query.format)) {
            throw new ReportValidationError("format must be 'json' or 'csv'");
        }
        format = query.format as 'json' | 'csv';
    }

    return {
        startDate: range.start,
        endDate: range.end,
        startDateKey: toDateKey(range.start),
        endDateKey: toDateKey(range.end),
        format,
    };
}

/**
 * GSTR-3B summary (spec §3.6): outward/credit notes GSTR-1 invoice data se,
 * ITC posted GST input accounts se. netOutward = outward − creditNotes,
 * netPayable = netOutward − itc (per head, negative = credit).
 */
export const getGstr3b = async (
    companyId: string,
    query: Gstr3bQuery
): Promise<Gstr3bReport> => {
    const [gstr1, gstSummary] = await Promise.all([
        getGstr1Data(companyId, query.startDate, query.endDate),
        getGstSummary(companyId, query.startDate, query.endDate),
    ]);

    const outward: Gstr3bOutward = {
        invoiceCount: gstr1.summary.invoiceCount,
        taxableValue: round2(gstr1.summary.taxableValue),
        cgst: round2(gstr1.summary.cgst),
        sgst: round2(gstr1.summary.sgst),
        igst: round2(gstr1.summary.igst),
    };

    const creditNotes: Gstr3bCreditNotes = {
        count: gstr1.summary.creditNoteCount,
        taxableValue: round2(gstr1.summary.creditNoteTaxableValue),
        cgst: round2(gstr1.summary.creditNoteCgst),
        sgst: round2(gstr1.summary.creditNoteSgst),
        igst: round2(gstr1.summary.creditNoteIgst),
    };

    const itc: Gstr3bTaxHeads = {
        cgst: round2(gstSummary.summary.CGST?.input ?? 0),
        sgst: round2(gstSummary.summary.SGST?.input ?? 0),
        igst: round2(gstSummary.summary.IGST?.input ?? 0),
    };

    const netOutward: Gstr3bTaxHeads = {
        cgst: round2(outward.cgst - creditNotes.cgst),
        sgst: round2(outward.sgst - creditNotes.sgst),
        igst: round2(outward.igst - creditNotes.igst),
    };

    const netPayable: Gstr3bTaxHeads = {
        cgst: round2(netOutward.cgst - itc.cgst),
        sgst: round2(netOutward.sgst - itc.sgst),
        igst: round2(netOutward.igst - itc.igst),
    };

    return {
        period: { startDate: query.startDateKey, endDate: query.endDateKey },
        gstin: gstr1.gstin ?? null,
        companyName: gstr1.companyName ?? null,
        outward,
        creditNotes,
        netOutward,
        itc,
        netPayable,
        note: GSTR3B_NOTE,
    };
};

/** CSV rows (spec §3.6): outward, credit notes (negated), net, ITC, net payable, Meta. */
export const gstr3bCsvRows = (report: Gstr3bReport): CsvCell[][] => [
    [
        '3.1(a)',
        'Outward taxable supplies (invoices)',
        report.outward.taxableValue,
        report.outward.cgst,
        report.outward.sgst,
        report.outward.igst,
    ],
    [
        '3.1(a)',
        'Less: Credit notes',
        negate(report.creditNotes.taxableValue),
        negate(report.creditNotes.cgst),
        negate(report.creditNotes.sgst),
        negate(report.creditNotes.igst),
    ],
    [
        '3.1(a)',
        'Net outward supplies',
        round2(report.outward.taxableValue - report.creditNotes.taxableValue),
        report.netOutward.cgst,
        report.netOutward.sgst,
        report.netOutward.igst,
    ],
    ['4(A)(5)', 'ITC availed', '', report.itc.cgst, report.itc.sgst, report.itc.igst],
    [
        '5',
        'Net tax payable (no cross-utilization)',
        '',
        report.netPayable.cgst,
        report.netPayable.sgst,
        report.netPayable.igst,
    ],
    ['Meta', GSTR3B_NOTE, '', '', '', ''],
];

export const generateGstr3bCsv = (
    report: Gstr3bReport
): { filename: string; rows: CsvCell[][] } => ({
    // Existing GSTR1_<period> convention: MMYYYY endDate se.
    filename: `GSTR3B_${report.period.endDate.slice(5, 7)}${report.period.endDate.slice(0, 4)}.csv`,
    rows: gstr3bCsvRows(report),
});
