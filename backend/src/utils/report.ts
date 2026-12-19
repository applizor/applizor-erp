// D10-T1: shared report helpers.
//
// Har report controller date-range validation aur CSV quoting yahi se leta hai -
// koi controller apna validation/quoting copy na kare (spec §3.0).

import { Response } from 'express';
import { escapeCsvFormula, withCsvBom } from './csv';
import { buildContentDisposition } from './http';
import { dateKeyToDateOnly } from '../services/locale.service';

/** Date-ranged reports ka max span: `end - start` <= 366 days (leap financial year fits). */
export const REPORT_MAX_RANGE_DAYS = 366;

/** Line/row-level CSV exports ka data-row cap; isse zyada rows truncate hoti hain. */
export const REPORT_EXPORT_ROW_CAP = 5000;

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const DATE_KEY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export interface ReportDateRange {
    start: Date;
    end: Date;
}

/** 400-worthy report input error; controllers ise `400 { error: message }` me map karte hain. */
export class ReportValidationError extends Error {
    readonly statusCode = 400;

    constructor(message: string) {
        super(message);
        this.name = 'ReportValidationError';
    }
}

const asDateKey = (value: unknown): string | null => (typeof value === 'string' ? value : null);

/** 'YYYY-MM-DD' → UTC-midnight Date, sirf real calendar dates ke liye (rollover reject). */
const parseDateKey = (key: string): Date | null => {
    if (!DATE_KEY_PATTERN.test(key)) return null;
    const [year, month, day] = key.split('-').map(Number);
    const date = dateKeyToDateOnly(key);
    // 2026-02-30 jaise rollover dates reject: parsed components round-trip match karein.
    if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) {
        return null;
    }
    return date;
};

/**
 * `startDate`/`endDate` query params validate karke UTC-midnight dates return karta hai
 * (@db.Date columns ke liye, no timezone shift). Validation order + messages spec §3.0
 * ke exact hain.
 */
export function parseReportDateRange(query: { startDate?: unknown; endDate?: unknown }): ReportDateRange {
    const startKey = asDateKey(query?.startDate);
    const endKey = asDateKey(query?.endDate);

    if (!startKey || !endKey) {
        throw new ReportValidationError('startDate and endDate are required');
    }

    const start = parseDateKey(startKey);
    const end = parseDateKey(endKey);
    if (!start || !end) {
        throw new ReportValidationError('startDate and endDate must be valid dates');
    }

    if (start.getTime() > end.getTime()) {
        throw new ReportValidationError('startDate must be before or equal to endDate');
    }

    if ((end.getTime() - start.getTime()) / MS_PER_DAY > REPORT_MAX_RANGE_DAYS) {
        throw new ReportValidationError('Date range must not exceed 366 days');
    }

    return { start, end };
}

export type CsvCell = string | number | boolean | null | undefined;

const quoteCsvCell = (value: CsvCell): string => {
    // String cells pehle formula-injection ke liye neutralized, phir har cell quoted.
    const safe = escapeCsvFormula(value ?? '');
    return `"${String(safe).replace(/"/g, '""')}"`;
};

/** headers + rows → single-BOM UTF-8 CSV; har cell quoted, string cells formula-escaped. */
export function toCsv(headers: string[], rows: CsvCell[][]): string {
    const lines = [headers, ...rows].map((row) => row.map(quoteCsvCell).join(','));
    return withCsvBom(lines.join('\n'));
}

/**
 * CSV response bhejta hai: Content-Type/Disposition set, cap se zyada rows truncate
 * (`X-Export-Truncated: true` sirf tab jab rows cap se zyada hon).
 */
export const sendCsv = (
    res: Pick<Response, 'setHeader' | 'send'>,
    { filename, headers, rows }: { filename: string; headers: string[]; rows: CsvCell[][] }
) => {
    const truncated = rows.length > REPORT_EXPORT_ROW_CAP;
    const dataRows = truncated ? rows.slice(0, REPORT_EXPORT_ROW_CAP) : rows;
    const csvFilename = filename.toLowerCase().endsWith('.csv') ? filename : `${filename}.csv`;

    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', buildContentDisposition(csvFilename));
    if (truncated) res.setHeader('X-Export-Truncated', 'true');

    return res.send(toCsv(headers, dataRows));
};
