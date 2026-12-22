import prisma from '../prisma/client';
import { FormulaEvaluator } from '../utils/formula-evaluator';
import { FiscalYearInfo, getCountryFiscalDefaults, getFiscalYear } from '../utils/fiscal-year';
import { StatutoryRuleService } from './statutory-rule.service';

/** Statutory identification ke liye minimal component shape (SalaryComponent se compatible). */
export type StatutoryComponentRef = { name: string; statutoryCode?: string | null };

/**
 * India TDS ka annual breakdown (D7-T08). Form-16 Part B isi shape se banti hai,
 * taaki statement aur TDS engine ek hi math use karein.
 */
export interface IndiaTdsBreakdown {
    taxableIncome: number;
    taxBeforeRebate: number;
    /** 87A rebate + marginal relief (surcharge se pehle ki effective reduction). */
    rebate: number;
    surchargeRate: number;
    surcharge: number;
    cess: number;
    totalTax: number;
}

export class PayrollService {
    /**
     * Calculate Salary Structure dynamically from a Template
     */
    static async calculateStructureFromTemplate(companyId: string, templateId: string, ctc: number) {
        const template = await prisma.salaryTemplate.findUnique({
            where: { id: templateId },
            include: {
                components: {
                    include: { component: true }
                }
            }
        });

        if (!template) throw new Error('Template not found');

        const monthlyGross = Math.floor(ctc / 12);
        const breakdown: Record<string, number> = {};
        const context: Record<string, number> = { CTC: ctc, GROSS: monthlyGross };

        // 1. Calculate Core Components (Fixed or percentage of Gross)
        for (const tc of template.components) {
            if (tc.calculationType === 'flat') {
                breakdown[tc.componentId] = Number(tc.value);
            } else if (tc.calculationType === 'percentage') {
                breakdown[tc.componentId] = Math.floor(monthlyGross * (Number(tc.value) / 100));
            }
            // Populate context for names
            context[tc.component.name.toUpperCase().replace(/\s/g, '_')] = breakdown[tc.componentId] || 0;
            if (this.isBasic(tc.component.name)) context['BASIC'] = breakdown[tc.componentId];
        }

        // 2. Calculate Formula-based Components
        for (const tc of template.components) {
            if (tc.calculationType === 'formula' && tc.formula) {
                breakdown[tc.componentId] = FormulaEvaluator.evaluate(tc.formula, context);
                // Update context
                context[tc.component.name.toUpperCase().replace(/\s/g, '_')] = breakdown[tc.componentId];
            }
        }

        return breakdown;
    }
    /**
     * Get statutory configuration for a specific company
     */
    static async getStatutoryConfig(companyId: string) {
        let config = await prisma.statutoryConfig.findUnique({
            where: { companyId }
        });

        // Return default config if not found
        if (!config) {
            config = await prisma.statutoryConfig.create({
                data: {
                    companyId,
                    pfEnabled: true,
                    pfEmployeeRate: 12,
                    pfEmployerRate: 12,
                    pfBasicLimit: 15000,
                    esiEnabled: true,
                    esiEmployeeRate: 0.75,
                    esiEmployerRate: 3.25,
                    esiGrossLimit: 21000,
                    professionalTaxEnabled: true,
                    tdsEnabled: true
                }
            });
        }

        return config;
    }

    /**
     * Save statutory configuration
     */
    static async saveStatutoryConfig(companyId: string, data: any) {
        const clean = (v: any, def: number) => {
            const n = parseFloat(v);
            return isNaN(n) ? def : n;
        };

        try {
            return await prisma.statutoryConfig.upsert({
                where: { companyId },
                update: {
                    pfEnabled: data.pfEnabled === true,
                    pfEmployeeRate: clean(data.pfEmployeeRate, 12),
                    pfEmployerRate: clean(data.pfEmployerRate, 12),
                    pfBasicLimit: clean(data.pfBasicLimit, 15000),
                    esiEnabled: data.esiEnabled === true,
                    esiEmployeeRate: clean(data.esiEmployeeRate, 0.75),
                    esiEmployerRate: clean(data.esiEmployerRate, 3.25),
                    esiGrossLimit: clean(data.esiGrossLimit, 21000),
                    professionalTaxEnabled: data.professionalTaxEnabled === true,
                    ptSlabs: (Array.isArray(data.ptSlabs) || typeof data.ptSlabs === 'object') ? data.ptSlabs : [],
                    tdsEnabled: data.tdsEnabled === true,
                    salaryPayableAccountId: data.salaryPayableAccountId || undefined,
                    pfPayableAccountId: data.pfPayableAccountId || undefined,
                    ptPayableAccountId: data.ptPayableAccountId || undefined,
                    tdsPayableAccountId: data.tdsPayableAccountId || undefined,
                },
                create: {
                    companyId: companyId,
                    pfEnabled: data.pfEnabled === true,
                    pfEmployeeRate: clean(data.pfEmployeeRate, 12),
                    pfEmployerRate: clean(data.pfEmployerRate, 12),
                    pfBasicLimit: clean(data.pfBasicLimit, 15000),
                    esiEnabled: data.esiEnabled === true,
                    esiEmployeeRate: clean(data.esiEmployeeRate, 0.75),
                    esiEmployerRate: clean(data.esiEmployerRate, 3.25),
                    esiGrossLimit: clean(data.esiGrossLimit, 21000),
                    professionalTaxEnabled: data.professionalTaxEnabled === true,
                    ptSlabs: (Array.isArray(data.ptSlabs) || typeof data.ptSlabs === 'object') ? data.ptSlabs : [],
                    tdsEnabled: data.tdsEnabled === true,
                    salaryPayableAccountId: data.salaryPayableAccountId || undefined,
                    pfPayableAccountId: data.pfPayableAccountId || undefined,
                    ptPayableAccountId: data.ptPayableAccountId || undefined,
                    tdsPayableAccountId: data.tdsPayableAccountId || undefined,
                }
            });
        } catch (error) {
            console.error('CRITICAL: saveStatutoryConfig failed', error);
            throw error;
        }
    }

