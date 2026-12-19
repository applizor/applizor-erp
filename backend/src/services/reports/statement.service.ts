// D10-T4: Account statement CSV with running balance (spec §3.5).
//
// Data source existing `getGeneralLedger` hai (posted lines only, opening balance
// already normal-direction me computed). Ye service sirf ordering, running balance
// aur CSV rows banata hai - koi query/write apna nahi.
//
// Row cap total CSV rows par hai (opening/closing included, spec §3.0 ka 5000 data
// rows). Closing row sirf tab aati hai jab poora statement fit ho; truncated case me
// controller `X-Export-Truncated: true` set karta hai.

import { getGeneralLedger } from '../accounting.service';
import { CsvCell, parseReportDateRange, REPORT_EXPORT_ROW_CAP } from '../../utils/report';

export const STATEMENT_CSV_HEADERS = [
    'Date',
    'Reference',
    'Description',
    'Debit',
    'Credit',
    'Running Balance',
];

export interface StatementQuery {
    startDate: Date;
    endDate: Date;
    startDateKey: string;
    endDateKey: string;
}

export interface StatementCsv {
    filename: string;
    rows: CsvCell[][];
    truncated: boolean;
}

/** Money 2dp (spec §3.0); -0 ko 0 normalize karta hai. */
const round2 = (value: number): number => {
    const rounded = Math.round((value + Number.EPSILON) * 100) / 100;
    return rounded === 0 ? 0 : rounded;
};

const toCents = (value: number): number => Math.round(value * 100);
const fromCents = (cents: number): number => {
    const value = Math.round(cents) / 100;
    return value === 0 ? 0 : round2(value);
};

/** @db.Date → 'YYYY-MM-DD' (UTC-midnight, no timezone shift). */
const toDateKey = (date: Date): string => date.toISOString().slice(0, 10);

export function parseStatementQuery(query: Record<string, unknown> = {}): StatementQuery {
    const range = parseReportDateRange(query);
    return {
        startDate: range.start,
        endDate: range.end,
        startDateKey: toDateKey(range.start),
        endDateKey: toDateKey(range.end),
    };
}

/**
 * Statement CSV rows (spec §3.5): opening row, date+id ordered lines with running
 * balance (account ki normal direction me), phir closing row (agar fit ho).
 * Cross-company/unknown account par `getGeneralLedger` 'Account not found' throw
 * karta hai - controller usse 404 banata hai.
 */
export const buildStatementCsv = async (
    companyId: string,
    accountId: string,
    query: StatementQuery
): Promise<StatementCsv> => {
    const { account, lines } = await getGeneralLedger(
        companyId,
        accountId,
        query.startDate,
        query.endDate
    );

    // Normal direction: asset/expense Dr−Cr, baaki sab Cr−Dr.
    const normalDirectionIsDebit = ['asset', 'expense'].includes(account.type);
    const openingCents = toCents(Number(account.openingBalance));

    const sortedLines = [...lines].sort((a, b) => {
        const dateDiff = a.journalEntry.date.getTime() - b.journalEntry.date.getTime();
        return dateDiff !== 0 ? dateDiff : a.id.localeCompare(b.id);
    });

    let runningCents = openingCents;
    const lineRows: CsvCell[][] = sortedLines.map((line) => {
        const debit = round2(Number(line.debit));
        const credit = round2(Number(line.credit));
        const deltaCents = toCents(debit) - toCents(credit);
        runningCents += normalDirectionIsDebit ? deltaCents : -deltaCents;

        return [
            toDateKey(line.journalEntry.date),
            line.journalEntry.reference ?? '',
            line.description ?? line.journalEntry.description ?? '',
            debit,
            credit,
            fromCents(runningCents),
        ];
    });

    const openingRow: CsvCell[] = ['Opening Balance', '', '', '', '', fromCents(openingCents)];
    const closingRow: CsvCell[] = ['Closing Balance', '', '', '', '', fromCents(runningCents)];

    const fits = lineRows.length + 2 <= REPORT_EXPORT_ROW_CAP;

    return {
        filename: `statement_${account.code}_${query.startDateKey}_${query.endDateKey}.csv`,
        rows: fits
            ? [openingRow, ...lineRows, closingRow]
            : [openingRow, ...lineRows.slice(0, REPORT_EXPORT_ROW_CAP - 1)],
        truncated: !fits,
    };
};
