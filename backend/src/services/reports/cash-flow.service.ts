// D10-T3: Cash-flow statement (direct method) - spec §3.2.
//
// Cash-equivalent accounts posting-role mappings se resolve hote hain (fallback
// legacy codes 1000/1001), phir har posted entry ka cash delta counterparts par
// classify + allocate hota hai. Read-only: yahan kabhi ensureAccount/create nahi
// hota (GET report hai).
//
// Money cents (integers) me compute hoti hai taaki allocation remainder exact rahe;
// response me 2dp numbers jate hain.

import { Prisma } from '@prisma/client';
import prisma from '../../prisma/client';
import { POSTING_ROLES } from '../posting-account.service';
import { CsvCell, parseReportDateRange, ReportValidationError } from '../../utils/report';

/** Cash-touching entries ka guard: isse zyada par narrow-the-range 400. */
export const CASH_FLOW_MAX_ENTRIES = 20000;

export type CashFlowSectionKey = 'operating' | 'investing' | 'financing' | 'unclassified';

export const CASH_FLOW_SECTION_KEYS: CashFlowSectionKey[] = [
    'operating',
    'investing',
    'financing',
    'unclassified',
];

export const CASH_FLOW_CSV_HEADERS = [
    'Section',
    'Account Code',
    'Account Name',
    'Inflow',
    'Outflow',
    'Net',
];

const CASH_FLOW_SECTION_LABELS: Record<CashFlowSectionKey, string> = {
    operating: 'Operating Activities',
    investing: 'Investing Activities',
    financing: 'Financing Activities',
    unclassified: 'Unclassified',
};

// Classification rule 1 ka name matcher (spec §3.2 table).
const OPERATING_NAME_PATTERN =
    /(receivab|debtor|payab|creditor|gst|cgst|sgst|igst|tds|pf\b|esi\b|professional tax|salary|tax)/i;

export interface CashFlowQuery {
    startDate: Date;
    endDate: Date;
    startDateKey: string;
    endDateKey: string;
    format: 'json' | 'csv';
}

export interface CashFlowAccountBalance {
    id: string;
    code: string;
    name: string;
    openingBalance: number;
    closingBalance: number;
}

export interface CashFlowSummary {
    openingBalance: number;
    totalInflow: number;
    totalOutflow: number;
    netChange: number;
    closingBalance: number;
}

export interface CashFlowLine {
    accountId: string;
    code: string;
    name: string;
    type: string;
    inflow: number;
    outflow: number;
    net: number;
}

export interface CashFlowSection {
    inflow: number;
    outflow: number;
    net: number;
    lines: CashFlowLine[];
}

export interface CashFlowReport {
    period: { startDate: string; endDate: string };
    cashAccounts: CashFlowAccountBalance[];
    summary: CashFlowSummary;
    sections: Record<CashFlowSectionKey, CashFlowSection>;
    meta: { entryCount: number; generatedAt: string };
}

interface CashAccount {
    id: string;
    code: string;
    name: string;
    type: string;
}

