import prisma from '../prisma/client';
import { ensureAccount } from './accounting.service';

// MC-2: role-based posting account mapping.
// Posting code (invoice/payment/payroll) account IDs hardcode nahi karta; role se
// resolve karta hai. Role -> account mapping per company COA template se seed hoti hai,
// aur mapping na mile to legacy DEFAULT_ACCOUNTS code fallback chalta hai.

export const POSTING_ROLES = {
    CASH: 'cash',
    BANK: 'bank',
    DEBTOR: 'debtor',
    CREDITOR: 'creditor',
    SALARY_PAYABLE: 'salary_payable',
    TAX_OUTPUT_CGST: 'tax_output_cgst',
    TAX_OUTPUT_SGST: 'tax_output_sgst',
    TAX_OUTPUT_IGST: 'tax_output_igst',
    // VAT/GST (non-IN) aur unknown tax naam ke liye country default output tax account.
    TAX_OUTPUT_DEFAULT: 'tax_output_default',
    TAX_INPUT_CGST: 'tax_input_cgst',
    TAX_INPUT_SGST: 'tax_input_sgst',
    TAX_INPUT_IGST: 'tax_input_igst',
    SALES: 'sales',
    SERVICE_INCOME: 'service_income',
    SALARY_EXPENSE: 'salary_expense',
    EMPLOYER_STATUTORY_EXPENSE: 'employer_statutory_expense',
    DISCOUNT_ALLOWED: 'discount_allowed',
    PF_PAYABLE: 'pf_payable',
    ESI_PAYABLE: 'esi_payable',
    PT_PAYABLE: 'pt_payable',
    TDS_PAYABLE: 'tds_payable',
    // PM-5b: expense approval posting (Dr expense / Cr creditor).
    EXPENSE_DEFAULT: 'expense_default',
    CREDITOR_DEFAULT: 'creditor_default',
    // D7: loan disbursement/settlement aur interest recognition.
    LOAN_RECEIVABLE: 'loan_receivable',
    INTEREST_INCOME: 'interest_income',
} as const;

export type PostingRole = typeof POSTING_ROLES[keyof typeof POSTING_ROLES];

// Legacy DEFAULT_ACCOUNTS code jo pehle hardcode tha. Mapping na mile to yahi account
// ensure hota hai taaki existing tenants ka posting behaviour na badle.
export const LEGACY_ROLE_ACCOUNTS: Record<string, { code: string; name: string; type: string }> = {
    [POSTING_ROLES.CASH]: { code: '1000', name: 'Cash', type: 'asset' },
    [POSTING_ROLES.BANK]: { code: '1001', name: 'Bank Account', type: 'asset' },
    [POSTING_ROLES.DEBTOR]: { code: '1200', name: 'Sundry Debtors', type: 'asset' },
    [POSTING_ROLES.CREDITOR]: { code: '2000', name: 'Sundry Creditors', type: 'liability' },
    [POSTING_ROLES.SALARY_PAYABLE]: { code: '2100', name: 'Salaries Payable', type: 'liability' },
    [POSTING_ROLES.TAX_OUTPUT_CGST]: { code: '2200', name: 'Output CGST', type: 'liability' },
    [POSTING_ROLES.TAX_OUTPUT_SGST]: { code: '2201', name: 'Output SGST', type: 'liability' },
    [POSTING_ROLES.TAX_OUTPUT_IGST]: { code: '2202', name: 'Output IGST', type: 'liability' },
    // Legacy default: unknown tax naam CGST account par jata tha.
    [POSTING_ROLES.TAX_OUTPUT_DEFAULT]: { code: '2200', name: 'Output CGST', type: 'liability' },
    [POSTING_ROLES.TAX_INPUT_CGST]: { code: '1300', name: 'Input CGST', type: 'asset' },
    [POSTING_ROLES.TAX_INPUT_SGST]: { code: '1301', name: 'Input SGST', type: 'asset' },
    [POSTING_ROLES.TAX_INPUT_IGST]: { code: '1302', name: 'Input IGST', type: 'asset' },
    [POSTING_ROLES.SALES]: { code: '4000', name: 'Sales Revenue', type: 'income' },
    [POSTING_ROLES.SERVICE_INCOME]: { code: '4100', name: 'Service Income', type: 'income' },
    [POSTING_ROLES.SALARY_EXPENSE]: { code: '5000', name: 'Salary Expense', type: 'expense' },
    [POSTING_ROLES.EMPLOYER_STATUTORY_EXPENSE]: { code: '5010', name: 'Employer Statutory Expense', type: 'expense' },
    [POSTING_ROLES.DISCOUNT_ALLOWED]: { code: '5201', name: 'Discount Allowed', type: 'expense' },
    [POSTING_ROLES.PF_PAYABLE]: { code: '2400', name: 'PF Payable', type: 'liability' },
    [POSTING_ROLES.ESI_PAYABLE]: { code: '2410', name: 'ESI Payable', type: 'liability' },
    [POSTING_ROLES.PT_PAYABLE]: { code: '2420', name: 'Professional Tax Payable', type: 'liability' },
    [POSTING_ROLES.TDS_PAYABLE]: { code: '2300', name: 'TDS Payable', type: 'liability' },
    [POSTING_ROLES.EXPENSE_DEFAULT]: { code: '5200', name: 'General & Admin Expense', type: 'expense' },
    [POSTING_ROLES.CREDITOR_DEFAULT]: { code: '2000', name: 'Sundry Creditors', type: 'liability' },
    // D7: loan receivable (asset) aur interest income - legacy COA codes.
    [POSTING_ROLES.LOAN_RECEIVABLE]: { code: '1250', name: 'Employee Loans Receivable', type: 'asset' },
    [POSTING_ROLES.INTEREST_INCOME]: { code: '4200', name: 'Interest Income', type: 'income' },
};

