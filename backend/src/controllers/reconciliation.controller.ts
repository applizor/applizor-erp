import { Response } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import Papa from 'papaparse';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import accountingService from '../services/accounting.service';
import { logAction } from '../services/audit.service';

const MAX_STATEMENT_LINES = 5000;

const round2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

const parseStatementMoney = (value: unknown, field: string, allowNegative = false): Decimal => {
    if (value === undefined || value === null || value === '') return new Decimal(0);
    if (typeof value !== 'number' && typeof value !== 'string') {
        throw new Error(`${field} must be a number`);
    }
    const num = Number(value);
    if (!Number.isFinite(num)) throw new Error(`${field} must be a valid number`);
    const dec = round2(new Decimal(num));
    if (!allowNegative && dec.lessThan(0)) throw new Error(`${field} cannot be negative`);
    return dec;
};

const parseStatementDate = (value: unknown, field: string): Date => {
    if (typeof value !== 'string' && !(value instanceof Date)) throw new Error(`${field} is required`);
    const date = new Date(value as string);
    if (isNaN(date.getTime())) throw new Error(`${field} must be a valid date`);
    return date;
};

interface ParsedStatementLine {
    date: Date;
    description: string;
    reference: string | null;
    debit: Decimal;
    credit: Decimal;
}

const normalizeCsvRow = (row: Record<string, unknown>) => {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(row)) {
        out[String(key).trim().toLowerCase()] = typeof value === 'string' ? value.trim() : value;
    }
    return out;
};

// Pehla non-empty value (CSV me missing column often '' hota hai, null nahi).
const pick = (...values: unknown[]) =>
    values.find(v => v !== undefined && v !== null && v !== '');

const parseStatementLines = (body: any): ParsedStatementLine[] => {
    let rawLines: any[] = Array.isArray(body?.lines) ? body.lines : [];
    let csvProvided = false;

    if (rawLines.length === 0 && typeof body?.csv === 'string' && body.csv.trim()) {
        csvProvided = true;
        const parsed = Papa.parse(body.csv.trim(), { header: true, skipEmptyLines: true });
        if ((parsed.errors || []).length > 0) {
            throw new Error(`CSV parse failed: ${parsed.errors[0].message}`);
        }
        rawLines = (parsed.data as Record<string, unknown>[]).map(normalizeCsvRow);
    }

    if (rawLines.length === 0) {
        throw new Error(csvProvided ? 'CSV contains no rows' : 'lines array is required (or csv text)');
    }
    if (rawLines.length > MAX_STATEMENT_LINES) {
        throw new Error(`Too many statement lines (max ${MAX_STATEMENT_LINES})`);
    }

    return rawLines.map((raw, idx) => {
        const row = typeof raw === 'object' && raw !== null ? raw : {};
        const rowNo = idx + 1;
        const date = parseStatementDate(pick(row.date, row['transaction date'], row['txn date']), `lines[${rowNo}].date`);

        const description = String(pick(row.description, row.narration, row.details) ?? '').trim();
        if (!description) throw new Error(`lines[${rowNo}].description is required`);

        const referenceRaw = pick(row.reference, row.ref, row['cheque no']);
        const reference = referenceRaw === undefined ? null : String(referenceRaw).slice(0, 100);

        let debit = parseStatementMoney(pick(row.debit, row.withdrawal, row['paid out']), `lines[${rowNo}].debit`);
        let credit = parseStatementMoney(pick(row.credit, row.deposit, row['paid in']), `lines[${rowNo}].credit`);

        if (debit.isZero() && credit.isZero() && row.amount !== undefined && row.amount !== null && row.amount !== '') {
            // Signed amount: positive = deposit (money in), negative = withdrawal (money out).
            const amount = parseStatementMoney(row.amount, `lines[${rowNo}].amount`, true);
            if (amount.isZero()) throw new Error(`lines[${rowNo}].amount cannot be zero`);
            if (amount.greaterThan(0)) credit = amount;
            else debit = round2(amount.abs());
        }

        if (debit.greaterThan(0) && credit.greaterThan(0)) {
            throw new Error(`lines[${rowNo}] cannot have both debit and credit`);
        }
        if (debit.isZero() && credit.isZero()) {
            throw new Error(`lines[${rowNo}] needs a debit, credit or amount`);
        }

        return { date, description, reference, debit, credit };
    });
};

