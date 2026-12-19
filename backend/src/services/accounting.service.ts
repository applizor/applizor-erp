import prisma from '../prisma/client';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PDFService } from './pdf.service';
import { formatCurrencyWithCode, getLocaleConfig } from './locale.service';
import { getPostingAccount, POSTING_ROLES } from './posting-account.service';
import { escapeCsvFormula } from '../utils/csv';

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

// Default Chart of Accounts (Updated for Indian Standards & GST)
export const DEFAULT_ACCOUNTS = [
    { code: '1000', name: 'Cash', type: 'asset' },
    { code: '1001', name: 'Bank Account', type: 'asset' },
    { code: '1200', name: 'Sundry Debtors (Accounts Receivable)', type: 'asset' },
    { code: '1300', name: 'Input CGST', type: 'asset' },
    { code: '1301', name: 'Input SGST', type: 'asset' },
    { code: '1302', name: 'Input IGST', type: 'asset' },

    { code: '2000', name: 'Sundry Creditors (Accounts Payable)', type: 'liability' },
    { code: '2100', name: 'Salaries Payable', type: 'liability' },
    { code: '2200', name: 'Output CGST', type: 'liability' },
    { code: '2201', name: 'Output SGST', type: 'liability' },
    { code: '2202', name: 'Output IGST', type: 'liability' },
    { code: '2203', name: 'TDS Payable', type: 'liability' },

    { code: '3000', name: 'Capital Account', type: 'equity' },
    { code: '3100', name: 'Retained Earnings', type: 'equity' },

    { code: '4000', name: 'Sales Revenue', type: 'income' },
    { code: '4100', name: 'Service Income', type: 'income' },
    { code: '4200', name: 'Other Income', type: 'income' },

    { code: '5000', name: 'Salary Expense', type: 'expense' },
    { code: '5100', name: 'Rent Expense', type: 'expense' },
    { code: '5200', name: 'General & Admin Expense', type: 'expense' },
    { code: '5201', name: 'Discount Allowed', type: 'expense' },
    { code: '5300', name: 'Marketing Expense', type: 'expense' },
    { code: '5400', name: 'Bank Charges', type: 'expense' },
];

export const seedAccounts = async (companyId: string) => {
    const existing = await prisma.ledgerAccount.count({ where: { companyId } });
    if (existing === 0) {
        await prisma.ledgerAccount.createMany({
            data: DEFAULT_ACCOUNTS.map(acc => ({
                companyId,
                code: acc.code,
                name: acc.name,
                type: acc.type,
                balance: 0
            }))
        });
    }
};

interface JournalLineInput {
    accountId: string; // ID, not code
    debit?: number;
    credit?: number;
}

const checkLedgerLock = async (companyId: string, date: Date) => {
    // Check for lock date
    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { accountingLockDate: true }
    });

    if (company?.accountingLockDate && date <= company.accountingLockDate) {
        throw new Error(`Ledger is locked until ${company.accountingLockDate.toDateString()}. Cannot post entries before this date.`);
    }
};

// Khaali reference = "koi reference nahi" -> NULL store karo, warna
// @@unique([companyId, reference]) ki wajah se doosri manual entry fail hoti hai.
const normalizeJournalReference = (reference?: string | null): string | null =>
    typeof reference === 'string' && reference.trim() ? reference.trim() : null;

export const createJournalEntry = async (
    companyId: string,
    date: Date,
    description: string,
    reference: string | null,
    lines: JournalLineInput[],
    autoPost: boolean = false,
    userId?: string, // Added for Audit Trail
    prismaTx?: any
) => {
    // 0. Check Ledger Lock
    await checkLedgerLock(companyId, date);

    // Validate lines (mirror updateJournalEntry guards)
    if (lines.length < 2) {
        throw new Error('Journal entry requires at least 2 lines');
    }

    // Validate Total Debit == Total Credit
    const totalDebit = lines.reduce((sum, line) => sum + (line.debit || 0), 0);
    const totalCredit = lines.reduce((sum, line) => sum + (line.credit || 0), 0);

    if (totalDebit <= 0) {
        throw new Error('Entry must have a value > 0');
    }

    if (lines.some((line) => (line.debit || 0) < 0 || (line.credit || 0) < 0)) {
        throw new Error('Journal line amounts cannot be negative');
    }

    // Float precision check
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
        throw new Error(`Unbalanced Journal Entry: Debit ${totalDebit} != Credit ${totalCredit}`);
    }

    const execute = async (tx: any) => {
        // Validate accounts belong to company
        const uniqueAccountIds = [...new Set(lines.map((line) => line.accountId))];
        const accounts = await tx.ledgerAccount.findMany({
            where: { companyId, id: { in: uniqueAccountIds } }
        });
        if (accounts.length !== uniqueAccountIds.length) {
            throw new Error('One or more accounts are invalid for this company');
        }

        // 1. Create Header
        const entry = await tx.journalEntry.create({
            data: {
                companyId,
                date,
                description,
                reference: normalizeJournalReference(reference),
                status: autoPost ? 'posted' : 'draft',
                lines: {
                    create: lines.map(line => ({
                        accountId: line.accountId,
                        debit: line.debit || 0,
                        credit: line.credit || 0
                    }))
                }
            },
            include: { lines: { include: { account: true } } }
        });

        // 2. Update Balances if autoPost
        if (autoPost) {
            for (const line of entry.lines) {
                const account = line.account;
                let balanceChange = 0;

                const debit = Number(line.debit);
                const credit = Number(line.credit);

                // Accounting Equation Logic
                if (['asset', 'expense'].includes(account.type)) {
                    balanceChange = debit - credit;
                } else {
                    balanceChange = credit - debit;
                }

                await tx.ledgerAccount.update({
                    where: { id: account.id },
                    data: {
                        balance: { increment: balanceChange }
                    }
                });
            }
        }

        // 3. Audit Log
        await tx.auditLog.create({
            data: {
                companyId,
                userId,
                action: 'CREATE',
                module: 'ACCOUNTING',
                entityType: 'JournalEntry',
                entityId: entry.id,
                details: `Created Journal Entry ${reference}: ${description}`,
                changes: { lines: lines, total: totalDebit } as any
            }
        });

        return entry;
    };

    if (prismaTx) return execute(prismaTx);
    return await prisma.$transaction(execute);
};

export const getTrialBalance = async (companyId: string) => {
    return await prisma.ledgerAccount.findMany({
        where: { companyId },
        orderBy: { code: 'asc' }
    });
};


export const getAccountByCode = async (companyId: string, code: string) => {
    return await prisma.ledgerAccount.findUnique({
        where: { companyId_code: { companyId, code } }
    });
};

export const ensureAccount = async (companyId: string, code: string, name: string, type: string, prismaTx?: any) => {
    const tx = prismaTx || prisma;
    return await tx.ledgerAccount.upsert({
        where: { companyId_code: { companyId, code } },
        update: {},
        create: { companyId, code, name, type }
    });
};

export const getGeneralLedger = async (companyId: string, accountId: string, startDate: Date, endDate: Date) => {
    const account = await prisma.ledgerAccount.findFirst({
        where: { id: accountId, companyId }
    });
    if (!account) throw new Error('Account not found');

    // Opening balance = posted activity before the period start
    const priorAggs = await prisma.journalEntryLine.aggregate({
        where: {
            accountId,
            journalEntry: {
                companyId,
                date: { lt: startDate },
                status: 'posted'
            }
        },
        _sum: { debit: true, credit: true }
    });
    const priorDebit = Number(priorAggs._sum.debit || 0);
    const priorCredit = Number(priorAggs._sum.credit || 0);
    const openingBalance = ['asset', 'expense'].includes(account.type)
        ? priorDebit - priorCredit
        : priorCredit - priorDebit;

    const lines = await prisma.journalEntryLine.findMany({
        where: {
            account: { companyId, id: accountId },
            journalEntry: {
                date: { gte: startDate, lte: endDate },
                status: 'posted'
            }
        },
        include: { journalEntry: true },
        orderBy: { journalEntry: { date: 'asc' } }
    });

    return {
        account: { ...account, openingBalance },
        lines
    };
};

const SYSTEM_REF_PREFIXES = ['INV-', 'QTN-', 'PAY-', 'PAYROLL-', 'CN-', 'DN-', 'CRN-', 'DBN-'];

export const isSystemLinkedReference = (reference?: string | null) => {
    if (!reference) return false;
    const ref = reference.trim().toUpperCase();
    return SYSTEM_REF_PREFIXES.some(prefix => ref.startsWith(prefix));
};