interface SectionLineAccumulator {
    accountId: string;
    code: string;
    name: string;
    type: string;
    inflowCents: number;
    outflowCents: number;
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

const toDateKey = (date: Date): string => date.toISOString().slice(0, 10);

/**
 * Counterpart account ka section (first match wins, spec §3.2 table):
 * income/expense ya operating-naam → operating; equity/liability → financing;
 * asset → investing; baaki → unclassified.
 */
export const classifyCashFlowCounterpart = (account: {
    type: string;
    name: string;
}): CashFlowSectionKey => {
    if (['income', 'expense'].includes(account.type) || OPERATING_NAME_PATTERN.test(account.name)) {
        return 'operating';
    }
    if (account.type === 'equity') return 'financing';
    if (account.type === 'liability') return 'financing';
    if (account.type === 'asset') return 'investing';
    return 'unclassified';
};

export function parseCashFlowQuery(query: Record<string, unknown> = {}): CashFlowQuery {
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
 * Cash-equivalent accounts (spec §3.2): posting-role mappings pehle, missing role
 * ke liye legacy code fallback (cash → '1000', bank → '1001'). Koi account na mile
 * to empty array (zeroed report). Kabhi account create nahi karta.
 */
export const resolveCashAccounts = async (companyId: string): Promise<CashAccount[]> => {
    const mappings = await prisma.postingAccountMapping.findMany({
        where: {
            companyId,
            role: { in: [POSTING_ROLES.CASH, POSTING_ROLES.BANK] },
        },
        include: {
            ledgerAccount: { select: { id: true, code: true, name: true, type: true } },
        },
    });

    const mappedByRole = new Map(mappings.map((mapping) => [mapping.role, mapping.ledgerAccount]));
    const resolved: CashAccount[] = [];
    const seen = new Set<string>();

    const roleFallbacks: Array<{ role: string; code: string }> = [
        { role: POSTING_ROLES.CASH, code: '1000' },
        { role: POSTING_ROLES.BANK, code: '1001' },
    ];

    for (const { role, code } of roleFallbacks) {
        let account = mappedByRole.get(role);
        if (!account) {
            account =
                (await prisma.ledgerAccount.findFirst({
                    where: { companyId, code },
                    select: { id: true, code: true, name: true, type: true },
                })) ?? undefined;
        }
        if (account && !seen.has(account.id)) {
            seen.add(account.id);
            resolved.push(account);
        }
    }

    return resolved;
};

const emptySections = (): Record<CashFlowSectionKey, CashFlowSection> => ({
    operating: { inflow: 0, outflow: 0, net: 0, lines: [] },
    investing: { inflow: 0, outflow: 0, net: 0, lines: [] },
    financing: { inflow: 0, outflow: 0, net: 0, lines: [] },
    unclassified: { inflow: 0, outflow: 0, net: 0, lines: [] },
});

const emptyReport = (query: CashFlowQuery, entryCount = 0): CashFlowReport => ({
    period: { startDate: query.startDateKey, endDate: query.endDateKey },
    cashAccounts: [],
    summary: {
        openingBalance: 0,
        totalInflow: 0,
        totalOutflow: 0,
        netChange: 0,
        closingBalance: 0,
    },
    sections: emptySections(),
    meta: { entryCount, generatedAt: new Date().toISOString() },
});

/**
 * Direct-method cash-flow statement (spec §3.2). Sections me har counterpart
 * account ki aggregated inflow/outflow line hoti hai; summary invariants
 * (Σ section net = netChange = closing − opening) cents arithmetic se exact hain.
 */
export const getCashFlow = async (
    companyId: string,
    query: CashFlowQuery
): Promise<CashFlowReport> => {
    const cashAccounts = await resolveCashAccounts(companyId);
    if (cashAccounts.length === 0) {
        // Koi cash/bank account nahi - zeroed report (account create nahi hota).
        return emptyReport(query);
    }

    const cashIds = cashAccounts.map((account) => account.id);
    const cashIdSet = new Set(cashIds);

    const cashEntryWhere: Prisma.JournalEntryWhereInput = {
        companyId,
        date: { gte: query.startDate, lte: query.endDate },
        status: 'posted',
        lines: { some: { accountId: { in: cashIds } } },
    };

    const entryCount = await prisma.journalEntry.count({ where: cashEntryWhere });
    if (entryCount > CASH_FLOW_MAX_ENTRIES) {
        throw new ReportValidationError(
            'Date range too large for cash flow report; narrow the date range'
        );
    }

    const [priorLines, entries] = await Promise.all([
        // Opening balance: period se pehle ki posted activity (asset-normal Dr − Cr).
        prisma.journalEntryLine.groupBy({
            by: ['accountId'],
            where: {
                accountId: { in: cashIds },
                journalEntry: { companyId, date: { lt: query.startDate }, status: 'posted' },
            },
            _sum: { debit: true, credit: true },
        }),
        prisma.journalEntry.findMany({
            where: cashEntryWhere,
            include: {
                lines: {
                    include: {
                        account: { select: { id: true, code: true, name: true, type: true } },
                    },
                },
            },
            orderBy: [{ date: 'asc' }, { createdAt: 'asc' }],
        }),
    ]);

    const openingCents = new Map<string, number>(cashIds.map((id) => [id, 0]));
    for (const row of priorLines) {
        openingCents.set(
            row.accountId,
            toCents(Number(row._sum.debit ?? 0)) - toCents(Number(row._sum.credit ?? 0))
        );
    }

    const movementCents = new Map<string, number>(cashIds.map((id) => [id, 0]));
    const sectionLines: Record<CashFlowSectionKey, Map<string, SectionLineAccumulator>> = {
        operating: new Map(),
        investing: new Map(),
        financing: new Map(),
        unclassified: new Map(),
    };
    // Weight 0 wale entries ka cashDelta section-level par rakha jata hai (koi counterpart
    // account meaningful nahi hai, isliye line nahi banti).
    let unclassifiedBucketCents = 0;

    for (const entry of entries) {
        let cashDeltaCents = 0;
        const counterpartWeights = new Map<
            string,
            { account: { id: string; code: string; name: string; type: string }; weightCents: number }
        >();

        for (const line of entry.lines) {
            const lineCents = toCents(Number(line.debit)) - toCents(Number(line.credit));

            if (cashIdSet.has(line.accountId)) {
                cashDeltaCents += lineCents;
                movementCents.set(
                    line.accountId,
                    (movementCents.get(line.accountId) ?? 0) + lineCents
                );
            } else {
                const existing = counterpartWeights.get(line.accountId) ?? {
                    account: line.account,
                    weightCents: 0,
                };
                existing.weightCents += Math.abs(lineCents);
                counterpartWeights.set(line.accountId, existing);
            }
        }

        const counterparts = [...counterpartWeights.values()];
        const totalWeightCents = counterparts.reduce((sum, c) => sum + c.weightCents, 0);

        if (cashDeltaCents === 0) continue; // pure transfer: sections me kuch nahi

        if (totalWeightCents === 0) {
            unclassifiedBucketCents += cashDeltaCents;
            continue;
        }

        let allocatedCents = 0;
        const allocations = counterparts.map((counterpart) => {
            const shareCents = Math.round(
                (cashDeltaCents * counterpart.weightCents) / totalWeightCents
            );
            allocatedCents += shareCents;
            return { ...counterpart, shareCents };
        });

        // Remainder sabse bade weight wale counterpart ko; tie par lowest account code.
        const remainderCents = cashDeltaCents - allocatedCents;
        if (remainderCents !== 0) {
            const target = [...allocations].sort(
                (a, b) =>
                    b.weightCents - a.weightCents ||
                    a.account.code.localeCompare(b.account.code) ||
                    a.account.id.localeCompare(b.account.id)
            )[0];
            target.shareCents += remainderCents;
        }

        for (const allocation of allocations) {
            if (allocation.shareCents === 0) continue;
            const section = classifyCashFlowCounterpart(allocation.account);
            const map = sectionLines[section];
            const accumulator = map.get(allocation.account.id) ?? {
                accountId: allocation.account.id,
                code: allocation.account.code,
                name: allocation.account.name,
                type: allocation.account.type,
                inflowCents: 0,
                outflowCents: 0,
            };
            if (allocation.shareCents > 0) {
                accumulator.inflowCents += allocation.shareCents;
            } else {
                accumulator.outflowCents += -allocation.shareCents;
            }
            map.set(allocation.account.id, accumulator);
        }
    }

    const sections = emptySections();
    for (const key of CASH_FLOW_SECTION_KEYS) {
        const accumulated = [...sectionLines[key].values()];
        const bucketCents = key === 'unclassified' ? unclassifiedBucketCents : 0;

        const inflowCents =
            accumulated.reduce((sum, line) => sum + line.inflowCents, 0) +
            Math.max(bucketCents, 0);
        const outflowCents =
            accumulated.reduce((sum, line) => sum + line.outflowCents, 0) +
            Math.max(-bucketCents, 0);

        sections[key] = {
            inflow: fromCents(inflowCents),
            outflow: fromCents(outflowCents),
            net: fromCents(inflowCents - outflowCents),
            lines: accumulated
                .map((line) => {
                    const inflow = fromCents(line.inflowCents);
                    const outflow = fromCents(line.outflowCents);
                    return {
                        accountId: line.accountId,
                        code: line.code,
                        name: line.name,
                        type: line.type,
                        inflow,
                        outflow,
                        net: fromCents(line.inflowCents - line.outflowCents),
                    };
                })
                .sort(
                    (a, b) =>
                        a.code.localeCompare(b.code) || a.accountId.localeCompare(b.accountId)
                ),
        };
    }

    const cashAccountBalances: CashFlowAccountBalance[] = cashAccounts.map((account) => {
        const opening = openingCents.get(account.id) ?? 0;
        const closing = opening + (movementCents.get(account.id) ?? 0);
        return {
            id: account.id,
            code: account.code,
            name: account.name,
            openingBalance: fromCents(opening),
            closingBalance: fromCents(closing),
        };
    });

    const openingTotalCents = cashAccountBalances.reduce(
        (sum, account) => sum + toCents(account.openingBalance),
        0
    );
    const closingTotalCents = cashAccountBalances.reduce(
        (sum, account) => sum + toCents(account.closingBalance),
        0
    );
    const netChangeCents = closingTotalCents - openingTotalCents;
    const totalInflowCents = CASH_FLOW_SECTION_KEYS.reduce(
        (sum, key) => sum + toCents(sections[key].inflow),
        0
    );
    const totalOutflowCents = CASH_FLOW_SECTION_KEYS.reduce(
        (sum, key) => sum + toCents(sections[key].outflow),
        0
    );

    return {
        period: { startDate: query.startDateKey, endDate: query.endDateKey },
        cashAccounts: cashAccountBalances,
        summary: {
            openingBalance: fromCents(openingTotalCents),
            totalInflow: fromCents(totalInflowCents),
            totalOutflow: fromCents(totalOutflowCents),
            netChange: fromCents(netChangeCents),
            closingBalance: fromCents(closingTotalCents),
        },
        sections,
        meta: { entryCount, generatedAt: new Date().toISOString() },
    };
};

/** CSV rows (spec §3.2): lines → section totals → summary rows (amount Net column me). */
export const cashFlowCsvRows = (report: CashFlowReport): CsvCell[][] => {
    const rows: CsvCell[][] = [];

    for (const key of CASH_FLOW_SECTION_KEYS) {
        const label = CASH_FLOW_SECTION_LABELS[key];
        const section = report.sections[key];

        for (const line of section.lines) {
            rows.push([label, line.code, line.name, line.inflow, line.outflow, line.net]);
        }
        rows.push([`${label} Total`, '', '', section.inflow, section.outflow, section.net]);
    }

    rows.push(['Summary', 'Opening Cash Balance', '', '', '', report.summary.openingBalance]);
    rows.push(['Summary', 'Net Change', '', '', '', report.summary.netChange]);
    rows.push(['Summary', 'Closing Cash Balance', '', '', '', report.summary.closingBalance]);

    return rows;
};

export const generateCashFlowCsv = (
    report: CashFlowReport
): { filename: string; rows: CsvCell[][] } => ({
    filename: `cash-flow_${report.period.startDate}_${report.period.endDate}.csv`,
    rows: cashFlowCsvRows(report),
});