export const getReconciliationReport = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { accountId, asOn } = req.query;
        const asOnDate = asOn ? new Date(asOn as string) : new Date();

        const account = await prisma.ledgerAccount.findUnique({
            where: { id: accountId as string }
        });
        if (!account || account.companyId !== companyId) {
            return res.status(404).json({ error: 'Account not found' });
        }

        const entries = await prisma.journalEntryLine.findMany({
            where: {
                accountId: account.id,
                journalEntry: {
                    companyId,
                    date: { lte: asOnDate },
                    status: 'posted'
                }
            },
            include: {
                journalEntry: { select: { date: true, description: true, reference: true } }
            },
            orderBy: { journalEntry: { date: 'asc' } }
        });

        const balance = (entries as any[]).reduce((sum: number, line: any) => sum + Number(line.debit) - Number(line.credit), 0);
        const unreconciled = entries.filter(e => !e.reconciledAt);

        res.json({
            account: { id: account.id, code: account.code, name: account.name },
            asOn: asOnDate,
            balance,
            totalEntries: entries.length,
            unreconciledCount: unreconciled.length,
            entries: entries.slice(-50),
            unreconciledEntries: unreconciled.slice(-20)
        });
    } catch (error) {
        console.error('Reconciliation report error:', error);
        res.status(500).json({ error: 'Failed to generate reconciliation report' });
    }
};

export const markReconciled = async (req: AuthRequest, res: Response) => {
    try {
        const { lineIds } = req.body;
        if (!Array.isArray(lineIds) || lineIds.length === 0) {
            return res.status(400).json({ error: 'lineIds array is required' });
        }

        const ids = [...new Set(
            lineIds
                .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
                .map((id: string) => id.trim())
        )];
        if (ids.length === 0) {
            return res.status(400).json({ error: 'lineIds must contain at least one valid id' });
        }

        const companyId = req.user!.companyId;
        if (!companyId) {
            return res.status(400).json({ error: 'User must belong to a company' });
        }

        // Company scope: sirf apni company ke journal lines reconcile ho sakti hain.
        // Dusri company ki ids chup-chaap ignore hoti hain (count report hota hai).
        const scopedLines = await prisma.journalEntryLine.findMany({
            where: { id: { in: ids }, journalEntry: { companyId } },
            select: { id: true }
        });
        const scopedIds = scopedLines.map(line => line.id);

        let reconciled = 0;
        if (scopedIds.length > 0) {
            const result = await prisma.journalEntryLine.updateMany({
                where: { id: { in: scopedIds } },
                data: { reconciledAt: new Date() }
            });
            reconciled = result.count;
        }
        const ignored = ids.length - reconciled;

        await logAction(req, {
            action: 'UPDATE',
            module: 'Accounting',
            entityType: 'JournalEntryLine',
            entityId: scopedIds.length === 1 ? scopedIds[0] : undefined,
            details: `Marked ${reconciled} journal line(s) reconciled; ${ignored} ignored (outside company scope or not found)`,
            changes: { requested: ids, reconciled }
        });

        res.json({ message: `${reconciled} entries reconciled`, reconciled, ignored });
    } catch (error) {
        console.error('Mark reconciled error:', error);
        res.status(500).json({ error: 'Failed to mark entries as reconciled' });
    }
};

export const getAgingReport = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { type } = req.query;
        const result = await accountingService.getAgingReportData(
            companyId,
            type === 'ap' ? 'ap' : 'ar'
        );
        res.json(result);
    } catch (error) {
        console.error('Aging report error:', error);
        res.status(500).json({ error: 'Failed to generate aging report' });
    }
};