    /**
     * Calculate statutory deductions based on basic and gross salary
     * Enforces Company Admin statutory toggles (pfEnabled, esiEnabled, professionalTaxEnabled).
     */
    static async calculateStatutoryDeductions(
        companyId: string,
        basic: number,
        gross: number,
        ptState?: string,
        month?: number,
        year?: number,
        preloaded?: { config?: any; activeRules?: any[]; countryId?: string | null; components?: StatutoryComponentRef[]; employeeContext?: { age?: number; nationality?: string | null; residencyStatus?: string | null } }
    ) {
        // F15: preloaded values ho to dobara DB nahi padhta (process loop hoist).
        const config = preloaded?.config !== undefined ? preloaded.config : await this.getStatutoryConfig(companyId);

        const result = await StatutoryRuleService.calculateAllDeductions(
            companyId,
            {
                basicSalary: basic,
                grossSalary: gross,
                ptState,
                // MC-HYBRID-A: eligibility context (age payroll month end par, nationality, residency).
                age: preloaded?.employeeContext?.age,
                nationality: preloaded?.employeeContext?.nationality,
                residencyStatus: preloaded?.employeeContext?.residencyStatus,
            },
            month,
            year,
            preloaded && (preloaded.activeRules !== undefined || preloaded.countryId !== undefined)
                ? { rules: preloaded.activeRules, countryId: preloaded.countryId }
                : undefined,
        );
        
        const findVal = (obj: Record<string, number>, key: string) => {
            const lowerKey = key.toLowerCase();
            const entry = Object.entries(obj).find(([k]) => k.toLowerCase() === lowerKey || k.toLowerCase().includes(lowerKey));
            return entry ? entry[1] : 0;
        };

        const breakdown: Record<string, number> = { ...result.deductions };
        const employerContribs: Record<string, number> = { ...result.employerContributions };

        // Exact statutory code match: 'cpf' (SG) must survive when only PF is toggled off.
        const isExactStatutoryCode = (key: string, codes: string[]) => codes.includes(key.toLowerCase().trim());

        // Enforce Admin Toggles
        const isPFEnabled = config?.pfEnabled === true;
        const isESIEnabled = config?.esiEnabled === true;
        const isPTEnabled = config?.professionalTaxEnabled !== false;

        if (!isPFEnabled) {
            for (const key of Object.keys(breakdown)) {
                if (isExactStatutoryCode(key, ['pf', 'epf'])) delete breakdown[key];
            }
            for (const key of Object.keys(employerContribs)) {
                if (isExactStatutoryCode(key, ['pf', 'epf'])) delete employerContribs[key];
            }
        }

        if (!isESIEnabled) {
            for (const key of Object.keys(breakdown)) {
                if (isExactStatutoryCode(key, ['esi', 'esic'])) delete breakdown[key];
            }
            for (const key of Object.keys(employerContribs)) {
                if (isExactStatutoryCode(key, ['esi', 'esic'])) delete employerContribs[key];
            }
        }

        if (!isPTEnabled) {
            for (const key of Object.keys(breakdown)) {
                if (key.toLowerCase() === 'pt' || key.toLowerCase().includes('professional')) delete breakdown[key];
            }
        }

        // Code-first: jo component statutoryCode declare karta hai, uska bucket value
        // usi exact rule code se aata hai. Bina code (legacy) par purana name matching.
        const declaredCodes = new Set(
            (preloaded?.components ?? [])
                .map(c => this.normalizeStatutoryCode(c.statutoryCode))
                .filter((code): code is string => !!code)
        );
        const findCodeVal = (source: Record<string, number>, code: string) => {
            const exact = Object.entries(source).find(([key]) => key.toLowerCase().trim() === code);
            return exact ? exact[1] : findVal(source, code);
        };
        const legacyVal = (source: Record<string, number>, keys: string[]) =>
            keys.reduce((value, key) => value || findVal(source, key), 0);

        const pfVal = isPFEnabled
            ? (declaredCodes.has('pf') ? findCodeVal(breakdown, 'pf') : legacyVal(breakdown, ['pf', 'provident']))
            : 0;
        const esiVal = isESIEnabled
            ? (declaredCodes.has('esi') ? findCodeVal(breakdown, 'esi') : legacyVal(breakdown, ['esi', 'state insurance']))
            : 0;
        const ptVal = isPTEnabled
            ? (declaredCodes.has('pt') ? findCodeVal(breakdown, 'pt') : legacyVal(breakdown, ['pt', 'professional']))
            : 0;
        const pfEmployerVal = isPFEnabled
            ? (declaredCodes.has('pf') ? findCodeVal(employerContribs, 'pf') : legacyVal(employerContribs, ['pf', 'provident']))
            : 0;
        const esiEmployerVal = isESIEnabled
            ? (declaredCodes.has('esi') ? findCodeVal(employerContribs, 'esi') : legacyVal(employerContribs, ['esi', 'state insurance']))
            : 0;

        return {
            pf: { 
                employee: pfVal, 
                employer: pfEmployerVal
            },
            esi: { 
                employee: esiVal, 
                employer: esiEmployerVal
            },
            pt: ptVal,
            breakdown,
            employerContributions: employerContribs
        };
    }