// Tax name -> output tax posting role. GST specific roles; VAT/GST/unknown naam country default par.
export const taxOutputRoleForName = (name: string) => {
    const n = (name || '').toUpperCase();
    if (n.includes('CGST')) return POSTING_ROLES.TAX_OUTPUT_CGST;
    if (n.includes('SGST')) return POSTING_ROLES.TAX_OUTPUT_SGST;
    if (n.includes('IGST')) return POSTING_ROLES.TAX_OUTPUT_IGST;
    return POSTING_ROLES.TAX_OUTPUT_DEFAULT;
};

const isOrphanSystemEntry = async (tx: any, reference: string | null | undefined, companyId: string) => {
    if (!reference) return false;
    const ref = reference.trim().toUpperCase();
    if (ref.startsWith('INV-') || ref.startsWith('QTN-')) {
        const inv = await tx.invoice.findFirst({ where: { invoiceNumber: ref, companyId } });
        return !inv;
    }
    if (ref.startsWith('CN-')) {
        const cn = await tx.creditNote?.findFirst
            ? await tx.creditNote.findFirst({ where: { creditNoteNumber: ref, companyId } })
            : null;
        return !cn;
    }
    if (ref.startsWith('PAY-')) {
        const last6 = ref.replace('PAY-', '');
        const pay = await tx.payment.findFirst({
            where: {
                OR: [
                    { id: { endsWith: last6, mode: 'insensitive' } },
                    { transactionId: ref }
                ]
            }
        });
        return !pay;
    }
    return false;
};

const applyBalanceChange = async (
    tx: any,
    account: { id: string; type: string },
    debit: number,
    credit: number,
    reverse = false
) => {
    let balanceChange = ['asset', 'expense'].includes(account.type)
        ? debit - credit
        : credit - debit;
    if (reverse) balanceChange = -balanceChange;

    await tx.ledgerAccount.update({
        where: { id: account.id },
        data: { balance: { increment: balanceChange } }
    });
};

/**
 * Update ledger account metadata (code/name/type/active).
 * Type changes are blocked when the account already has journal activity.
 */
export const updateAccount = async (
    companyId: string,
    accountId: string,
    data: { code?: string; name?: string; type?: string; isActive?: boolean },
    userId?: string
) => {
    const account = await prisma.ledgerAccount.findFirst({
        where: { id: accountId, companyId }
    });
    if (!account) throw new Error('Account not found');

    if (data.code && data.code !== account.code) {
        const clash = await prisma.ledgerAccount.findFirst({
            where: { companyId, code: data.code, NOT: { id: accountId } }
        });
        if (clash) throw new Error(`Account code ${data.code} already exists`);
    }

    if (data.type && data.type !== account.type) {
        const lineCount = await prisma.journalEntryLine.count({ where: { accountId } });
        if (lineCount > 0) {
            throw new Error(`Cannot change account type: account has ${lineCount} journal line(s). Create a new account instead.`);
        }
    }

    const updated = await prisma.ledgerAccount.update({
        where: { id: accountId },
        data: {
            ...(data.code !== undefined ? { code: data.code } : {}),
            ...(data.name !== undefined ? { name: data.name } : {}),
            ...(data.type !== undefined ? { type: data.type } : {}),
            ...(data.isActive !== undefined ? { isActive: data.isActive } : {})
        }
    });

    await prisma.auditLog.create({
        data: {
            companyId,
            userId,
            action: 'UPDATE',
            module: 'ACCOUNTING',
            entityType: 'LedgerAccount',
            entityId: accountId,
            details: `Updated account ${updated.code} - ${updated.name}`,
            changes: { before: account, after: updated } as any
        }
    });

    return updated;
};

/**
 * Delete a ledger account only when it has no journal lines, salary links, or balance.
 */
export const deleteAccount = async (companyId: string, accountId: string, userId?: string) => {
    const account = await prisma.ledgerAccount.findFirst({
        where: { id: accountId, companyId }
    });
    if (!account) throw new Error('Account not found');

    const journalLineCount = await prisma.journalEntryLine.count({ where: { accountId } });
    if (journalLineCount > 0) {
        throw new Error(`Account has ${journalLineCount} journal line(s). Remove or reassign related entries before deleting.`);
    }

    const salaryLinkCount = await prisma.salaryComponent.count({ where: { ledgerAccountId: accountId } });
    if (salaryLinkCount > 0) {
        throw new Error(`Account is linked to ${salaryLinkCount} salary component(s). Unlink payroll mappings before deleting.`);
    }

    if (Math.abs(Number(account.balance)) > 0.009) {
        throw new Error(`Account has a non-zero balance (${Number(account.balance).toFixed(2)}). Clear the balance before deleting.`);
    }

    await prisma.ledgerAccount.delete({ where: { id: accountId } });

    await prisma.auditLog.create({
        data: {
            companyId,
            userId,
            action: 'DELETE',
            module: 'ACCOUNTING',
            entityType: 'LedgerAccount',
            entityId: accountId,
            details: `Deleted account ${account.code} - ${account.name}`,
            changes: { account } as any
        }
    });

    return { success: true, account };
};

/**
 * Update an existing journal entry and keep ledger balances in sync.
 */
export const updateJournalEntry = async (
    id: string,
    companyId: string,
    data: {
        date: Date;
        description: string;
        reference: string | null;
        lines: JournalLineInput[];
    },
    userId?: string
) => {
    const totalDebit = data.lines.reduce((sum, line) => sum + (line.debit || 0), 0);
    const totalCredit = data.lines.reduce((sum, line) => sum + (line.credit || 0), 0);
    if (Math.abs(totalDebit - totalCredit) > 0.01) {
        throw new Error(`Unbalanced Journal Entry: Debit ${totalDebit} != Credit ${totalCredit}`);
    }
    if (totalDebit <= 0) {
        throw new Error('Entry must have a value > 0');
    }
    if (data.lines.length < 2) {
        throw new Error('Journal entry requires at least 2 lines');
    }

    return await prisma.$transaction(async (tx) => {
        const entry = await tx.journalEntry.findFirst({
            where: { id, companyId },
            include: { lines: { include: { account: true } } }
        });
        if (!entry) throw new Error('Journal Entry not found');

        if (isSystemLinkedReference(entry.reference)) {
            const isOrphan = await isOrphanSystemEntry(tx, entry.reference, entry.companyId);
            if (!isOrphan) {
                throw new Error(
                    `Cannot edit system-linked entry (${entry.reference}). Update the source invoice/payment/payroll instead so ledgers stay in sync.`
                );
            }
        }

        if (
            data.reference !== undefined &&
            data.reference !== entry.reference &&
            isSystemLinkedReference(data.reference)
        ) {
            throw new Error('Cannot change reference to a system-generated reference');
        }

        const reconciledCount = entry.lines.filter(l => l.reconciledAt).length;
        if (reconciledCount > 0) {
            throw new Error(`Cannot edit entry: ${reconciledCount} line(s) are reconciled. Unreconcile first.`);
        }

        await checkLedgerLock(companyId, new Date(entry.date));
        await checkLedgerLock(companyId, new Date(data.date));

        // Validate accounts belong to company
        const accountIds = data.lines.map(l => l.accountId);
        const accounts = await tx.ledgerAccount.findMany({
            where: { companyId, id: { in: accountIds } }
        });
        if (accounts.length !== new Set(accountIds).size) {
            throw new Error('One or more accounts are invalid for this company');
        }

        // Revert old posted balances
        if (entry.status === 'posted') {
            for (const line of entry.lines) {
                await applyBalanceChange(tx, line.account, Number(line.debit), Number(line.credit), true);
            }
        }

        await tx.journalEntryLine.deleteMany({ where: { journalEntryId: id } });

        const updated = await tx.journalEntry.update({
            where: { id },
            data: {
                date: data.date,
                description: data.description,
                reference: normalizeJournalReference(data.reference),
                lines: {
                    create: data.lines.map(line => ({
                        accountId: line.accountId,
                        debit: line.debit || 0,
                        credit: line.credit || 0
                    }))
                }
            },
            include: { lines: { include: { account: true } } }
        });

        // Apply new balances if posted
        if (updated.status === 'posted') {
            for (const line of updated.lines) {
                await applyBalanceChange(tx, line.account, Number(line.debit), Number(line.credit), false);
            }
        }

        await tx.auditLog.create({
            data: {
                companyId,
                userId,
                action: 'UPDATE',
                module: 'ACCOUNTING',
                entityType: 'JournalEntry',
                entityId: id,
                details: `Updated Journal Entry ${updated.reference || id}`,
                changes: { before: entry, after: updated } as any
            }
        });

        return updated;
    });
};