// ---------------------------------------------------------------------------
// D4: Bank statement import + line-level match/unmatch.
// Bank CSV convention: debit = withdrawal (money out), credit = deposit (money in).
// Journal line par bank asset ka deposit debit hota hai - isliye match par
// advisory `difference` = (statement credit - debit) - (journal debit - credit).
// ---------------------------------------------------------------------------

export const importBankStatement = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });

        const body = req.body || {};
        const { accountId } = body;
        if (!accountId || typeof accountId !== 'string') {
            return res.status(400).json({ error: 'accountId is required' });
        }

        const account = await prisma.ledgerAccount.findFirst({
            where: { id: accountId, companyId },
            select: { id: true, code: true, name: true }
        });
        if (!account) return res.status(404).json({ error: 'Ledger account not found' });

        let lines: ParsedStatementLine[];
        try {
            lines = parseStatementLines(body);
        } catch (parseError: any) {
            return res.status(400).json({ error: parseError.message });
        }

        let openingBalance: Decimal | null = null;
        let closingBalance: Decimal | null = null;
        try {
            if (body.openingBalance !== undefined && body.openingBalance !== null && body.openingBalance !== '') {
                openingBalance = parseStatementMoney(body.openingBalance, 'openingBalance', true);
            }
            if (body.closingBalance !== undefined && body.closingBalance !== null && body.closingBalance !== '') {
                closingBalance = parseStatementMoney(body.closingBalance, 'closingBalance', true);
            }
        } catch (moneyError: any) {
            return res.status(400).json({ error: moneyError.message });
        }

        const timestamps = lines.map(l => l.date.getTime());
        const statementFrom = new Date(Math.min(...timestamps));
        const statementTo = new Date(Math.max(...timestamps));
        const fileName = typeof body.fileName === 'string' ? body.fileName.slice(0, 255) : null;

        const created = await prisma.bankStatement.create({
            data: {
                companyId,
                accountId,
                fileName,
                statementFrom,
                statementTo,
                openingBalance,
                closingBalance,
                lines: {
                    createMany: {
                        data: lines.map(l => ({
                            date: l.date,
                            description: l.description.slice(0, 500),
                            reference: l.reference,
                            debit: l.debit,
                            credit: l.credit
                        }))
                    }
                }
            },
            include: {
                lines: { orderBy: { date: 'asc' } },
                account: { select: { id: true, code: true, name: true } }
            }
        });

        await logAction(req, {
            action: 'CREATE',
            module: 'Accounting',
            entityType: 'BankStatement',
            entityId: created.id,
            details: `Imported bank statement with ${lines.length} line(s) for ${account.code} ${account.name}`,
            changes: { accountId, lineCount: lines.length, fileName }
        });

        res.status(201).json(created);
    } catch (error) {
        console.error('Import bank statement error:', error);
        res.status(500).json({ error: 'Failed to import bank statement' });
    }
};

export const getBankStatements = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });

        const { accountId } = req.query;
        const statements = await prisma.bankStatement.findMany({
            where: { companyId, ...(accountId ? { accountId: String(accountId) } : {}) },
            include: {
                account: { select: { id: true, code: true, name: true } },
                lines: { select: { id: true, debit: true, credit: true, matchedLineId: true } }
            },
            orderBy: { createdAt: 'desc' },
            take: 100
        });

        res.json(statements.map(s => ({
            ...s,
            lineCount: s.lines.length,
            matchedCount: s.lines.filter(l => !!l.matchedLineId).length,
            lines: undefined
        })));
    } catch (error) {
        console.error('Get bank statements error:', error);
        res.status(500).json({ error: 'Failed to fetch bank statements' });
    }
};

