// D10-T2: Day book report (spec §3.1) - date-ranged, filtered, paginated JSON + CSV.
//
// Validation aur CSV hardening shared helpers (`utils/report.ts`, T1) se aati hai;
// ye service sirf day-book specific filters, queries aur row mapping karta hai.
// Read-only: koi write/upsert/ensureAccount nahi.

import { Prisma } from '@prisma/client';
import prisma from '../../prisma/client';
import {
    CsvCell,
    parseReportDateRange,
    REPORT_EXPORT_ROW_CAP,
    ReportValidationError,
} from '../../utils/report';

export const DAY_BOOK_STATUSES = ['posted', 'draft', 'all'] as const;
export type DayBookStatus = (typeof DAY_BOOK_STATUSES)[number];

export const DAY_BOOK_CSV_HEADERS = [
    'Date',
    'Entry ID',
    'Reference',
    'Description',
    'Status',
    'Account Code',
    'Account Name',
    'Line Description',
    'Debit',
    'Credit',
];

const MAX_SEARCH_LENGTH = 100;
const DEFAULT_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 200;

export interface DayBookQuery {
    startDate: Date;
    endDate: Date;
    startDateKey: string;
    endDateKey: string;
    accountId: string | null;
    search: string | null;
    status: DayBookStatus;
    page: number;
    limit: number;
    format: 'json' | 'csv';
}

export interface DayBookLine {
    id: string;
    accountId: string;
    code: string;
    name: string;
    description: string | null;
    debit: number;
    credit: number;
}

export interface DayBookEntry {
    id: string;
    date: string;
    reference: string | null;
    description: string | null;
    status: string;
    totalDebit: number;
    totalCredit: number;
    lines: DayBookLine[];
}

export interface DayBookReport {
    period: { startDate: string; endDate: string };
    filters: { accountId: string | null; search: string | null; status: DayBookStatus };
    totals: { debit: number; credit: number; entryCount: number; lineCount: number };
    entries: DayBookEntry[];
    pagination: { page: number; limit: number; total: number; totalPages: number };
}

export interface DayBookCsv {
    filename: string;
    rows: CsvCell[][];
}

/** Money 2dp: spec §3.0 formula (float drift ke bina). */
const round2 = (value: number): number => Math.round((value + Number.EPSILON) * 100) / 100;

/** @db.Date → 'YYYY-MM-DD' (UTC-midnight, no timezone shift). */
const toDateKey = (date: Date): string => date.toISOString().slice(0, 10);

const parseInteger = (value: unknown, fallback: number): number => {
    if (typeof value !== 'string' || value.trim() === '') return fallback;
    const parsed = Number(value);
    return Number.isFinite(parsed) ? Math.trunc(parsed) : fallback;
};

/**
 * Query params validate/normalize karta hai (spec §3.0 order + §3.1 defaults).
 * Invalid input par `ReportValidationError` (controller 400 JSON me map karta hai).
 */
export function parseDayBookQuery(query: Record<string, unknown> = {}): DayBookQuery {
    // §3.0 order: date range pehle (required → valid → order → max range).
    const range = parseReportDateRange(query);

    let status: DayBookStatus = 'posted';
    if (query.status !== undefined) {
        if (
            typeof query.status !== 'string' ||
            !DAY_BOOK_STATUSES.includes(query.status as DayBookStatus)
        ) {
            throw new ReportValidationError('status must be one of posted, draft, all');
        }
        status = query.status as DayBookStatus;
    }

    let format: 'json' | 'csv' = 'json';
    if (query.format !== undefined) {
        if (typeof query.format !== 'string' || !['json', 'csv'].includes(query.format)) {
            throw new ReportValidationError("format must be 'json' or 'csv'");
        }
        format = query.format as 'json' | 'csv';
    }

    const search =
        typeof query.search === 'string'
            ? query.search.trim().slice(0, MAX_SEARCH_LENGTH) || null
            : null;

    const accountId =
        typeof query.accountId === 'string' && query.accountId.trim() !== ''
            ? query.accountId.trim()
            : null;

    const page = Math.max(1, parseInteger(query.page, 1));
    const limit = Math.min(
        MAX_PAGE_SIZE,
        Math.max(1, parseInteger(query.limit, DEFAULT_PAGE_SIZE))
    );

    return {
        startDate: range.start,
        endDate: range.end,
        startDateKey: toDateKey(range.start),
        endDateKey: toDateKey(range.end),
        accountId,
        search,
        status,
        page,
        limit,
        format,
    };
}

/**
 * Entry-level scope (company + date + status + search). Lines ke nested filter me
 * bhi yahi scope use hota hai, isliye `lines.some` sirf entry where me add hota hai.
 */