export const getAgingReportData = async (companyId: string, type: 'ar' | 'ap' = 'ar') => {
    const isAR = type !== 'ap';
    const accounts = await prisma.ledgerAccount.findMany({
        where: {
            companyId,
            type: isAR ? 'asset' : 'liability',
            OR: [
                { name: { contains: isAR ? 'Receivable' : 'Payable', mode: 'insensitive' } },
                { name: { contains: isAR ? 'Debtors' : 'Creditors', mode: 'insensitive' } }
            ]
        }
    });

    const now = new Date();
    const agingBuckets = [
        { label: '0-30 days', min: 0, max: 30 },
        { label: '31-60 days', min: 31, max: 60 },
        { label: '61-90 days', min: 61, max: 90 },
        { label: '90+ days', min: 91, max: 99999 },
    ];

    const result: any[] = [];
    for (const account of accounts) {
        const lines = await prisma.journalEntryLine.findMany({
            where: {
                accountId: account.id,
                journalEntry: { companyId, status: 'posted' }
            },
            include: {
                journalEntry: { select: { date: true, description: true, reference: true } }
            },
            orderBy: { journalEntry: { date: 'desc' } }
        });

        const buckets = agingBuckets.map(b => {
            const items = (lines as any[]).filter((l: any) => {
                const daysDiff = Math.floor((now.getTime() - new Date(l.journalEntry.date).getTime()) / (1000 * 60 * 60 * 24));
                return daysDiff >= b.min && daysDiff <= b.max;
            });
            return {
                bucket: b.label,
                count: items.length,
                total: (items as any[]).reduce((sum: number, l: any) => sum + Number(l.debit) - Number(l.credit), 0)
            };
        });

        if (buckets.some(b => b.count > 0) || Math.abs(Number(account.balance)) > 0.009) {
            result.push({ account: account.name, code: account.code, balance: Number(account.balance), buckets });
        }
    }
    return result;
};

// D10-T1: string cells formula-injection markers (=, +, -, @, TAB, CR) ke liye
// `'` prefix se neutralize hote hain; numbers numeric rahte hain.
const escapeCsv = (value: unknown) =>
    `"${String(escapeCsvFormula(value) ?? '').replace(/"/g, '""')}"`;

const rowsToCsv = (headers: string[], rows: (string | number)[][]) => {
    return [headers, ...rows].map(r => r.map(escapeCsv).join(',')).join('\n');
};

export type ExportReportType =
    | 'TRIAL_BALANCE'
    | 'PROFIT_LOSS'
    | 'BALANCE_SHEET'
    | 'GST_SUMMARY'
    | 'CHART_OF_ACCOUNTS'
    | 'JOURNAL'
    | 'AGING';

export const generateReportCSV = async (
    companyId: string,
    type: ExportReportType,
    startDate?: Date,
    endDate?: Date,
    agingType: 'ar' | 'ap' = 'ar'
) => {
    if (type === 'TRIAL_BALANCE' || type === 'CHART_OF_ACCOUNTS') {
        const data = await getTrialBalance(companyId);
        return rowsToCsv(
            ['Code', 'Name', 'Type', 'Balance', 'Active'],
            data.map(a => [a.code, a.name, a.type, Number(a.balance), a.isActive ? 'Yes' : 'No'])
        );
    }

    if (type === 'BALANCE_SHEET') {
        const data = await getBalanceSheet(companyId);
        return rowsToCsv(
            ['Code', 'Name', 'Type', 'Balance'],
            data.map(a => [a.code, a.name, a.type, Number(a.balance)])
        );
    }

    if (type === 'PROFIT_LOSS') {
        const data = await getProfitAndLoss(companyId, startDate, endDate);
        const rows: (string | number)[][] = [];
        const pushSection = (label: string, items: any[]) => {
            rows.push([label, '', '', '']);
            items.forEach(i => rows.push([i.code, i.name, i.type, Number(i.balance)]));
        };
        pushSection('Revenue', data.revenue);
        pushSection('Cost of Goods Sold', data.costOfGoodsSold);
        pushSection('Operating Expenses', data.operatingExpenses);
        pushSection('Other Income', data.otherIncome);
        return rowsToCsv(['Code', 'Name', 'Type', 'Amount'], rows);
    }

    if (type === 'GST_SUMMARY') {
        if (!startDate || !endDate) throw new Error('Date range required for GST Report');
        const gst = await getGstSummary(companyId, startDate, endDate);
        const rows: (string | number)[][] = [
            ['Summary', 'CGST Input', gst.summary.CGST.input],
            ['Summary', 'SGST Input', gst.summary.SGST.input],
            ['Summary', 'IGST Input', gst.summary.IGST.input],
            ['Summary', 'CGST Output', gst.summary.CGST.output],
            ['Summary', 'SGST Output', gst.summary.SGST.output],
            ['Summary', 'IGST Output', gst.summary.IGST.output],
        ];
        [...(gst.b2bTransactions || []), ...(gst.b2cTransactions || [])].forEach((tx: any) => {
            rows.push([
                tx.invoiceNumber,
                tx.clientName,
                tx.taxableValue,
                tx.totalTax,
                tx.totalAmount
            ]);
        });
        return rowsToCsv(['Ref', 'Client/Label', 'Taxable/Value', 'Tax', 'Total'], rows);
    }

    if (type === 'JOURNAL') {
        const entries = await getJournalEntries(companyId, 500);
        const rows: (string | number)[][] = [];
        for (const entry of entries) {
            for (const line of entry.lines) {
                rows.push([
                    entry.date.toISOString().slice(0, 10),
                    entry.reference || '',
                    entry.description || '',
                    line.account?.code || '',
                    line.account?.name || '',
                    Number(line.debit),
                    Number(line.credit),
                    entry.status
                ]);
            }
        }
        return rowsToCsv(
            ['Date', 'Reference', 'Description', 'Account Code', 'Account Name', 'Debit', 'Credit', 'Status'],
            rows
        );
    }

    if (type === 'AGING') {
        const data = await getAgingReportData(companyId, agingType);
        return rowsToCsv(
            ['Account', 'Code', '0-30', '31-60', '61-90', '90+', 'Total'],
            data.map(row => {
                const vals = ['0-30 days', '31-60 days', '61-90 days', '90+ days'].map(label => {
                    const b = row.buckets.find((x: any) => x.bucket === label);
                    return Number(b?.total || 0);
                });
                return [row.account, row.code, ...vals, vals.reduce((a, b) => a + b, 0)];
            })
        );
    }

    throw new Error(`Unsupported CSV export type: ${type}`);
};

export const getGstSummary = async (companyId: string, startDate: Date, endDate: Date) => {
    // Normalize dates to cover full day range
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);

    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    // 1. Fetch all journal lines for GST accounts in the period
    const gstAccounts = await prisma.ledgerAccount.findMany({
        where: {
            companyId,
            code: { in: ['1300', '1301', '1302', '2200', '2201', '2202'] }
        }
    });

    const accountIds = gstAccounts.map(a => a.id);

    const lines = await prisma.journalEntryLine.findMany({
        where: {
            accountId: { in: accountIds },
            journalEntry: {
                companyId,
                date: { gte: start, lte: end },
                status: 'posted'
            }
        },
        include: { account: true, journalEntry: true }
    });

    // 2. Group by Account Type for High-Level Summary
    const summary: Record<string, { input: number, output: number }> = {
        CGST: { input: 0, output: 0 },
        SGST: { input: 0, output: 0 },
        IGST: { input: 0, output: 0 }
    };

    lines.forEach(line => {
        const type = line.account.name.includes('CGST') ? 'CGST' :
            line.account.name.includes('SGST') ? 'SGST' : 'IGST';

        const isOutput = line.account.type === 'liability';
        const amount = isOutput ? (Number(line.credit) - Number(line.debit)) : (Number(line.debit) - Number(line.credit));

        if (isOutput) summary[type].output += amount;
        else summary[type].input += amount;
    });

    // 3. Prepare Detailed Transaction List (Sales / Output Focus) with B2B/B2C Split
    const invoiceRefs = [...new Set(
        lines
            .filter(l => l.journalEntry.reference && l.journalEntry.reference.startsWith('INV-'))
            .map(l => l.journalEntry.reference!)
    )];

    const invoices = await prisma.invoice.findMany({
        where: {
            companyId,
            invoiceNumber: { in: invoiceRefs }
        },
        include: { client: true }
    });

    const b2bTransactions: any[] = [];
    const b2cTransactions: any[] = [];

    invoices.forEach(inv => {
        // Find all GST lines associated with this invoice's journal entry
        const invLines = lines.filter(l => l.journalEntry.reference === inv.invoiceNumber);

        let cgst = 0, sgst = 0, igst = 0;

        // Sum up tax components from the ledger lines
        invLines.forEach(l => {
            const isOutput = ['2200', '2201', '2202'].includes(l.account.code); // Liability codes
            if (isOutput) {
                const val = Number(l.credit) - Number(l.debit);
                if (l.account.code === '2200') cgst += val;      // Output CGST
                else if (l.account.code === '2201') sgst += val; // Output SGST
                else if (l.account.code === '2202') igst += val; // Output IGST
            }
        });

        // Skip if no tax output (might be exempt or input only)
        if (cgst + sgst + igst <= 0) return;

        const taxableValue = Number(inv.subtotal);
        const txData = {
            date: inv.invoiceDate,
            invoiceNumber: inv.invoiceNumber,
            clientName: inv.client.name,
            clientGstin: inv.client.gstin || 'N/A',
            taxableValue,
            cgst,
            sgst,
            igst,
            totalTax: cgst + sgst + igst,
            totalAmount: Number(inv.total)
        };

        if (inv.client.gstin && inv.client.gstin.length > 5) {
            b2bTransactions.push(txData);
        } else {
            b2cTransactions.push(txData);
        }
    });

    // Sort by date desc
    const sortFn = (a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime();
    b2bTransactions.sort(sortFn);
    b2cTransactions.sort(sortFn);

    return { summary, b2bTransactions, b2cTransactions };
};