export const getBankStatementById = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });

        const statement = await prisma.bankStatement.findFirst({
            where: { id: req.params.id, companyId },
            include: {
                account: { select: { id: true, code: true, name: true } },
                lines: {
                    include: {
                        matchedLine: {
                            select: {
                                id: true,
                                debit: true,
                                credit: true,
                                reconciledAt: true,
                                journalEntry: { select: { id: true, date: true, description: true, reference: true } }
                            }
                        }
                    },
                    orderBy: [{ date: 'asc' }, { id: 'asc' }]
                }
            }
        });
        if (!statement) return res.status(404).json({ error: 'Bank statement not found' });

        res.json(statement);
    } catch (error) {
        console.error('Get bank statement error:', error);
        res.status(500).json({ error: 'Failed to fetch bank statement' });
    }
};

export const matchStatementLine = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });

        const { lineId } = req.params;
        const { journalLineId } = req.body || {};
        if (!journalLineId || typeof journalLineId !== 'string') {
            return res.status(400).json({ error: 'journalLineId is required' });
        }

        const statementLine = await prisma.bankStatementLine.findFirst({
            where: { id: lineId, statement: { companyId } },
            include: { statement: { select: { id: true, accountId: true } } }
        });
        if (!statementLine) return res.status(404).json({ error: 'Statement line not found' });
        if (statementLine.matchedLineId) {
            return res.status(409).json({ error: 'Statement line is already matched; unmatch first' });
        }

        const journalLine = await prisma.journalEntryLine.findFirst({
            where: { id: journalLineId, journalEntry: { companyId } },
            include: { journalEntry: { select: { id: true, date: true, description: true, reference: true } } }
        });
        if (!journalLine) return res.status(404).json({ error: 'Journal line not found' });
        if (journalLine.accountId !== statementLine.statement.accountId) {
            return res.status(400).json({ error: "Journal line does not belong to this statement's ledger account" });
        }

        const alreadyMatched = await prisma.bankStatementLine.findUnique({
            where: { matchedLineId: journalLineId },
            select: { id: true }
        });
        if (alreadyMatched) {
            return res.status(409).json({ error: 'Journal line is already matched to another statement line' });
        }

        // Statement (credit - debit) vs journal (debit - credit): dono "money in positive".
        const statementAmount = round2(new Decimal(statementLine.credit).minus(statementLine.debit));
        const journalAmount = round2(new Decimal(journalLine.debit).minus(journalLine.credit));
        const difference = round2(statementAmount.minus(journalAmount));

        const now = new Date();
        const updated = await prisma.$transaction(async (tx: any) => {
            await tx.journalEntryLine.update({
                where: { id: journalLineId },
                data: { reconciledAt: journalLine.reconciledAt || now }
            });
            return tx.bankStatementLine.update({
                where: { id: lineId },
                data: { matchedLineId: journalLineId, matchedAt: now }
            });
        });

        await logAction(req, {
            action: 'UPDATE',
            module: 'Accounting',
            entityType: 'BankStatementLine',
            entityId: lineId,
            details: `Statement line matched to journal line ${journalLineId}`,
            changes: { statementAmount: Number(statementAmount), journalAmount: Number(journalAmount), difference: Number(difference) }
        });

        res.json({
            ...updated,
            difference: Number(difference),
            journalLine: {
                id: journalLine.id,
                debit: Number(journalLine.debit),
                credit: Number(journalLine.credit),
                journalEntry: journalLine.journalEntry
            }
        });
    } catch (error) {
        console.error('Match statement line error:', error);
        res.status(500).json({ error: 'Failed to match statement line' });
    }
};