    /**
     * Professional Tax logic using dynamic slabs (State-wise)
     */
    private static calculateProfessionalTax(gross: number, slabs: any, ptState: string, targetMonth?: number): number {
        if (!slabs) return 0;

        // Determine which set of slabs to use
        let targetSlabs = [];

        // precise match
        if (Array.isArray(slabs[ptState])) {
            targetSlabs = slabs[ptState];
        }
        // fallback to 'default' key if exists
        else if (Array.isArray(slabs['default'])) {
            targetSlabs = slabs['default'];
        }
        // legacy support: if slabs is just an array (old format)
        else if (Array.isArray(slabs)) {
            targetSlabs = slabs;
        } else {
            return 0;
        }

        if (targetSlabs.length === 0) return 0;

        const currentMonth = targetMonth || (new Date().getMonth() + 1); // 1-12

        for (const slab of targetSlabs) {
            if (gross >= slab.min && gross <= slab.max) {
                // Check for Exception Month (e.g., Feb is 2)
                if (slab.exceptionMonth && slab.exceptionAmount && slab.exceptionMonth === currentMonth) {
                    return Number(slab.exceptionAmount);
                }
                return Number(slab.amount);
            }
        }

        return 0;
    }

    /**
     * Format a date to local YYYY-MM-DD string (timezone-safe)
     */
    static formatLocalDate(d: Date): string {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    /**
     * Compute stats from existing attendance records (Pure Function)
     * Now considers offDays and holidays if provided
     */
    static computeAttendanceStats(attendances: any[], totalDays: number, startDate: Date, offDays: string[] = [], holidayDates: string[] = [], approvedLeaveDates: Set<string> = new Set()) {
        let lopDays = 0;
        let presentDays = 0;

        const attMap = new Map();
        attendances.forEach(att => {
            const dateStr = this.formatLocalDate(new Date(att.date));
            attMap.set(dateStr, att);
        });

        for (let i = 0; i < totalDays; i++) {
            const date = new Date(startDate);
            date.setDate(date.getDate() + i);
            const dateStr = this.formatLocalDate(date);
            const att = attMap.get(dateStr);

            if (att) {
                if (att.status === 'absent') lopDays += 1;
                else if (att.status === 'half-day') {
                    lopDays += 0.5;
                    presentDays += 0.5;
                } else {
                    // present, late, leave, holiday, etc.
                    presentDays += 1;
                }
            } else {
                // No record
                const dayName = date.toLocaleDateString('en-US', { weekday: 'long' });
                if (offDays.includes(dayName) || holidayDates.includes(dateStr)) {
                    presentDays += 1; // Off day or Holiday is paid
                } else if (approvedLeaveDates.has(dateStr)) {
                    presentDays += 1; // Approved leave is paid (not LOP)
                } else {
                    // Missing record on working day = LOP
                    lopDays += 1;
                }
            }
        }

        return { presentDays, lopDays, attendanceRecords: attendances.length };
    }

    /**
     * Calculate Attendance Metrics for Payroll (Fetches Data)
     */
    static async calculateAttendanceMetrics(employeeId: string, companyId: string, month: number, year: number) {
        const startDate = new Date(Date.UTC(year, month - 1, 1));
        const endDate = new Date(Date.UTC(year, month, 0));
        const totalDays = endDate.getDate();

        const [attendances, company, holidays, leaveRequests] = await Promise.all([
            prisma.attendance.findMany({
                where: {
                    employeeId,
                    date: { gte: startDate, lte: endDate }
                }
            }),
            prisma.company.findUnique({
                where: { id: companyId },
                select: { offDays: true } as any
            }) as any,
            prisma.holiday.findMany({
                where: {
                    date: { gte: startDate, lte: endDate },
                    OR: [
                        { companyId },
                        { companyId: null }
                    ]
                },
                select: { date: true }
            }),
            prisma.leaveRequest.findMany({
                where: {
                    employeeId,
                    status: 'approved',
                    startDate: { lte: endDate },
                    endDate: { gte: startDate }
                },
                select: { startDate: true, endDate: true }
            })
        ]);

        const offDays = company?.offDays ? (company.offDays as string).split(',').map((s: string) => s.trim()) : ['Saturday', 'Sunday'];
        const holidayDates = (holidays as any[]).map(h => this.formatLocalDate(new Date(h.date)));

        // Build approved leave dates set
        const approvedLeaveDates = new Set<string>();
        for (const lr of leaveRequests) {
            const lrStart = new Date(lr.startDate);
            const lrEnd = new Date(lr.endDate);
            for (let d = new Date(lrStart); d <= lrEnd; d.setDate(d.getDate() + 1)) {
                approvedLeaveDates.add(this.formatLocalDate(d));
            }
        }

        const stats = this.computeAttendanceStats(attendances, totalDays, startDate, offDays, holidayDates, approvedLeaveDates);

        return {
            totalDays,
            ...stats
        };
    }
    /**
     * Calculate monthly TDS based on annual projections and investment declarations.
     * MC-1: country-aware skeleton - IN apna corrected slab calculation chalata hai,
     * non-IN countries seeded income-tax rules se marginal annual tax evaluate karte hain.
     */
    static async calculateTDS(
        employeeId: string,
        companyId: string,
        monthlyGross: number,
        month: number,
        year: number,
        preloaded?: { config?: any; declaration?: any; countryId?: string | null; countryCode?: string | null; extraTaxableIncome?: number }
    ) {
        // F15: preloaded config/declaration ho to dobara DB nahi padhta.
        const config = preloaded?.config !== undefined ? preloaded.config : await this.getStatutoryConfig(companyId);
        if (config && config.tdsEnabled === false) return 0;

        // MC-HYBRID-A: company ek hi baar padhta hai - country + fiscal year config.
        // Country assign na ho to IN default (existing behaviour).
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { countryId: true, fiscalYearStartMonth: true, fiscalYearStartDay: true },
        });
        const countryId = preloaded && preloaded.countryId !== undefined
            ? preloaded.countryId
            : (company?.countryId ?? null);