// Role ke liye code preference - is order me pehla existing account jeetta hai.
// Salary payable ke liye 2430 (Net Salary Payable) 2100 (jo kai templates me Capital Account hai) se pehle.
export const ROLE_CODE_PREFERENCE: Record<string, string[]> = {
    [POSTING_ROLES.SALARY_PAYABLE]: ['2430', '2100'],
};

const assertKnownRole = (role: string) => {
    if (!LEGACY_ROLE_ACCOUNTS[role]) {
        throw new Error(`Unknown posting role: ${role}`);
    }
};

/**
 * Role ka LedgerAccount resolve karta hai.
 * 1. Company ki PostingAccountMapping (COA template role / admin override).
 * 2. Mapping na mile (ya account delete ho gaya) to legacy DEFAULT_ACCOUNTS code ensure.
 */
export const getPostingAccount = async (companyId: string, role: string, prismaTx?: any) => {
    assertKnownRole(role);
    const db = prismaTx || prisma;

    if (db.postingAccountMapping?.findUnique) {
        const mapping = await db.postingAccountMapping.findUnique({
            where: { companyId_role: { companyId, role } },
            include: { ledgerAccount: true },
        });
        if (mapping?.ledgerAccount) return mapping.ledgerAccount;
    }

    const legacy = LEGACY_ROLE_ACCOUNTS[role];
    return ensureAccount(companyId, legacy.code, legacy.name, legacy.type, prismaTx);
};

/** Company ke kisi role par explicit ledger account set karta hai (validated). */
export const setPostingAccount = async (companyId: string, role: string, ledgerAccountId: string) => {
    assertKnownRole(role);
    if (!ledgerAccountId || typeof ledgerAccountId !== 'string') {
        throw new Error('ledgerAccountId is required');
    }

    const account = await prisma.ledgerAccount.findFirst({
        where: { id: ledgerAccountId, companyId },
    });
    if (!account) throw new Error('Ledger account not found for this company');

    return prisma.postingAccountMapping.upsert({
        where: { companyId_role: { companyId, role } },
        update: { ledgerAccountId },
        create: { companyId, role, ledgerAccountId },
    });
};