export const unmatchStatementLine = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });

        const { lineId } = req.params;
        const statementLine = await prisma.bankStatementLine.findFirst({
            where: { id: lineId, statement: { companyId } }
        });
        if (!statementLine) return res.status(404).json({ error: 'Statement line not found' });
        if (!statementLine.matchedLineId) {
            return res.status(400).json({ error: 'Statement line is not matched' });
        }

        const updated = await prisma.$transaction(async (tx: any) => {
            await tx.journalEntryLine.update({
                where: { id: statementLine.matchedLineId as string },
                data: { reconciledAt: null }
            });
            return tx.bankStatementLine.update({
                where: { id: lineId },
                data: { matchedLineId: null, matchedAt: null }
            });
        });

        await logAction(req, {
            action: 'UPDATE',
            module: 'Accounting',
            entityType: 'BankStatementLine',
            entityId: lineId,
            details: `Statement line unmatched from journal line ${statementLine.matchedLineId}`,
            changes: { journalLineId: statementLine.matchedLineId }
        });

        res.json(updated);
    } catch (error) {
        console.error('Unmatch statement line error:', error);
        res.status(500).json({ error: 'Failed to unmatch statement line' });
    }
};

export const deleteBankStatement = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });

        const statement = await prisma.bankStatement.findFirst({
            where: { id: req.params.id, companyId },
            include: { lines: { select: { matchedLineId: true } } }
        });
        if (!statement) return res.status(404).json({ error: 'Bank statement not found' });

        const matchedCount = statement.lines.filter(l => !!l.matchedLineId).length;
        if (matchedCount > 0) {
            return res.status(400).json({ error: `Unmatch ${matchedCount} matched line(s) before deleting this statement` });
        }

        await prisma.bankStatement.delete({ where: { id: statement.id } });

        await logAction(req, {
            action: 'DELETE',
            module: 'Accounting',
            entityType: 'BankStatement',
            entityId: statement.id,
            details: `Bank statement deleted (${statement.lines.length} line(s))`
        });

        res.json({ message: 'Bank statement deleted successfully' });
    } catch (error) {
        console.error('Delete bank statement error:', error);
        res.status(500).json({ error: 'Failed to delete bank statement' });
    }
};

// Journal-level unmark (statement match wali lines pehle unmatch karni hongi).
export const unmarkReconciled = async (req: AuthRequest, res: Response) => {
    try {
        const { lineIds } = req.body;
        if (!Array.isArray(lineIds) || lineIds.length === 0) {
            return res.status(400).json({ error: 'lineIds array is required' });
        }

        const ids = [...new Set(
            lineIds
                .filter((id: unknown): id is string => typeof id === 'string' && id.trim().length > 0)
                .map((id: string) => id.trim())
        )];
        if (ids.length === 0) {
            return res.status(400).json({ error: 'lineIds must contain at least one valid id' });
        }

        const companyId = req.user!.companyId;
        if (!companyId) return res.status(400).json({ error: 'User must belong to a company' });

        const scoped = await prisma.journalEntryLine.findMany({
            where: { id: { in: ids }, journalEntry: { companyId } },
            select: { id: true }
        });
        const scopedIds = scoped.map(l => l.id);

        const statementMatches = await prisma.bankStatementLine.findMany({
            where: { matchedLineId: { in: scopedIds } },
            select: { matchedLineId: true }
        });
        const blocked = new Set(statementMatches.map(m => m.matchedLineId));
        const unmatchable = scopedIds.filter(id => !blocked.has(id));

        let unreconciled = 0;
        if (unmatchable.length > 0) {
            const result = await prisma.journalEntryLine.updateMany({
                where: { id: { in: unmatchable } },
                data: { reconciledAt: null }
            });
            unreconciled = result.count;
        }
        const ignored = ids.length - unreconciled;

        await logAction(req, {
            action: 'UPDATE',
            module: 'Accounting',
            entityType: 'JournalEntryLine',
            details: `Unmarked ${unreconciled} journal line(s); ${blocked.size} blocked by statement match; ${ignored - blocked.size} ignored`,
            changes: { requested: ids, unreconciled, blocked: [...blocked] }
        });

        res.json({
            message: `${unreconciled} entries unreconciled`,
            unreconciled,
            blocked: blocked.size,
            ignored
        });
    } catch (error) {
        console.error('Unmark reconciled error:', error);
        res.status(500).json({ error: 'Failed to unmark entries as reconciled' });
    }
};