const round2Money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface Gstr1TaxLine {
    name: string;
    rate: number;
    amount: number;
}

/**
 * D4: GSTR-1 (outward supplies) invoice-based data. Ledger se nahi - invoice
 * rows + applied tax snapshots se banti hai, credit notes (applied) CDNR/CDNUR
 * me aati hain. B2B = client GSTIN present, B2C = baaki (rate-wise aggregate).
 */
export const getGstr1Data = async (companyId: string, startDate: Date, endDate: Date) => {
    const start = new Date(startDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(endDate);
    end.setHours(23, 59, 59, 999);

    const company = await prisma.company.findUnique({
        where: { id: companyId },
        select: { gstin: true, name: true }
    });

    const invoices = await prisma.invoice.findMany({
        where: {
            companyId,
            invoiceDate: { gte: start, lte: end },
            status: { in: ['sent', 'paid', 'partial'] }
        },
        include: { client: true, items: { include: { appliedTaxes: true } } },
        orderBy: { invoiceDate: 'asc' }
    });

    const b2b: any[] = [];
    const b2cMap = new Map<string, any>();
    let invoiceTotalSum = 0;

    for (const inv of invoices) {
        invoiceTotalSum += Number(inv.total);
        const taxMap = new Map<string, Gstr1TaxLine>();
        for (const item of inv.items) {
            for (const t of item.appliedTaxes) {
                const name = t.name || 'Tax';
                const rate = Number(t.percentage);
                const key = `${name}:${rate}`;
                const row = taxMap.get(key) || { name, rate, amount: 0 };
                row.amount = round2Money(row.amount + Number(t.amount));
                taxMap.set(key, row);
            }
        }

        const taxes = [...taxMap.values()];
        const cgst = round2Money(taxes.filter(t => t.name.toUpperCase().includes('CGST')).reduce((s, t) => s + t.amount, 0));
        const sgst = round2Money(taxes.filter(t => t.name.toUpperCase().includes('SGST')).reduce((s, t) => s + t.amount, 0));
        const igst = round2Money(taxes.filter(t => t.name.toUpperCase().includes('IGST')).reduce((s, t) => s + t.amount, 0));
        const totalTax = round2Money(taxes.reduce((s, t) => s + t.amount, 0));
        const taxableValue = Number(inv.subtotal);
        const clientGstin = inv.client?.gstin?.trim() || null;

        if (clientGstin && clientGstin.length > 5) {
            b2b.push({
                invoiceNumber: inv.invoiceNumber,
                invoiceDate: inv.invoiceDate.toISOString().slice(0, 10),
                clientName: inv.client?.name || 'Unknown',
                clientGstin,
                placeOfSupply: inv.client?.state || null,
                invoiceValue: Number(inv.total),
                taxableValue,
                cgst,
                sgst,
                igst,
                totalTax,
                taxes
            });
        } else {
            const taxRate = taxableValue > 0 ? Math.round((totalTax / taxableValue) * 10000) / 100 : 0;
            const key = String(taxRate);
            const agg = b2cMap.get(key) || {
                type: 'OE', taxRate, taxableValue: 0, cgst: 0, sgst: 0, igst: 0, totalTax: 0
            };
            agg.taxableValue = round2Money(agg.taxableValue + taxableValue);
            agg.cgst = round2Money(agg.cgst + cgst);
            agg.sgst = round2Money(agg.sgst + sgst);
            agg.igst = round2Money(agg.igst + igst);
            agg.totalTax = round2Money(agg.totalTax + totalTax);
            b2cMap.set(key, agg);
        }
    }

    const creditNotes = await prisma.creditNote.findMany({
        where: { companyId, status: 'applied', creditNoteDate: { gte: start, lte: end } },
        include: { invoice: { include: { client: true } }, client: true },
        orderBy: { creditNoteDate: 'asc' }
    });

    const cdnr: any[] = [];
    const cdnur: any[] = [];

    for (const cn of creditNotes) {
        const client = cn.invoice?.client || cn.client;
        const clientGstin = client?.gstin?.trim() || null;
        const breakup: Array<{ name?: string; amount?: unknown }> = Array.isArray(cn.taxBreakup)
            ? (cn.taxBreakup as any[])
            : [];
        const cgst = round2Money(breakup.filter(p => String(p.name || '').toUpperCase().includes('CGST')).reduce((s, p) => s + Number(p.amount || 0), 0));
        const sgst = round2Money(breakup.filter(p => String(p.name || '').toUpperCase().includes('SGST')).reduce((s, p) => s + Number(p.amount || 0), 0));
        const igst = round2Money(breakup.filter(p => String(p.name || '').toUpperCase().includes('IGST')).reduce((s, p) => s + Number(p.amount || 0), 0));
        let totalTax = round2Money(cgst + sgst + igst);

        // Breakup na ho par tax ho to wo unclassified GST hai - summary me dikhna chahiye.
        const taxAmount = Number(cn.taxAmount);
        if (Math.abs(totalTax - taxAmount) > 0.01) totalTax = taxAmount;

        const row = {
            creditNoteNumber: cn.creditNoteNumber,
            creditNoteDate: cn.creditNoteDate.toISOString().slice(0, 10),
            clientName: client?.name || 'Unknown',
            clientGstin,
            reason: cn.reason,
            taxableValue: Number(cn.amount),
            cgst,
            sgst,
            igst,
            totalTax: round2Money(totalTax),
            totalAmount: Number(cn.totalAmount)
        };
        if (clientGstin && clientGstin.length > 5) cdnr.push(row);
        else cdnur.push(row);
    }

    const b2cs = [...b2cMap.values()].sort((a, b) => a.taxRate - b.taxRate);
    const sumBy = (rows: any[], field: string) => round2Money(rows.reduce((s, r) => s + Number(r[field] || 0), 0));
    const allInvoiceRows = [...b2b, ...b2cs];
    const allCnRows = [...cdnr, ...cdnur];

    return {
        gstin: company?.gstin || null,
        companyName: company?.name || null,
        period: `${String(end.getMonth() + 1).padStart(2, '0')}${end.getFullYear()}`,
        periodStart: start.toISOString().slice(0, 10),
        periodEnd: end.toISOString().slice(0, 10),
        generatedAt: new Date().toISOString(),
        summary: {
            invoiceCount: invoices.length,
            b2bCount: b2b.length,
            b2csCount: b2cs.length,
            creditNoteCount: creditNotes.length,
            invoiceValue: round2Money(invoiceTotalSum),
            taxableValue: sumBy(allInvoiceRows, 'taxableValue'),
            cgst: sumBy(allInvoiceRows, 'cgst'),
            sgst: sumBy(allInvoiceRows, 'sgst'),
            igst: sumBy(allInvoiceRows, 'igst'),
            totalTax: sumBy(allInvoiceRows, 'totalTax'),
            creditNoteValue: sumBy(allCnRows, 'totalAmount'),
            creditNoteTaxableValue: sumBy(allCnRows, 'taxableValue'),
            creditNoteCgst: sumBy(allCnRows, 'cgst'),
            creditNoteSgst: sumBy(allCnRows, 'sgst'),
            creditNoteIgst: sumBy(allCnRows, 'igst')
        },
        b2b,
        b2cs,
        cdnr,
        cdnur
    };
};

export const generateGstr1Csv = (data: Awaited<ReturnType<typeof getGstr1Data>>) => {
    const headers = [
        'Section', 'Document Number', 'Date', 'Client', 'GSTIN', 'Place of Supply',
        'Taxable Value', 'CGST', 'SGST', 'IGST', 'Total Tax', 'Document Value'
    ];
    const rows: (string | number)[][] = [];

    data.b2b.forEach(r => rows.push([
        'B2B', r.invoiceNumber, r.invoiceDate, r.clientName, r.clientGstin || '', r.placeOfSupply || '',
        r.taxableValue, r.cgst, r.sgst, r.igst, r.totalTax, r.invoiceValue
    ]));
    data.b2cs.forEach(r => rows.push([
        'B2CS', `B2CS-${r.taxRate}`, '', '', '', '',
        r.taxableValue, r.cgst, r.sgst, r.igst, r.totalTax, round2Money(r.taxableValue + r.totalTax)
    ]));
    data.cdnr.forEach(r => rows.push([
        'CDNR', r.creditNoteNumber, r.creditNoteDate, r.clientName, r.clientGstin || '', '',
        r.taxableValue, r.cgst, r.sgst, r.igst, r.totalTax, r.totalAmount
    ]));
    data.cdnur.forEach(r => rows.push([
        'CDNUR', r.creditNoteNumber, r.creditNoteDate, r.clientName, '', '',
        r.taxableValue, r.cgst, r.sgst, r.igst, r.totalTax, r.totalAmount
    ]));

    return rowsToCsv(headers, rows);
};

export const getBalanceSheet = async (companyId: string) => {
    // Balance Sheet is "As of Now" (using running balances)
    const accounts = await prisma.ledgerAccount.findMany({
        where: {
            companyId,
            type: { in: ['asset', 'liability', 'equity', 'income', 'expense'] }
        },
        orderBy: { code: 'asc' }
    });

    const incomeTotal = accounts
        .filter(a => a.type === 'income')
        .reduce((sum, a) => sum + Number(a.balance), 0);

    const expenseTotal = accounts
        .filter(a => a.type === 'expense')
        .reduce((sum, a) => sum + Number(a.balance), 0);

    const netProfit = incomeTotal - expenseTotal;

    const bsAccounts = accounts.filter(a => ['asset', 'liability', 'equity'].includes(a.type));

    // Append Current Period Net Profit / (Loss) under Equity for tax/CA compliance identity
    if (Math.abs(netProfit) > 0.001) {
        bsAccounts.push({
            id: 'virtual-net-profit',
            companyId,
            code: '3999',
            name: 'Current Period Net Profit / (Loss)',
            type: 'equity',
            balance: new Decimal(netProfit),
            isActive: true,
            createdAt: new Date(),
            updatedAt: new Date()
        } as any);
    }

    return bsAccounts;
};

export const getProfitAndLoss = async (companyId: string, startDate?: Date, endDate?: Date) => {
    let accounts = [];
    if (startDate && endDate) {
        // Periodic P&L: Sum of transactions in the period
        const aggs = await prisma.journalEntryLine.groupBy({
            by: ['accountId'],
            where: {
                account: { companyId, type: { in: ['income', 'expense'] } },
                journalEntry: {
                    companyId,
                    date: { gte: startDate, lte: endDate },
                    status: 'posted'
                }
            },
            _sum: { debit: true, credit: true }
        });

        const allPnlAccounts = await prisma.ledgerAccount.findMany({
            where: { companyId, type: { in: ['income', 'expense'] } },
            orderBy: { code: 'asc' }
        });

        accounts = allPnlAccounts.map(acc => {
            const match = aggs.find(a => a.accountId === acc.id);
            const debit = Number(match?._sum.debit || 0);
            const credit = Number(match?._sum.credit || 0);
            // Income: Credit +, Expense: Debit +
            const netChange = acc.type === 'expense' ? (debit - credit) : (credit - debit);

            return {
                ...acc,
                balance: netChange // Override running balance with period balance
            };
        });
    } else {
        // Life-to-Date P&L (Running Balances)
        accounts = await prisma.ledgerAccount.findMany({
            where: {
                companyId,
                type: { in: ['income', 'expense'] }
            },
            orderBy: { code: 'asc' }
        });
    }

    // Indian Categorization Logic (Gross Profit vs Net Profit)
    // Direct Income: 4000-4099
    // Direct Expense: 5000-5099 (Wages, Factory Rent etc)
    // Indirect Income: 4100+
    // Indirect Expense: 5100+

    return {
        revenue: accounts.filter(a => a.type === 'income' && (a.code.startsWith('40') || a.code.startsWith('41'))),
        costOfGoodsSold: accounts.filter(a => a.type === 'expense' && a.code.startsWith('50')),
        otherIncome: accounts.filter(a => a.type === 'income' && !a.code.startsWith('40') && !a.code.startsWith('41')),
        operatingExpenses: accounts.filter(a => a.type === 'expense' && !a.code.startsWith('50'))
    };
};

/**
 * Deletes all journal entries and lines for a specific reference
 */
export const deleteLedgerPostings = async (reference: string, companyId?: string, prismaTx?: any) => {
    const scopedWhere: any = { reference, ...(companyId ? { companyId } : {}) };
    const execute = async (tx: any) => {
        // 1. Find all entries for this reference (company-scoped when provided)
        const entries = await tx.journalEntry.findMany({
            where: scopedWhere,
            include: { lines: { include: { account: true } } }
        });

        // 1.5 Check Ledger Lock for all entries to be deleted
        for (const entry of entries) {
            await checkLedgerLock(entry.companyId, entry.date);
        }

        // 2. Revert balances for posted entries only (drafts never applied balances)
        for (const entry of entries) {
            if (entry.status !== 'posted') continue;
            for (const line of entry.lines) {
                const account = line.account;
                let balanceChange = 0;
                const debit = Number(line.debit);
                const credit = Number(line.credit);

                // Reversal logic: opposite of createJournalEntry
                if (['asset', 'expense'].includes(account.type)) {
                    balanceChange = credit - debit; // To revert a debit (+), we subtract it
                } else {
                    balanceChange = debit - credit; // To revert a credit (+), we subtract it
                }

                await tx.ledgerAccount.update({
                    where: { id: account.id },
                    data: {
                        balance: { increment: balanceChange }
                    }
                });
            }
        }

        if (entries.length === 0) {
            return { count: 0 };
        }

        // 3. Audit Log (Bulk Deletion)
        await tx.auditLog.create({
            data: {
                companyId: entries[0].companyId,
                action: 'DELETE',
                module: 'ACCOUNTING',
                entityType: 'JournalEntry', // Representing multiple
                entityId: reference, // Using reference as ID
                details: `Deleted ${entries.length} ledger postings for reference ${reference}`,
                changes: { count: entries.length, reference } as any
            }
        });

        // 4. Delete headers (lines will cascade if setup, or we delete explicitly)
        return await tx.journalEntry.deleteMany({
            where: scopedWhere
        });
    };

    if (prismaTx) {
        return execute(prismaTx);
    } else {
        return await prisma.$transaction(execute);
    }
};

/**
 * Deletes a single journal entry and reverts balances.
 * Blocks system-linked references and reconciled lines to avoid orphaned ledgers.
 */
export const deleteJournalEntry = async (id: string, userId?: string, companyId?: string) => {
    return await prisma.$transaction(async (tx) => {
        const whereClause: any = { id };
        if (companyId) whereClause.companyId = companyId;

        const entry = await tx.journalEntry.findFirst({
            where: whereClause,
            include: { lines: { include: { account: true } } }
        });

        if (!entry) throw new Error('Journal Entry not found');

        if (isSystemLinkedReference(entry.reference)) {
            const isOrphan = await isOrphanSystemEntry(tx, entry.reference, entry.companyId);
            if (!isOrphan) {
                throw new Error(
                    `Cannot delete system-linked entry (${entry.reference}). Reverse or void the source invoice/payment/payroll so the ledger stays consistent.`
                );
            }
        }

        const reconciledCount = entry.lines.filter(l => l.reconciledAt).length;
        if (reconciledCount > 0) {
            throw new Error(`Cannot delete entry: ${reconciledCount} line(s) are reconciled. Unreconcile first.`);
        }

        // 0. Check Ledger Lock (using entry date)
        await checkLedgerLock(entry.companyId, new Date(entry.date));

        // 2. Revert balances if it was posted
        if (entry.status === 'posted') {
            for (const line of entry.lines) {
                await applyBalanceChange(tx, line.account, Number(line.debit), Number(line.credit), true);
            }
        }

        // 3. Delete the entry
        await tx.journalEntry.delete({
            where: { id }
        });

        // 4. Audit Log
        await tx.auditLog.create({
            data: {
                companyId: entry.companyId,
                userId,
                action: 'DELETE',
                module: 'ACCOUNTING',
                entityType: 'JournalEntry',
                entityId: id,
                details: `Deleted Journal Entry ${entry.reference}`,
                changes: { originalEntry: entry }
            }
        });

        return entry;
    });
};

/**
 * Automates GST-compliant Ledger posting for Invoices
 */
export const postInvoiceToLedger = async (invoiceId: string, companyId?: string, prismaTx?: any) => {
    const tx = prismaTx || prisma;
    const whereClause: any = { id: invoiceId };
    if (companyId) whereClause.companyId = companyId;

    const invoice = await tx.invoice.findFirst({
        where: whereClause,
        include: {
            client: true,
            items: { include: { appliedTaxes: true } }
        }
    });

    if (!invoice) throw new Error('Invoice not found');

    // Standardize reference: invoice.invoiceNumber already includes 'INV-' or 'QTN-'
    const reference = invoice.invoiceNumber;

    // Integrity: Delete any previous postings for this invoice to handle UPDATES
    // If it transitions to 'draft', 'canceled', or 'voided', this cleans up any old postings.
    await deleteLedgerPostings(reference, companyId ?? invoice.companyId, tx);

    // Sync Logic: Only 'sent', 'paid', or 'partial' invoices should have ledger entries.
    if (!['sent', 'paid', 'partial'].includes(invoice.status)) return;

    const ownerCompanyId = invoice.companyId;

    // MC-2: accounts role mapping se (per-company COA template), hardcoded codes nahi.
    const debtorsAcc = await getPostingAccount(ownerCompanyId, POSTING_ROLES.DEBTOR, tx);
    const salesAcc = await getPostingAccount(ownerCompanyId, POSTING_ROLES.SALES, tx);
    const discountAcc = await getPostingAccount(ownerCompanyId, POSTING_ROLES.DISCOUNT_ALLOWED, tx);

    const lines: JournalLineInput[] = [];

    // 1. Debit Total to Sundry Debtors (Net Receivable)
    lines.push({
        accountId: debtorsAcc.id,
        debit: Number(invoice.total)
    });

    // 2. Credit Subtotal to Sales Revenue (Gross Amount)
    lines.push({
        accountId: salesAcc.id,
        credit: Number(invoice.subtotal)
    });

    // 3. Credit Tax Components
    let totalTaxRecorded = 0;
    const taxMap: Record<string, number> = {};
    invoice.items.forEach((item: any) => {
        item.appliedTaxes.forEach((t: any) => {
            const name = t.name.toUpperCase();
            if (!taxMap[name]) taxMap[name] = 0;
            taxMap[name] += Number(t.amount);
            totalTaxRecorded += Number(t.amount);
        });
    });

    const taxAccountByRole: Record<string, any> = {};

    for (const [taxName, amount] of Object.entries(taxMap)) {
        if (amount <= 0) continue;

        const role = taxOutputRoleForName(taxName);
        if (!taxAccountByRole[role]) {
            taxAccountByRole[role] = await getPostingAccount(ownerCompanyId, role, tx);
        }

        lines.push({
            accountId: taxAccountByRole[role].id,
            credit: amount
        });
    }

    // 4. Discount line: only the invoice's own overall discount may be booked here.
    // Any other residual is a billing error, not a discount expense.
    const residual = new Decimal(Number(invoice.subtotal) + totalTaxRecorded - Number(invoice.total))
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    const invoiceDiscount = new Decimal(Number(invoice.discount || 0))
        .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

    if (residual.lt(-0.01)) {
        throw new Error(
            `Invoice totals inconsistent: subtotal ${Number(invoice.subtotal)} + tax ${totalTaxRecorded} - total ${Number(invoice.total)} = ${residual} (discount ${invoiceDiscount})`
        );
    }
    if (residual.minus(invoiceDiscount).abs().gt(0.01)) {
        throw new Error(
            `Invoice totals inconsistent: residual ${residual} does not match invoice discount ${invoiceDiscount}`
        );
    }
    if (residual.gt(0)) {
        lines.push({
            accountId: discountAcc.id,
            debit: Number(residual)
        });
    }

    return await createJournalEntry(
        ownerCompanyId,
        new Date(invoice.invoiceDate),
        `Invoice ${invoice.invoiceNumber} to ${invoice.client?.name || 'Client'}`,
        reference,
        lines,
        true, // Auto Post
        undefined,
        tx
    );
};

/**
 * D4: Credit note apply par GL posting (invoice posting ka mirror).
 * Dr Sales (taxable), Dr Output GST accounts (tax breakup), Cr Debtors (total).
 * Reference = creditNoteNumber (CN-...) - idempotent, manual edit se protected.
 */
export const postCreditNoteToLedger = async (creditNoteId: string, userId?: string, prismaTx?: any) => {
    const tx = prismaTx || prisma;
    const creditNote = await tx.creditNote.findUnique({
        where: { id: creditNoteId },
        include: { invoice: { include: { client: true } }, client: true }
    });
    if (!creditNote) throw new Error('Credit note not found');

    // Idempotent retry: agar journal pehle se linked hai to wahi return karo.
    if (creditNote.journalEntryId) {
        const existing = await tx.journalEntry.findUnique({ where: { id: creditNote.journalEntryId } });
        if (existing) return existing;
    }

    const amount = Number(creditNote.amount);
    const taxAmount = Number(creditNote.taxAmount);
    const totalAmount = Number(creditNote.totalAmount);

    if (!Number.isFinite(amount) || amount <= 0) {
        throw new Error('Invalid credit note amount for ledger posting');
    }
    if (!Number.isFinite(taxAmount) || taxAmount < 0) {
        throw new Error('Invalid credit note tax amount for ledger posting');
    }
    if (Math.abs(amount + taxAmount - totalAmount) > 0.01) {
        throw new Error('Credit note totals inconsistent: amount + tax != total');
    }

    const salesAcc = await getPostingAccount(creditNote.companyId, POSTING_ROLES.SALES, tx);
    const debtorAcc = await getPostingAccount(creditNote.companyId, POSTING_ROLES.DEBTOR, tx);

    const lines: JournalLineInput[] = [
        { accountId: salesAcc.id, debit: amount },
        { accountId: debtorAcc.id, credit: totalAmount },
    ];

    const breakup: Array<{ name?: string; amount?: unknown }> = Array.isArray(creditNote.taxBreakup)
        ? (creditNote.taxBreakup as any[])
        : [];
    const taxAccountByRole: Record<string, any> = {};
    let postedTax = 0;

    for (const part of breakup) {
        const partAmount = Number(part?.amount);
        if (!Number.isFinite(partAmount) || partAmount <= 0) continue;
        const role = taxOutputRoleForName(String(part?.name || ''));
        if (!taxAccountByRole[role]) {
            taxAccountByRole[role] = await getPostingAccount(creditNote.companyId, role, tx);
        }
        lines.push({ accountId: taxAccountByRole[role].id, debit: partAmount });
        postedTax += partAmount;
    }

    const remainder = Math.round((taxAmount - postedTax) * 100) / 100;
    if (remainder > 0.01) {
        // Breakup me split nahi mila - baaki tax country default output account par.
        if (!taxAccountByRole[POSTING_ROLES.TAX_OUTPUT_DEFAULT]) {
            taxAccountByRole[POSTING_ROLES.TAX_OUTPUT_DEFAULT] = await getPostingAccount(
                creditNote.companyId,
                POSTING_ROLES.TAX_OUTPUT_DEFAULT,
                tx
            );
        }
        lines.push({ accountId: taxAccountByRole[POSTING_ROLES.TAX_OUTPUT_DEFAULT].id, debit: remainder });
    } else if (remainder < -0.01) {
        throw new Error('Credit note tax breakup exceeds tax amount');
    }

    const clientName = creditNote.invoice?.client?.name || creditNote.client?.name;
    return createJournalEntry(
        creditNote.companyId,
        new Date(creditNote.creditNoteDate),
        `Credit note ${creditNote.creditNoteNumber}${clientName ? ` to ${clientName}` : ''}`,
        creditNote.creditNoteNumber,
        lines,
        true,
        userId,
        tx
    );
};

/**
 * Payment ledger reference: poora payment id (collision-free).
 * Pehle `PAY-${id.slice(-6)}` tha — do payments ka suffix same hone par ek dusre
 * ki ledger entries delete ho sakti thin.
 */
export const paymentLedgerReference = (paymentId: string): string =>
    `PAY-${paymentId.toUpperCase()}`;

/**
 * Automates Ledger posting for Payments
 */
export const postPaymentToLedger = async (paymentId: string, companyId?: string, prismaTx?: any) => {
    const tx = prismaTx || prisma;
    const whereClause: any = { id: paymentId };
    if (companyId) whereClause.invoice = { companyId };

    const payment = await tx.payment.findFirst({
        where: whereClause,
        include: { invoice: { include: { client: true } } }
    });

    if (!payment || !payment.invoice) throw new Error('Payment/Invoice not found');
    if (payment.status !== 'success') return;

    const reference = paymentLedgerReference(payment.id);

    // Integrity: Delete any previous postings for this payment
    await deleteLedgerPostings(reference, companyId ?? payment.invoice.companyId, tx);

    // Resolve accounts (MC-2 role mapping)
    const ownerCompanyId = payment.invoice.companyId;
    const bankAcc = await getPostingAccount(ownerCompanyId, POSTING_ROLES.BANK, tx);
    const cashAcc = await getPostingAccount(ownerCompanyId, POSTING_ROLES.CASH, tx);
    const debtorsAcc = await getPostingAccount(ownerCompanyId, POSTING_ROLES.DEBTOR, tx);

    const method = payment.paymentMethod?.toLowerCase() || 'bank';
    const receivingAcc = (method === 'cash') ? cashAcc : bankAcc;

    const lines: JournalLineInput[] = [
        { accountId: receivingAcc.id, debit: Number(payment.amount) },
        { accountId: debtorsAcc.id, credit: Number(payment.amount) }
    ];

    return await createJournalEntry(
        ownerCompanyId,
        new Date(payment.paymentDate),
        `Payment received for Invoice ${payment.invoice.invoiceNumber}`,
        reference,
        lines,
        true,
        undefined,
        tx
    );
};

export const getJournalEntries = async (companyId: string, limit = 50) => {
    return await prisma.journalEntry.findMany({
        where: { companyId },
        include: {
            lines: {
                include: { account: true }
            }
        },
        orderBy: { date: 'desc' },
        take: limit
    });
};

export const reconcileCompanyLedger = async (companyId: string) => {
    // 0. BACKFILL: Find sent/paid invoices missing from ledger and create entries
    const invoices = await prisma.invoice.findMany({
        where: {
            companyId,
            status: { in: ['sent', 'paid', 'partial'] }
        }
    });

    let backfilledCount = 0;
    for (const inv of invoices) {
        // Check if journal entry exists (Reference matches Invoice Number)
        const exists = await prisma.journalEntry.count({
            where: {
                companyId,
                reference: inv.invoiceNumber
            }
        });

        if (exists === 0) {
            try {
                // Determine user ID if possible (system action)
                // We use a try-catch to avoid breaking the whole sync process for one bad invoice
                await postInvoiceToLedger(inv.id);
                backfilledCount++;
                console.log(`[Reconcile] Backfilled ledger for invoice: ${inv.invoiceNumber}`);
            } catch (err) {
                console.error(`[Reconcile] Failed to backfill invoice ${inv.invoiceNumber}:`, err);
            }
        }
    }

    return await prisma.$transaction(async (tx) => {
        // 1. Reset all balances to 0
        await tx.ledgerAccount.updateMany({
            where: { companyId },
            data: { balance: new Decimal(0) }
        });

        // 2. Fetch aggregated debit/credit totals per account from DB (optimized bulk aggregation)
        const aggs = await tx.journalEntryLine.groupBy({
            by: ['accountId'],
            where: {
                journalEntry: {
                    companyId,
                    status: 'posted'
                }
            },
            _sum: {
                debit: true,
                credit: true
            }
        });

        // 3. Fetch all accounts to update
        const accounts = await tx.ledgerAccount.findMany({
            where: { companyId }
        });

        // 4. Update ledger accounts with correct balances
        for (const account of accounts) {
            const match = aggs.find(a => a.accountId === account.id);
            const debit = Number(match?._sum.debit || 0);
            const credit = Number(match?._sum.credit || 0);

            let balance = 0;
            if (['asset', 'expense'].includes(account.type)) {
                balance = debit - credit;
            } else {
                balance = credit - debit;
            }

            await tx.ledgerAccount.update({
                where: { id: account.id },
                data: { balance: new Decimal(balance) }
            });
        }

        return {
            success: true,
            accountsReconciled: accounts.length,
            backfilledInvoices: backfilledCount
        };
    });
};


export const generateReportPDF = async (
    companyId: string,
    type: ExportReportType,
    startDate?: Date,
    endDate?: Date
) => {
    if (type === 'CHART_OF_ACCOUNTS' || type === 'JOURNAL' || type === 'AGING') {
        throw new Error(`PDF export is not available for ${type}. Use CSV format instead.`);
    }

    // 1. Fetch Company Info
    const company = await prisma.company.findUnique({
        where: { id: companyId }
    });

    if (!company) throw new Error('Company not found');

    // MC-3: reports company currency/locale me (fallback INR/en-IN).
    const reportLocale = getLocaleConfig(company.locale || 'en-IN').code;
    const reportCurrency = company.currency || 'INR';

    // 2. Fetch Data & Build HTML Content
    let title = '';
    let contentHtml = '';
    const period = startDate && endDate
        ? `${startDate.toLocaleDateString(reportLocale)} - ${endDate.toLocaleDateString(reportLocale)}`
        : `As of ${new Date().toLocaleDateString(reportLocale)}`;

    const formatCurrency = (amount: number) => formatCurrencyWithCode(amount, reportCurrency, reportLocale);

    if (type === 'TRIAL_BALANCE') {
        title = 'Trial Balance';
        const data = await getTrialBalance(companyId);
        const totalDebit = data.reduce((sum, acc) => {
            const val = Number(acc.balance);
            return sum + (['asset', 'expense'].includes(acc.type) ? val : 0);
        }, 0);
        const totalCredit = data.reduce((sum, acc) => {
            const val = Number(acc.balance);
            return sum + (['liability', 'equity', 'income'].includes(acc.type) ? val : 0);
        }, 0);

        contentHtml = `
            <table>
                <thead>
                    <tr>
                        <th>Account Code</th>
                        <th>Account Name</th>
                        <th style="text-align:right">Debit</th>
                        <th style="text-align:right">Credit</th>
                    </tr>
                </thead>
                <tbody>
                    ${data.map(acc => {
            const bal = Number(acc.balance);
            const isDebit = ['asset', 'expense'].includes(acc.type);
            return `
                        <tr>
                            <td>${acc.code}</td>
                            <td>${acc.name}</td>
                            <td class="amount">${isDebit ? formatCurrency(bal) : ''}</td>
                            <td class="amount">${!isDebit ? formatCurrency(bal) : ''}</td>
                        </tr>
                        `;
        }).join('')}
                    <tr class="total-row">
                        <td colspan="2">Total</td>
                        <td class="amount">${formatCurrency(totalDebit)}</td>
                        <td class="amount">${formatCurrency(totalCredit)}</td>
                    </tr>
                </tbody>
            </table>
        `;
    } else if (type === 'PROFIT_LOSS') {
        title = 'Profit & Loss Statement';
        const data = await getProfitAndLoss(companyId, startDate, endDate);

        const renderSection = (items: any[], sectionTitle: string) => {
            if (items.length === 0) return '';
            const total = items.reduce((sum, item) => sum + Number(item.balance), 0);
            return `
                <tr class="section-header"><td colspan="2">${sectionTitle}</td></tr>
                ${items.map(item => `
                    <tr>
                        <td>${item.name}</td>
                        <td class="amount">${formatCurrency(Number(item.balance))}</td>
                    </tr>
                `).join('')}
                <tr class="total-row">
                    <td>Total ${sectionTitle}</td>
                    <td class="amount">${formatCurrency(total)}</td>
                </tr>
            `;
        };

        const totalRevenue = data.revenue.reduce((s, i) => s + Number(i.balance), 0);
        const totalCOGS = data.costOfGoodsSold.reduce((s, i) => s + Number(i.balance), 0);
        const grossProfit = totalRevenue - totalCOGS;
        const totalOpex = data.operatingExpenses.reduce((s, i) => s + Number(i.balance), 0);
        const totalOtherIncome = data.otherIncome.reduce((s, i) => s + Number(i.balance), 0);
        const netProfit = grossProfit - totalOpex + totalOtherIncome;

        contentHtml = `
            <table>
                <tbody>
                    ${renderSection(data.revenue, 'Revenue')}
                    ${renderSection(data.costOfGoodsSold, 'Cost of Goods Sold')}
                    <tr class="total-row" style="background-color: #e0f2f1;">
                        <td>Gross Profit</td>
                        <td class="amount">${formatCurrency(grossProfit)}</td>
                    </tr>
                    ${renderSection(data.operatingExpenses, 'Operating Expenses')}
                    ${renderSection(data.otherIncome, 'Other Income')}
                    <tr class="total-row" style="background-color: #d1fae5; font-size: 14px;">
                        <td>Net Profit</td>
                        <td class="amount">${formatCurrency(netProfit)}</td>
                    </tr>
                </tbody>
            </table>
        `;

    } else if (type === 'BALANCE_SHEET') {
        title = 'Balance Sheet';
        const accounts = await getBalanceSheet(companyId);

        const assets = accounts.filter(a => a.type === 'asset');
        const liabilities = accounts.filter(a => a.type === 'liability');
        const equity = accounts.filter(a => a.type === 'equity');

        const totalAssets = assets.reduce((s, a) => s + Number(a.balance), 0);
        const totalLiabilities = liabilities.reduce((s, a) => s + Number(a.balance), 0);
        const totalEquity = equity.reduce((s, a) => s + Number(a.balance), 0);

        const renderGroup = (items: any[], name: string) => {
            if (items.length === 0) return '';
            return `
                <tr class="section-header"><td colspan="2">${name}</td></tr>
                ${items.map(item => `
                    <tr>
                        <td>${item.name}</td>
                        <td class="amount">${formatCurrency(Number(item.balance))}</td>
                    </tr>
                `).join('')}
            `;
        };

        contentHtml = `
            <table>
                <tbody>
                    ${renderGroup(assets, 'Assets')}
                    <tr class="total-row"><td>Total Assets</td><td class="amount">${formatCurrency(totalAssets)}</td></tr>
                    
                    ${renderGroup(liabilities, 'Liabilities')}
                    <tr class="total-row"><td>Total Liabilities</td><td class="amount">${formatCurrency(totalLiabilities)}</td></tr>

                    ${renderGroup(equity, 'Equity')}
                    <tr class="total-row"><td>Total Equity</td><td class="amount">${formatCurrency(totalEquity)}</td></tr>

                    <tr class="total-row" style="background-color: #eef2f5;">
                        <td>Total Liabilities & Equity</td>
                        <td class="amount">${formatCurrency(totalLiabilities + totalEquity)}</td>
                    </tr>
                </tbody>
            </table>
        `;

    } else if (type === 'GST_SUMMARY') {
        title = 'GST Summary Report';
        if (!startDate || !endDate) throw new Error('Date range required for GST Report');
        const gstData = await getGstSummary(companyId, startDate, endDate);

        contentHtml = `
            <h3>Input vs Output Tax</h3>
            <table>
                <thead>
                    <tr><th>Component</th><th style="text-align:right">Amount</th></tr>
                </thead>
                <tbody>
                    <tr><td>CGST Input</td><td class="amount">${formatCurrency(gstData.summary.CGST.input)}</td></tr>
                    <tr><td>SGST Input</td><td class="amount">${formatCurrency(gstData.summary.SGST.input)}</td></tr>
                    <tr><td>IGST Input</td><td class="amount">${formatCurrency(gstData.summary.IGST.input)}</td></tr>
                    <tr class="total-row"><td>Total Input</td><td class="amount">${formatCurrency(gstData.summary.CGST.input + gstData.summary.SGST.input + gstData.summary.IGST.input)}</td></tr>
                    <tr><td colspan="2" style="height: 10px;"></td></tr>
                    <tr><td>CGST Output</td><td class="amount">${formatCurrency(gstData.summary.CGST.output)}</td></tr>
                    <tr><td>SGST Output</td><td class="amount">${formatCurrency(gstData.summary.SGST.output)}</td></tr>
                    <tr><td>IGST Output</td><td class="amount">${formatCurrency(gstData.summary.IGST.output)}</td></tr>
                    <tr class="total-row"><td>Total Output</td><td class="amount">${formatCurrency(gstData.summary.CGST.output + gstData.summary.SGST.output + gstData.summary.IGST.output)}</td></tr>
                    <tr class="total-row" style="background-color: #e0f2fe;"><td>Net Payable</td><td class="amount">${formatCurrency((gstData.summary.CGST.output + gstData.summary.SGST.output + gstData.summary.IGST.output) - (gstData.summary.CGST.input + gstData.summary.SGST.input + gstData.summary.IGST.input))}</td></tr>
                </tbody>
            </table>

            <h3>B2B Transactions (Registered Clients)</h3>
            <table>
                <thead>
                    <tr>
                        <th>Date</th>
                        <th>Inv #</th>
                        <th>Client</th>
                        <th>GSTIN</th>
                        <th style="text-align:right">Taxable</th>
                        <th style="text-align:right">Tax</th>
                        <th style="text-align:right">Total</th>
                    </tr>
                </thead>
                <tbody>
                    ${gstData.b2bTransactions.length > 0 ? gstData.b2bTransactions.map((tx: any) => `
                        <tr>
                            <td>${new Date(tx.date).toLocaleDateString(reportLocale)}</td>
                            <td>${tx.invoiceNumber}</td>
                            <td>${tx.clientName}</td>
                            <td>${tx.clientGstin}</td>
                            <td class="amount">${formatCurrency(tx.taxableValue)}</td>
                            <td class="amount">${formatCurrency(tx.totalTax)}</td>
                            <td class="amount">${formatCurrency(tx.totalAmount)}</td>
                        </tr>
                    `).join('') : '<tr><td colspan="7" style="text-align:center">No B2B Transactions</td></tr>'}
                </tbody>
            </table>

            <h3>B2C Transactions (Unregistered)</h3>
            <table>
                <thead>
                    <tr>
                        <th>Date</th>
                        <th>Inv #</th>
                        <th>Client</th>
                        <th style="text-align:right">Taxable</th>
                        <th style="text-align:right">Tax</th>
                        <th style="text-align:right">Total</th>
                    </tr>
                </thead>
                <tbody>
                    ${gstData.b2cTransactions.length > 0 ? gstData.b2cTransactions.map((tx: any) => `
                        <tr>
                            <td>${new Date(tx.date).toLocaleDateString(reportLocale)}</td>
                            <td>${tx.invoiceNumber}</td>
                            <td>${tx.clientName}</td>
                            <td class="amount">${formatCurrency(tx.taxableValue)}</td>
                            <td class="amount">${formatCurrency(tx.totalTax)}</td>
                            <td class="amount">${formatCurrency(tx.totalAmount)}</td>
                        </tr>
                    `).join('') : '<tr><td colspan="6" style="text-align:center">No B2C Transactions</td></tr>'}
                </tbody>
            </table>
        `;
    }

    const fullHtml = `
        <!DOCTYPE html>
        <html>
        <head>
            <style>
                body { font-family: 'Helvetica', sans-serif; padding: 40px; color: #333; }
                .header { text-align: center; margin-bottom: 30px; border-bottom: 2px solid #000; padding-bottom: 20px; }
                .company-name { font-size: 24px; font-weight: bold; margin-bottom: 5px; text-transform: uppercase; }
                .report-title { font-size: 18px; color: #555; margin-bottom: 5px; text-transform: uppercase; letter-spacing: 1px; }
                .period { font-size: 12px; color: #888; font-weight: bold; }
                table { width: 100%; border-collapse: collapse; margin-top: 20px; margin-bottom: 30px; }
                th, td { border-bottom: 1px solid #eee; padding: 10px; font-size: 11px; }
                th { text-align: left; background-color: #f8f9fa; font-weight: bold; text-transform: uppercase; color: #555; }
                .amount { text-align: right; font-family: 'Courier New', monospace; font-weight: bold; }
                .total-row td { border-top: 2px solid #333; font-weight: bold; background-color: #f9fafb; }
                .section-header td { font-weight: bold; background-color: #eef2f5; color: #1e293b; padding-top: 15px; }
                h3 { font-size: 14px; text-transform: uppercase; margin-top: 30px; border-bottom: 1px solid #ddd; padding-bottom: 5px; }
            </style>
        </head>
        <body>
            <div class="header">
                <div class="company-name">${company.name}</div>
                <div class="report-title">${title}</div>
                <div class="period">${period}</div>
            </div>
            ${contentHtml}
            <div style="margin-top: 50px; text-align: center; font-size: 10px; color: #888;">
                Generated by Applizor ERP on ${new Date().toLocaleString(reportLocale)}
            </div>
        </body>
        </html>
    `;

    return await PDFService.generateGenericPDF(fullHtml, {});
};

const accountingService = {
    seedAccounts,
    createJournalEntry,
    updateJournalEntry,
    getTrialBalance,
    getGeneralLedger,
    getBalanceSheet,
    getProfitAndLoss,
    getGstSummary,
    getGstr1Data,
    generateGstr1Csv,
    getAgingReportData,
    getAccountByCode,
    ensureAccount,
    updateAccount,
    deleteAccount,
    postInvoiceToLedger,
    postPaymentToLedger,
    postCreditNoteToLedger,
    getJournalEntries,
    reconcileCompanyLedger,
    deleteLedgerPostings,
    deleteJournalEntry,
    generateReportPDF,
    generateReportCSV,
    DEFAULT_ACCOUNTS
};

export default accountingService;