        let countryCode: string;
        if (preloaded?.countryCode) {
            countryCode = String(preloaded.countryCode).toUpperCase();
        } else if (countryId) {
            const country = await prisma.country.findUnique({
                where: { id: countryId },
                select: { code: true },
            });
            countryCode = (country?.code || 'IN').toUpperCase();
        } else {
            countryCode = 'IN';
        }

        // Tenant override > country default (migration backfill ke barabar: IN 4/1, GB 4/6, US/AE/SG 1/1).
        const countryDefaults = getCountryFiscalDefaults(countryCode);
        const fiscal = getFiscalYear({
            year,
            month,
            startMonth: company?.fiscalYearStartMonth ?? countryDefaults.month,
            startDay: company?.fiscalYearStartDay ?? countryDefaults.day,
        });

        if (countryCode === 'IN') {
            return this.calculateIndiaTDS(employeeId, companyId, monthlyGross, month, year, preloaded, fiscal);
        }
        return this.calculateRuleBasedIncomeTax(employeeId, companyId, monthlyGross, month, year, countryId, fiscal, preloaded?.extraTaxableIncome ?? 0);
    }

    /**
     * India TDS (existing, corrected slabs): FY 2025-26 slabs, regime-wise standard deduction,
     * 87A rebate, marginal relief, surcharge, 4% cess, YTD-adjusted monthly split.
     * Annual computation pure helper ({@link computeIndiaTdsBreakdown}) me extracted hai (D7-T08).
     */
    private static async calculateIndiaTDS(
        employeeId: string,
        companyId: string,
        monthlyGross: number,
        month: number,
        year: number,
        preloaded?: { declaration?: any; extraTaxableIncome?: number },
        fiscal: FiscalYearInfo = getFiscalYear({ year, month })
    ) {
        // 1. Financial year fiscal helper se (Company config; IN default Apr-Mar).
        //    Declaration sirf current FY ki approved padhi jaati hai.
        const fyString = fiscal.fyString;

        const declaration = preloaded && 'declaration' in preloaded
            ? preloaded.declaration
            : await prisma.taxDeclaration.findFirst({
                where: { employeeId, status: 'approved', financialYear: fyString },
                orderBy: { createdAt: 'desc' }
            });

        const regime = declaration?.regime || 'new';
        const annualInvestments = Number(declaration?.totalAmount || 0);

        // 2. YTD rows (fiscal window) + annual projection:
        //    actual YTD gross + remaining months x monthly gross; YTD rows na hon to 12 x monthly.
        //    D7-T09: extraTaxableIncome (arrears + taxable bonus − applied recovery) annual
        //    projection me add hota hai - TDS usi annual computation se nikalta hai.
        const ytd = await this.getYtdPayrollTotals(employeeId, fiscal);
        const annualGross = Math.max(0, (ytd.count > 0
            ? ytd.gross + fiscal.remainingMonths * monthlyGross
            : monthlyGross * 12) + (Number(preloaded?.extraTaxableIncome) || 0));

        // 3-7. Slabs, 87A rebate + marginal relief, surcharge, cess (pure, shared with Form-16).
        const breakdown = this.computeIndiaTdsBreakdown({ regime, annualGross, annualInvestments });

        // 8. YTD already deducted tax (fiscal window, cross-FY safe) + remaining months (inclusive).
        const alreadyDeducted = ytd.tax;
        const remainingMonths = fiscal.remainingMonths;
        if (remainingMonths <= 0) return 0;

        // 9. Monthly TDS = (TotalTax - AlreadyDeducted) / RemainingMonths
        const monthlyTDS = Math.max(0, Math.floor((breakdown.totalTax - alreadyDeducted) / remainingMonths));

        return monthlyTDS;
    }

    /**
     * Pure India TDS annual computation (D7-T08): FY 2025-26 slabs, regime-wise standard
     * deduction, old-regime 2L investment cap, 87A rebate, marginal relief, surcharge and
     * 4% cess. DB-free - Form-16 Part B isi ko reuse karti hai.
     *
     * Chain exact hai: totalTax = floor((taxBeforeRebate - rebate) * (1 + surchargeRate) * 1.04)
     * jahan `rebate` me 87A rebate + marginal relief dono shaamil hain.
     */
    static computeIndiaTdsBreakdown(params: {
        regime?: string | null;
        annualGross: number;
        annualInvestments?: number;
    }): IndiaTdsBreakdown {
        const regime = params.regime || 'new';
        const annualGross = params.annualGross;
        const annualInvestments = params.annualInvestments ?? 0;

        const standardDeduction = regime === 'new' ? 75000 : 50000;

        let taxableIncome = Math.max(0, annualGross - standardDeduction);

        if (regime === 'old') {
            taxableIncome = Math.max(0, taxableIncome - Math.min(annualInvestments, 200000));
        }

        // Apply FY 2025-26 Slab Logic
        let taxBeforeRebate = 0;
        if (regime === 'new') {
            // New Regime FY 2025-26 slabs
            if (taxableIncome > 2400000) taxBeforeRebate = (taxableIncome - 2400000) * 0.30 + 300000;
            else if (taxableIncome > 2000000) taxBeforeRebate = (taxableIncome - 2000000) * 0.25 + 200000;
            else if (taxableIncome > 1600000) taxBeforeRebate = (taxableIncome - 1600000) * 0.20 + 120000;
            else if (taxableIncome > 1200000) taxBeforeRebate = (taxableIncome - 1200000) * 0.15 + 60000;
            else if (taxableIncome > 800000) taxBeforeRebate = (taxableIncome - 800000) * 0.10 + 20000;
            else if (taxableIncome > 400000) taxBeforeRebate = (taxableIncome - 400000) * 0.05;
        } else {
            // Old Regime FY 2025-26 slabs (cumulative bases continuity ke liye):
            // 3L@5% = 15000; 6L@10% -> 45000; 9L@15% -> 90000; 12L@20% -> 150000; >15L 30%
            if (taxableIncome > 1500000) taxBeforeRebate = (taxableIncome - 1500000) * 0.30 + 150000;
            else if (taxableIncome > 1200000) taxBeforeRebate = (taxableIncome - 1200000) * 0.20 + 90000;
            else if (taxableIncome > 900000) taxBeforeRebate = (taxableIncome - 900000) * 0.15 + 45000;
            else if (taxableIncome > 600000) taxBeforeRebate = (taxableIncome - 600000) * 0.10 + 15000;
            else if (taxableIncome > 300000) taxBeforeRebate = (taxableIncome - 300000) * 0.05;
        }

        // Section 87A Rebate
        let taxAfterRebate = taxBeforeRebate;
        if (regime === 'new' && taxableIncome <= 700000) {
            taxAfterRebate = Math.max(0, taxAfterRebate - 25000);
        } else if (regime === 'old' && taxableIncome <= 500000) {
            taxAfterRebate = Math.max(0, taxAfterRebate - 12500);
        }

        // Marginal Relief (rebate threshold ke thoda upar): tax kabhi
        // (taxableIncome - threshold) se zyada na ho.
        const rebateThreshold = regime === 'new' ? 700000 : 500000;
        if (taxableIncome > rebateThreshold && taxAfterRebate > taxableIncome - rebateThreshold) {
            taxAfterRebate = taxableIncome - rebateThreshold;
        }

        // Effective rebate = 87A + marginal relief, taaki chain reconstruct ho sake.
        const rebate = taxBeforeRebate - taxAfterRebate;

        // Surcharge (income threshold par, tax ke upar; new regime me 25% cap)
        // 50L = 5,000,000 · 1cr = 10,000,000 · 2cr = 20,000,000 · 5cr = 50,000,000
        let surchargeRate = 0;
        if (taxableIncome > 50000000) surchargeRate = regime === 'new' ? 0.25 : 0.37;
        else if (taxableIncome > 20000000) surchargeRate = 0.25;
        else if (taxableIncome > 10000000) surchargeRate = 0.15;
        else if (taxableIncome > 5000000) surchargeRate = 0.10;
        const taxAfterSurcharge = taxAfterRebate * (1 + surchargeRate);

        // Health & Education Cess (4%)
        const totalTax = Math.floor(taxAfterSurcharge * 1.04);

        return {
            taxableIncome,
            taxBeforeRebate,
            rebate,
            surchargeRate,
            surcharge: taxAfterSurcharge - taxAfterRebate,
            cess: totalTax - taxAfterSurcharge,
            totalTax,
        };
    }

    /**
     * Non-IN income tax: seeded income-tax rules (federal_tax/paye/income_tax/state_tax)
     * ko annual gross par marginal evaluate karo (standard deduction seed ke 0% band se),
     * phir monthly /12 - YTD same logic jo IN me hai.
     */
    private static async calculateRuleBasedIncomeTax(
        employeeId: string,
        companyId: string,
        monthlyGross: number,
        month: number,
        year: number,
        countryId: string | null,
        fiscal: FiscalYearInfo = getFiscalYear({ year, month }),
        extraTaxableIncome = 0,
    ): Promise<number> {
        // Indian TDS kisi aur country par mat chalao: country ke tax rules hi base hain.
        if (!countryId) return 0;

        const rules = await StatutoryRuleService.getActiveRules(countryId, companyId);
        // Eligibility wali multiple rows aa sakti hain - per code pehli (latest) row hi lo.
        const seenCodes = new Set<string>();
        const taxRules = rules.filter((r: any) => {
            const code = String(r.code || '').toLowerCase();
            if (!StatutoryRuleService.INCOME_TAX_RULE_CODES.includes(code)) return false;
            if (seenCodes.has(code)) return false;
            seenCodes.add(code);
            return true;
        });
        if (taxRules.length === 0) return 0;

        // Annual space me evaluate: engine ka period adjustment skip (period 'monthly')
        // kyunki wage yahan already annual hai; income tax hamesha progressive (marginal).
        const ytd = await this.getYtdPayrollTotals(employeeId, fiscal);
        const annualGross = Math.max(0, (ytd.count > 0
            ? ytd.gross + fiscal.remainingMonths * monthlyGross
            : monthlyGross * 12) + (Number(extraTaxableIncome) || 0));
        let annualTax = 0;
        for (const rule of taxRules) {
            const result = StatutoryRuleService.evaluateRule({
                code: rule.code,
                category: rule.category,
                ruleType: rule.ruleType,
                employeeRate: rule.employeeRate != null ? Number(rule.employeeRate) : null,
                employerRate: rule.employerRate != null ? Number(rule.employerRate) : null,
                wageCeiling: rule.wageCeiling != null ? Number(rule.wageCeiling) : null,
                slabData: rule.slabData,
                wageBaseType: rule.wageBaseType ?? 'gross',
                period: 'monthly',
                slabMode: 'marginal',
            }, annualGross, annualGross, { month });
            annualTax += result.employee;
        }

        const alreadyDeducted = ytd.tax;
        const remainingMonths = fiscal.remainingMonths;
        if (remainingMonths <= 0) return 0;

        return Math.max(0, Math.floor((annualTax - alreadyDeducted) / remainingMonths));
    }

    /**
     * YTD payroll totals fiscal year window se (IN/non-IN dono ke liye).
     * Tax labels: TDS / INCOME TAX / PAYE / FEDERAL_TAX / TAX DEDUCTED (case-insensitive)
     * taaki non-IN country me already deducted tax miss na ho (over-deduction).
     */
    private static readonly YTD_TAX_LABEL_PATTERN = /TDS|INCOME[_ ]TAX|PAYE|FEDERAL[_ ]TAX|TAX[_ ]DEDUCTED/i;

    /**
     * Deductions breakdown se tax lines ka sum (D7-T08) - wahi label pattern jo YTD
     * already-deducted tax ke liye use hota hai (TDS / INCOME TAX / PAYE / FEDERAL TAX /
     * TAX DEDUCTED, case-insensitive). Non-tax deductions (PF, PT, ESI...) ignore hote hain.
     */
    static sumTaxFromBreakdown(breakdown: Record<string, unknown> | null | undefined): number {
        let tax = 0;
        for (const [name, amt] of Object.entries(breakdown || {})) {
            if (this.YTD_TAX_LABEL_PATTERN.test(name)) {
                tax += Number(amt) || 0;
            }
        }
        return tax;
    }

    private static async getYtdPayrollTotals(
        employeeId: string,
        fiscal: FiscalYearInfo,
    ): Promise<{ count: number; gross: number; tax: number }> {
        if (fiscal.ytdFilters.length === 0) return { count: 0, gross: 0, tax: 0 };

        const previousPayrolls = await prisma.payroll.findMany({
            where: {
                employeeId,
                status: { in: ['processed', 'paid'] },
                OR: fiscal.ytdFilters,
            },
            select: { grossSalary: true, deductionsBreakdown: true }
        });

        let gross = 0;
        let tax = 0;
        for (const pp of previousPayrolls) {
            gross += Number(pp.grossSalary) || 0;
            tax += this.sumTaxFromBreakdown(pp.deductionsBreakdown as Record<string, unknown> | null);
        }
        return { count: previousPayrolls.length, gross, tax };
    }

    /**
     * Helper to find standard component types by name (Fuzzy Match)
     */
    static isBasic(name: string): boolean {
        const n = name.toUpperCase();
        return n === 'BASIC' || n === 'BASIC SALARY' || n === 'BASE SALARY' || n === 'BASIC PAY';
    }

    static isPF(name: string): boolean {
        const n = name.toUpperCase();
        return n.includes('PF') || n.includes('PROVIDENT FUND') || n.includes('EPF');
    }

    static isESI(name: string): boolean {
        const n = name.toUpperCase();
        return n.includes('ESI') || n.includes('ESIC');
    }

    static isPT(name: string): boolean {
        const n = name.toUpperCase();
        return n === 'PT' || n === 'PROFESSIONAL TAX';
    }

    static isTDS(name: string): boolean {
        const n = name.toUpperCase();
        return n === 'TDS' || n === 'INCOME TAX' || n.includes('TAX DEDUCTED');
    }

    /** Built-in codes jo rule row ke bina bhi statutory hain (TDS code me hardcoded hai). */
    private static readonly CORE_STATUTORY_CODES = new Set(['pf', 'epf', 'esi', 'esic', 'pt', 'tds']);

    /** SalaryComponent.statutoryCode ka canonical form (lowercase, trimmed). */
    static normalizeStatutoryCode(code?: string | null): string | null {
        if (code === undefined || code === null) return null;
        const normalized = String(code).trim().toLowerCase();
        return normalized || null;
    }

    /** Code-first: statutoryCode authoritative; null ho to legacy name matching fallback. */
    static resolveStatutoryCode(component: string | StatutoryComponentRef): string | null {
        const ref = typeof component === 'string' ? { name: component, statutoryCode: null } : component;
        const explicit = this.normalizeStatutoryCode(ref.statutoryCode);
        if (explicit) return explicit;

        const name = ref.name || '';
        if (this.isPF(name)) return 'pf';
        if (this.isESI(name)) return 'esi';
        if (this.isPT(name)) return 'pt';
        if (this.isTDS(name)) return 'tds';
        return null;
    }

    /**
     * A deduction component is statutory (auto-calculated, not a fixed amount) when
     * it declares a statutoryCode, its name matches a statutory code, or its name is
     * an active rule code. TDS is included so a fixed TDS component is never
     * double-counted alongside the calculated TDS.
     */
    static isStatutoryDeductionComponent(
        component: string | StatutoryComponentRef,
        activeRuleCodes?: Set<string>
    ): boolean {
        const name = typeof component === 'string' ? component : (component.name || '');
        const explicitCode = typeof component === 'string'
            ? null
            : this.normalizeStatutoryCode(component.statutoryCode);

        if (explicitCode) {
            if (this.CORE_STATUTORY_CODES.has(explicitCode)) return true;
            return activeRuleCodes?.has(explicitCode.toUpperCase()) ?? true;
        }

        return (activeRuleCodes?.has((name || '').toUpperCase()) ?? false)
            || this.isPF(name)
            || this.isESI(name)
            || this.isPT(name)
            || this.isTDS(name);
    }

    /**
     * Bulk Assign Salary Template
     */
    static async bulkAssignTemplate(companyId: string, templateId: string, employeeIds: string[]) {
        // 1. Get Template with components
        const template = await prisma.salaryTemplate.findUnique({
            where: { id: templateId, companyId },
            include: {
                components: {
                    include: { component: true }
                }
            }
        });

        if (!template) throw new Error('Template not found');

        const results = {
            success: 0,
            failed: 0,
            errors: [] as any[]
        };

        // 2. Process each employee
        for (const empId of employeeIds) {
            try {
                // Get Employee's current Structure (for CTC)
                const empStructure = await prisma.employeeSalaryStructure.findUnique({
                    where: { employeeId: empId }
                });

                if (!empStructure || !empStructure.ctc || Number(empStructure.ctc) === 0) {
                    throw new Error(`Employee ${empId} has no CTC defined`);
                }

                const ctc = Number(empStructure.ctc);
                const monthlyComponents: { componentId: string; amount: number; type: string }[] = [];
                let totalEarnings = 0;
                let totalDeductions = 0;

                // 3. Calculate Components
                // Sort checks: Dependents need Base first.
                // For MVP: We assume formulas are simple (CTC or Basic based)
                // We'll calculate Basic first if present, then others.

                // Map to store calculated values for formula reference
                const context: Record<string, number> = {
                    CTC: ctc,
                    GROSS: ctc / 12 // Approx, or sum of monthly earnings
                };

                // Helper to evaluate formula/value
                const calculateValue = (comp: any) => {
                    if (comp.calculationType === 'flat') {
                        return Number(comp.value);
                    } else if (comp.calculationType === 'percentage') {
                        return (ctc / 12) * (Number(comp.value) / 100);
                    } else if (comp.calculationType === 'formula' && comp.formula) {
                        try {
                            return FormulaEvaluator.evaluate(comp.formula, context);
                        } catch (e) {
                            console.error('Formula Error', e);
                            return 0;
                        }
                    }
                    return 0;
                };

                // Order components: Put 'Basic' first
                const sortedComponents = [...template.components].sort((a, b) => {
                    if (a.component.name.toUpperCase().includes('BASIC')) return -1;
                    if (b.component.name.toUpperCase().includes('BASIC')) return 1;
                    return 0;
                });

                for (const tc of sortedComponents) {
                    const amount = calculateValue(tc);
                    const monthlyAmount = Math.round(amount * 100) / 100;

                    monthlyComponents.push({
                        componentId: tc.componentId,
                        amount: monthlyAmount,
                        type: tc.component.type
                    });

                    // Update context for next components
                    const key = tc.component.name.toUpperCase().replace(/\s+/g, '_');
                    context[key] = monthlyAmount;
                    if (key.includes('BASIC')) context['BASIC'] = monthlyAmount; // Alias

                    if (tc.component.type === 'earning') totalEarnings += monthlyAmount;
                    else if (tc.component.type === 'deduction') totalDeductions += monthlyAmount;
                }

                // 4. Verification: Does Total Earnings match Monthly CTC?
                // If not, add 'Special Allowance' or 'Balancing Component' if configured?
                // For now, we skip balancing and just save.

                const netSalary = totalEarnings - totalDeductions;

                // 5. Save to DB (Transaction)
                await prisma.$transaction(async (tx) => {
                    // Update Structure Header
                    await tx.employeeSalaryStructure.update({
                        where: { id: empStructure.id },
                        data: {
                            templateId: template.id,
                            netSalary: netSalary,
                            // effectiveDate: new Date() // Keep original or update?
                        }
                    });

                    // Clear old components
                    await tx.employeeSalaryComponent.deleteMany({
                        where: { structureId: empStructure.id }
                    });

                    // Insert new components
                    await tx.employeeSalaryComponent.createMany({
                        data: monthlyComponents.map(c => ({
                            structureId: empStructure.id,
                            componentId: c.componentId,
                            monthlyAmount: c.amount
                        }))
                    });
                });

                results.success++;
            } catch (error: any) {
                console.error(`Bulk Assign Error for ${empId}:`, error);
                results.failed++;
                results.errors.push({ id: empId, error: error.message });
            }
        }

        return { success: true, results };
    }
}