/**
 * Company ke accounts se default role mappings banata hai.
 * 1. StatutoryConfig ke explicit account selectors (agar set hain).
 * 2. Country COA template ke entry roles (semantic; e.g. US 1010 AR -> debtor,
 *    2200 Sales Tax Payable -> tax_output_default).
 * 3. Bachhe hue roles legacy code heuristic se (2430 > 2100 salary payable ke liye).
 * Existing mappings kabhi overwrite nahi hoti. Company create/onboard aur COA apply ke baad.
 */
export const seedDefaultPostingMappings = async (companyId: string, prismaTx?: any) => {
    const db = prismaTx || prisma;
    if (!db.postingAccountMapping?.createMany) return { created: 0 };

    const accounts = await db.ledgerAccount.findMany({
        where: { companyId },
        select: { id: true, code: true },
    });
    if (accounts.length === 0) return { created: 0 };

    const accountByCode = new Map<string, { id: string; code: string }>(
        accounts.map((a: any) => [a.code, a])
    );
    const accountById = new Map<string, { id: string; code: string }>(
        accounts.map((a: any) => [a.id, a])
    );

    const existing = await db.postingAccountMapping.findMany({
        where: { companyId },
        select: { role: true },
    });
    const taken = new Set<string>(existing.map((m: any) => m.role));
    const rows: Array<{ companyId: string; role: string; ledgerAccountId: string }> = [];

    // 1. StatutoryConfig ke explicit account selectors (agar set hain) sabse pehle -
    //    ye editable per-company config hai, isliye heuristic/template se upar.
    if (db.statutoryConfig?.findUnique) {
        const statutoryConfig = await db.statutoryConfig.findUnique({ where: { companyId } });
        const configuredRoles: Array<[string, string | null | undefined]> = [
            [POSTING_ROLES.SALARY_PAYABLE, statutoryConfig?.salaryPayableAccountId],
            [POSTING_ROLES.PF_PAYABLE, statutoryConfig?.pfPayableAccountId],
            [POSTING_ROLES.PT_PAYABLE, statutoryConfig?.ptPayableAccountId],
            [POSTING_ROLES.TDS_PAYABLE, statutoryConfig?.tdsPayableAccountId],
        ];
        for (const [role, accountId] of configuredRoles) {
            if (taken.has(role) || !accountId || !accountById.has(accountId)) continue;
            rows.push({ companyId, role, ledgerAccountId: accountId });
            taken.add(role);
        }
    }

    // 2. Template roles - code heuristic se sematically sahi (US 1010 AR, UK VAT 2100...).
    const company = db.company?.findUnique
        ? await db.company.findUnique({ where: { id: companyId }, select: { countryId: true } })
        : null;
    if (company?.countryId && db.coaTemplate?.findFirst) {
        const template = await db.coaTemplate.findFirst({
            where: { countryId: company.countryId, isActive: true },
            include: { entries: { where: { isActive: true }, select: { code: true, role: true } } },
        });
        for (const entry of template?.entries ?? []) {
            if (!entry.role || taken.has(entry.role)) continue;
            const account = accountByCode.get(entry.code);
            if (!account) continue;
            rows.push({ companyId, role: entry.role, ledgerAccountId: account.id });
            taken.add(entry.role);
        }
    }

    // 3. Bachhe hue roles legacy code heuristic se (role-specific code preference ke saath).
    for (const [role, def] of Object.entries(LEGACY_ROLE_ACCOUNTS)) {
        if (taken.has(role)) continue;
        const codes = ROLE_CODE_PREFERENCE[role] ?? [def.code];
        const account = codes.map((code) => accountByCode.get(code)).find(Boolean);
        if (!account) continue;
        rows.push({ companyId, role, ledgerAccountId: account.id });
        taken.add(role);
    }

    if (rows.length > 0) {
        await db.postingAccountMapping.createMany({ data: rows, skipDuplicates: true });
    }
    return { created: rows.length };
};

const postingAccountService = {
    POSTING_ROLES,
    LEGACY_ROLE_ACCOUNTS,
    getPostingAccount,
    setPostingAccount,
    seedDefaultPostingMappings,
};

export default postingAccountService;