const buildEntryScope = (
    companyId: string,
    query: DayBookQuery
): Prisma.JournalEntryWhereInput => ({
    companyId,
    date: { gte: query.startDate, lte: query.endDate },
    ...(query.status === 'all' ? {} : { status: query.status }),
    ...(query.search
        ? {
              OR: [
                  { reference: { contains: query.search, mode: 'insensitive' } },
                  { description: { contains: query.search, mode: 'insensitive' } },
              ],
          }
        : {}),
});

const buildEntryWhere = (
    companyId: string,
    query: DayBookQuery
): Prisma.JournalEntryWhereInput => ({
    ...buildEntryScope(companyId, query),
    ...(query.accountId ? { lines: { some: { accountId: query.accountId } } } : {}),
});

const buildLineWhere = (
    companyId: string,
    query: DayBookQuery
): Prisma.JournalEntryLineWhereInput => ({
    ...(query.accountId ? { accountId: query.accountId } : {}),
    journalEntry: buildEntryScope(companyId, query),
});

/**
 * Paginated day book JSON (spec §3.1). Totals poori filtered range par DB aggregate
 * se aate hain, current page par nahi.
 */
export const getDayBook = async (
    companyId: string,
    query: DayBookQuery
): Promise<DayBookReport> => {
    const entryWhere = buildEntryWhere(companyId, query);
    const lineWhere = buildLineWhere(companyId, query);

    const [entryCount, lineAgg, entries] = await Promise.all([
        prisma.journalEntry.count({ where: entryWhere }),
        prisma.journalEntryLine.aggregate({
            where: lineWhere,
            _sum: { debit: true, credit: true },
            _count: true,
        }),
        prisma.journalEntry.findMany({
            where: entryWhere,
            orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
            skip: (query.page - 1) * query.limit,
            take: query.limit,
            include: {
                lines: {
                    ...(query.accountId ? { where: { accountId: query.accountId } } : {}),
                    orderBy: [{ account: { code: 'asc' } }, { id: 'asc' }],
                    include: { account: { select: { id: true, code: true, name: true } } },
                },
            },
        }),
    ]);

    const mappedEntries: DayBookEntry[] = entries.map((entry) => {
        const lines: DayBookLine[] = entry.lines.map((line) => ({
            id: line.id,
            accountId: line.accountId,
            code: line.account.code,
            name: line.account.name,
            description: line.description,
            debit: round2(Number(line.debit)),
            credit: round2(Number(line.credit)),
        }));

        return {
            id: entry.id,
            date: toDateKey(entry.date),
            reference: entry.reference,
            description: entry.description,
            status: entry.status,
            totalDebit: round2(lines.reduce((sum, line) => sum + line.debit, 0)),
            totalCredit: round2(lines.reduce((sum, line) => sum + line.credit, 0)),
            lines,
        };
    });

    return {
        period: { startDate: query.startDateKey, endDate: query.endDateKey },
        filters: { accountId: query.accountId, search: query.search, status: query.status },
        totals: {
            debit: round2(Number(lineAgg._sum.debit ?? 0)),
            credit: round2(Number(lineAgg._sum.credit ?? 0)),
            entryCount,
            lineCount: Number(lineAgg._count ?? 0),
        },
        entries: mappedEntries,
        pagination: {
            page: query.page,
            limit: query.limit,
            total: entryCount,
            totalPages: Math.ceil(entryCount / query.limit),
        },
    };
};

/**
 * CSV data rows (spec §3.1): ek row per filtered line, JSON jaisa hi sort.
 * Cap+1 rows fetch hote hain taaki `sendCsv` truncation detect kar sake
 * (5000 exactly par `X-Export-Truncated` nahi).
 */
export const buildDayBookCsv = async (
    companyId: string,
    query: DayBookQuery
): Promise<DayBookCsv> => {
    const lines = await prisma.journalEntryLine.findMany({
        where: buildLineWhere(companyId, query),
        orderBy: [
            { journalEntry: { date: 'asc' } },
            { journalEntry: { createdAt: 'asc' } },
            { account: { code: 'asc' } },
            { id: 'asc' },
        ],
        take: REPORT_EXPORT_ROW_CAP + 1,
        include: {
            account: { select: { code: true, name: true } },
            journalEntry: {
                select: {
                    id: true,
                    date: true,
                    reference: true,
                    description: true,
                    status: true,
                },
            },
        },
    });

    return {
        filename: `day-book_${query.startDateKey}_${query.endDateKey}.csv`,
        rows: lines.map((line) => [
            toDateKey(line.journalEntry.date),
            line.journalEntry.id,
            line.journalEntry.reference ?? '',
            line.journalEntry.description ?? '',
            line.journalEntry.status,
            line.account.code,
            line.account.name,
            line.description ?? '',
            round2(Number(line.debit)),
            round2(Number(line.credit)),
        ]),
    };
};
