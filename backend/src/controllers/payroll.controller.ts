import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PDFService } from '../services/pdf.service';
import { createJournalEntry } from '../services/accounting.service';
import { getPostingAccount, POSTING_ROLES } from '../services/posting-account.service';
import { PermissionService } from '../services/permission.service';
import { PayrollService } from '../services/payroll.service';
import { ComplianceService } from '../services/compliance.service';
import { PayrollAccountingService } from '../services/payroll-accounting.service';
import { sendPayslipEmail } from '../services/email.service';
import { notifyUserEvent } from '../services/notification-preference.service';
import { StatutoryRuleService } from '../services/statutory-rule.service';
import { upsertSalaryStructure } from '../services/salary-structure.service';
import { PayrollSettlementService } from '../services/payroll-settlement.service';
import { getAgeAt } from '../utils/fiscal-year';

// --- Salary Component Master ---

export const getMyPayrolls = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // Find the employee record for this user
        const employee = await prisma.employee.findUnique({ where: { userId } });
        if (!employee) return res.json([]);

        const payrolls = await prisma.payroll.findMany({
            where: { employeeId: employee.id },
            include: {
                employee: {
                    select: {
                        firstName: true,
                        lastName: true,
                        employeeId: true,
                        department: { select: { name: true } }
                    }
                }
            },
            orderBy: { year: 'desc', month: 'desc' }
        });

        res.json(payrolls);
    } catch (error) {
        console.error('Get my payrolls error:', error);
        res.status(500).json({ error: 'Failed to fetch payrolls' });
    }
};

// --- Statutory Configuration ---

export const getStatutoryConfig = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Payroll', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }
        const companyId = req.user!.companyId;
        const config = await PayrollService.getStatutoryConfig(companyId);
        res.json(config);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch statutory config' });
    }
};

export const updateStatutoryConfig = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Payroll', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }
        const companyId = req.user!.companyId;
        const config = await PayrollService.saveStatutoryConfig(companyId, req.body);
        res.json(config);
    } catch (error) {
        console.error('UpdateStatConfig Controller Error:', error);
        res.status(500).json({ error: 'Failed to update statutory config' });
    }
};

// --- Employee Salary Structure ---

export const getEmployeeSalaryStructure = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { employeeId } = req.params;

        // Check Scope: Can I view THIS employee's structure?
        // 1. Get My Emp ID
        const currentUserEmployee = await prisma.employee.findUnique({ where: { userId } });
        const currentEmpId = currentUserEmployee?.id;

        const scope = PermissionService.getPermissionScope(req.user, 'SalaryStructure', 'read');
        let hasAccess = false;

        if (scope.all) {
            hasAccess = true;
        } else if (scope.owned && currentEmpId === employeeId) {
            hasAccess = true;
        } else if (scope.added) {
            // Check if target employee was added by me?
            const targetEmp = await prisma.employee.findUnique({ where: { id: employeeId } });
            if (targetEmp && targetEmp.createdById === userId) {
                hasAccess = true;
            }
        }

        if (!hasAccess) {
            return res.status(403).json({ error: 'Access denied: You cannot view this salary structure.' });
        }

        const structure = await prisma.employeeSalaryStructure.findUnique({
            where: { employeeId },
            include: {
                components: {
                    include: { component: true }
                }
            }
        });
        res.json(structure);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch structure' });
    }
};

export const upsertEmployeeSalaryStructure = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // Updating Structure requires Update permission on SalaryStructure
        if (!PermissionService.hasBasicPermission(req.user, 'SalaryStructure', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for SalaryStructure' });
        }

        const { employeeId } = req.params;
        const { ctc, netSalary, components, templateId, effectiveDate } = req.body; 

        // Shared structure upsert (D7-T06): header upsert + components replace + Employee.salary sync.
        const result = await upsertSalaryStructure({
            employeeId,
            ctc,
            netSalary,
            templateId,
            effectiveDate,
            components,
        });

        res.json(result);
    } catch (error) {
        console.error('Update structure error:', error);
        res.status(500).json({ error: 'Failed to update salary structure' });
    }
};

export const processPayroll = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // Processing Payroll is a CREATE action (creating Payroll records)
        if (!PermissionService.hasBasicPermission(req.user, 'Payroll', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Payroll' });
        }

        const { month, year, departmentId } = req.body;
        // month is 1-indexed (1 = January)

        if (!month || !year) {
            return res.status(400).json({ error: 'Month and Year are required' });
        }

        const where: any = {
            status: 'active',
            companyId: req.user!.companyId
        };

        if (departmentId) {
            where.departmentId = departmentId;
        }

        const company = await prisma.company.findUnique({
            where: { id: req.user!.companyId },
            select: { offDays: true } as any
        }) as any;
        const offDaysArr = company?.offDays ? (company.offDays as string).split(',').map((s: string) => s.trim()) : ['Saturday', 'Sunday'];

        // Use UTC-based month boundaries to avoid timezone shifts
        const monthStartUTC = new Date(Date.UTC(year, month - 1, 1));
        const monthEndUTC = new Date(Date.UTC(year, month, 0));

        const holidays = await prisma.holiday.findMany({
            where: {
                date: {
                    gte: monthStartUTC,
                    lte: monthEndUTC
                },
                OR: [
                    { companyId: req.user!.companyId },
                    { companyId: null }
                ]
            },
            select: { date: true }
        });
        const formatDate = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
        const holidayDates = holidays.map(h => formatDate(new Date(h.date)));

        const employees = await prisma.employee.findMany({
            where,
            include: {
                attendances: {
                    where: {
                        date: {
                            gte: monthStartUTC,
                            lte: monthEndUTC
                        }
                    }
                },
                leaveRequests: {
                    where: {
                        status: 'approved',
                        startDate: { lte: monthEndUTC },
                        endDate: { gte: monthStartUTC }
                    },
                    select: {
                        startDate: true,
                        endDate: true,
                        durationType: true
                    }
                },
                salaryStructureDetails: {
                    include: {
                        components: {
                            include: { component: true }
                        }
                    }
                }
            }
        });

        // F15: N+1 hoist — country/rules/statutory config/declarations loop ke bahar ek baar.
        // Company country unset ho to IN default resolve karo, warna rules [] ho jaate aur PF/ESI/PT silently 0.
        const companyId = req.user!.companyId;
        let countryId = await StatutoryRuleService.getCountryForCompany(companyId);
        if (!countryId) {
            countryId = (await prisma.country.findFirst({ where: { code: 'IN' } }))?.id ?? null;
        }
        // MC-1: ptState sirf IN ke liye pass hota hai; baaki countries me undefined.
        const country = countryId
            ? await prisma.country.findUnique({ where: { id: countryId }, select: { code: true } })
            : null;
        const countryCode = (country?.code || 'IN').toUpperCase();
        const activeRules = countryId ? await StatutoryRuleService.getActiveRules(countryId, companyId) : [];
        const activeRuleCodes = new Set(activeRules.map(r => r.code.toUpperCase()));
        const statutoryConfig = await PayrollService.getStatutoryConfig(companyId);

        // Approved declarations ek hi query me (FY Apr–Mar), phir per-employee map.
        const fyYear = Number(month) <= 3 ? Number(year) - 1 : Number(year);
        const fyString = `${fyYear}-${String((fyYear + 1) % 100).padStart(2, '0')}`;
        const approvedDeclarations = await prisma.taxDeclaration.findMany({
            where: {
                employeeId: { in: employees.map(e => e.id) },
                status: 'approved',
                financialYear: fyString,
            },
            orderBy: { createdAt: 'desc' },
        });
        const declarationByEmployee = new Map<string, any>();
        for (const d of approvedDeclarations) {
            if (!declarationByEmployee.has(d.employeeId)) declarationByEmployee.set(d.employeeId, d);
        }

        // D7-T09 hoist (F15 pattern): loan installments due is period tak, aur open
        // arrears/bonuses - employee-wise Maps. Period filter: (year, month) <= payroll.
        const payrollMonth = Number(month);
        const payrollYear = Number(year);
        const employeeIds = employees.map(e => e.id);
        const loanPeriodFilters = [
            { dueYear: { lt: payrollYear } },
            { dueYear: payrollYear, dueMonth: { lte: payrollMonth } },
        ];
        const adjustmentPeriodFilters = [
            { year: { lt: payrollYear } },
            { year: payrollYear, month: { lte: payrollMonth } },
        ];
        const [dueInstallments, openArrears, openBonuses] = await Promise.all([
            prisma.loanInstallment.findMany({
                where: {
                    status: { in: ['pending', 'included'] },
                    loan: { companyId, status: 'active', employeeId: { in: employeeIds } },
                    OR: loanPeriodFilters,
                },
                select: {
                    id: true,
                    totalDue: true,
                    status: true,
                    payrollId: true,
                    loan: { select: { employeeId: true } },
                },
                orderBy: [{ dueYear: 'asc' }, { dueMonth: 'asc' }, { installmentNo: 'asc' }],
            }),
            prisma.arrears.findMany({
                where: {
                    companyId,
                    employeeId: { in: employeeIds },
                    status: { in: ['pending', 'included'] },
                    OR: adjustmentPeriodFilters,
                },
                orderBy: { createdAt: 'asc' },
            }),
            prisma.employeeBonus.findMany({
                where: {
                    companyId,
                    employeeId: { in: employeeIds },
                    status: { in: ['pending', 'included'] },
                    OR: adjustmentPeriodFilters,
                },
                orderBy: { createdAt: 'asc' },
            }),
        ]);
        const groupByEmployee = <T>(rows: T[], key: (row: T) => string): Map<string, T[]> => {
            const map = new Map<string, T[]>();
            for (const row of rows) {
                const k = key(row);
                const list = map.get(k);
                if (list) list.push(row);
                else map.set(k, [row]);
            }
            return map;
        };
        const installmentsByEmployee = groupByEmployee(dueInstallments, i => i.loan.employeeId);
        const arrearsByEmployee = groupByEmployee(openArrears, a => a.employeeId);
        const bonusesByEmployee = groupByEmployee(openBonuses, b => b.employeeId);

        const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
        const adjustments = { loanInstallments: 0, arrearsIncluded: 0, arrearsPartial: 0, bonusesIncluded: 0 };
        const warnings: Array<{ employeeId: string; code: string; message: string }> = [];

        const payrolls = await prisma.$transaction(async (tx) => {
            const results = [];

            for (const emp of employees) {
            // Skip if no structure defined
            if (!emp.salaryStructureDetails) continue;

            const totalDays = monthEndUTC.getDate();
            const startDate = new Date(monthStartUTC);

            // Calculate LOP (Reuse pre-fetched attendances)
            // Build set of approved leave dates to exclude from LOP
            const approvedLeaveDates = new Set<string>();
            for (const lr of emp.leaveRequests) {
                const lrStart = new Date(lr.startDate);
                const lrEnd = new Date(lr.endDate);
                for (let d = new Date(lrStart); d <= lrEnd; d.setDate(d.getDate() + 1)) {
                    approvedLeaveDates.add(formatDate(d));
                }
            }

            const attendanceMetrics = PayrollService.computeAttendanceStats(emp.attendances, totalDays, startDate, offDaysArr, holidayDates, approvedLeaveDates);
            const absentDays = attendanceMetrics.lopDays;

            const structure = emp.salaryStructureDetails;
            let grossEarned = 0;
            let totalDeductions = 0;

            const earningsBreakdown: any = {};
            const deductionsBreakdown: any = {};

            // Calculate each component
            for (const item of structure.components) {
                const component = item.component;
                let amount = Number(item.monthlyAmount);

                // Apply LOP if it's an earning
                if (component.type === 'earning') {
                    if (absentDays > 0) {
                        amount = amount - (amount / totalDays * absentDays);
                    }
                    grossEarned += amount;
                    earningsBreakdown[component.name] = amount;
                } else if (component.type === 'deduction') {
                    // Code-first: statutoryCode authoritative, name matching sirf legacy fallback.
                    const isStatutory = PayrollService.isStatutoryDeductionComponent(component, activeRuleCodes);
                    
                    if (isStatutory) {
                        // Will calculate dynamically below
                    } else {
                        totalDeductions += amount;
                        deductionsBreakdown[component.name] = amount;
                    }
                }
            }

            // --- D7-T09: claim-before-compute (D7-D6) ---
            // (a) Provisional row sirf id ke liye; period me row na ho to zero-total draft.
            const provisional = await tx.payroll.upsert({
                where: {
                    employeeId_month_year: {
                        employeeId: emp.id,
                        month: payrollMonth,
                        year: payrollYear
                    }
                },
                update: {},
                create: {
                    employeeId: emp.id,
                    month: payrollMonth,
                    year: payrollYear,
                    basicSalary: 0,
                    grossSalary: 0,
                    netSalary: 0,
                    status: 'draft',
                },
                select: { id: true },
            });
            const payrollId = provisional.id;

            // (b) Conditional claims: sirf `pending` rows jeette hain; is payroll se pehle
            // linked rows re-include hote hain (adjustedAmount reset). Concurrent runs me
            // ek hi payroll claim kar sakta hai.
            let loanEmiPaise = 0;
            let loanInstallmentCount = 0;
            for (const installment of installmentsByEmployee.get(emp.id) ?? []) {
                if (installment.status === 'pending') {
                    const claimed = await tx.loanInstallment.updateMany({
                        where: { id: installment.id, status: 'pending' },
                        data: { status: 'included', payrollId },
                    });
                    if (claimed.count === 0) continue;
                } else if (!(installment.status === 'included' && installment.payrollId === payrollId)) {
                    continue;
                }
                loanEmiPaise += Math.round(Number(installment.totalDue) * 100);
                loanInstallmentCount += 1;
            }

            const arrearsRows: any[] = [];
            for (const row of arrearsByEmployee.get(emp.id) ?? []) {
                if (row.payrollId === payrollId) {
                    if (Number(row.adjustedAmount) !== 0) {
                        await tx.arrears.update({ where: { id: row.id }, data: { adjustedAmount: 0 } });
                    }
                    arrearsRows.push({ ...row, adjustedAmount: 0 });
                } else if (row.status === 'pending') {
                    const claimed = await tx.arrears.updateMany({
                        where: { id: row.id, status: 'pending' },
                        data: { status: 'included', payrollId },
                    });
                    if (claimed.count > 0) arrearsRows.push(row);
                }
            }

            const bonusRows: any[] = [];
            for (const row of bonusesByEmployee.get(emp.id) ?? []) {
                if (row.payrollId === payrollId) {
                    bonusRows.push(row);
                } else if (row.status === 'pending') {
                    const claimed = await tx.employeeBonus.updateMany({
                        where: { id: row.id, status: 'pending' },
                        data: { status: 'included', payrollId },
                    });
                    if (claimed.count > 0) bonusRows.push(row);
                }
            }

            // --- Statutory Calculations ---
            const basicAmount = (Object.entries(earningsBreakdown).find(([name]) => PayrollService.isBasic(name))?.[1] as number) || 0;
            const ptState = countryCode === 'IN' ? (emp.ptState || 'Maharashtra') : undefined;
            // MC-HYBRID-A: age payroll month ke end par (eligibility age bands ke liye).
            const employeeAge = emp.dateOfBirth ? getAgeAt(new Date(emp.dateOfBirth), monthEndUTC) : undefined;
            const statutory = await PayrollService.calculateStatutoryDeductions(req.user!.companyId, basicAmount, grossEarned, ptState, Number(month), Number(year), {
                config: statutoryConfig,
                activeRules,
                countryId,
                components: structure.components.map(c => c.component),
                employeeContext: {
                    age: employeeAge,
                    nationality: emp.nationality ?? null,
                    residencyStatus: emp.residencyStatus ?? null,
                },
            });

            // Integrate dynamic statutory rules from rule engine (PF, ESI, PT, Social Security, Medicare, FICA, CPF, etc.)
            if (statutory.breakdown) {
                // Code-first map: statutoryCode -> component name (pehla declaration jeetta hai).
                const componentNameByCode = new Map<string, string>();
                for (const item of structure.components) {
                    const code = PayrollService.normalizeStatutoryCode(item.component.statutoryCode);
                    if (code && !componentNameByCode.has(code)) {
                        componentNameByCode.set(code, item.component.name);
                    }
                }
                const appliedRuleCodes = new Set<string>();
                for (const [code, amount] of Object.entries(statutory.breakdown)) {
                    if (amount <= 0) continue;
                    const normalizedCode = code.toLowerCase().trim();
                    // MC-HYBRID-A: non-IN me income-tax rules TDS engine handle karta hai -
                    // statutory breakdown se exclude, warna tax double deduct hota hai.
                    if (countryCode !== 'IN' && StatutoryRuleService.INCOME_TAX_RULE_CODES.includes(normalizedCode)) continue;
                    if (appliedRuleCodes.has(normalizedCode)) continue; // rule ek hi baar
                    appliedRuleCodes.add(normalizedCode);

                    const explicitName = componentNameByCode.get(normalizedCode);
                    const legacyName = structure.components.find(c => {
                        if (PayrollService.normalizeStatutoryCode(c.component.statutoryCode)) return false;
                        switch (normalizedCode) {
                            case 'pf': case 'epf': return PayrollService.isPF(c.component.name);
                            case 'esi': case 'esic': return PayrollService.isESI(c.component.name);
                            case 'pt': return PayrollService.isPT(c.component.name);
                            case 'tds': return PayrollService.isTDS(c.component.name);
                            default:
                                return c.component.name.toUpperCase() === code.toUpperCase()
                                    || c.component.name.toUpperCase().includes(code.toUpperCase());
                        }
                    })?.component.name;
                    const compName = explicitName || legacyName || code.toUpperCase();

                    deductionsBreakdown[compName] = (deductionsBreakdown[compName] || 0) + amount;
                    totalDeductions += amount;
                }
            }

            // --- D7-T09: arrears + bonus earnings (D7-D5 step 3) ---
            let positiveArrearsPaise = 0;
            let taxableBonusPaise = 0;
            let bonusTotalPaise = 0;
            let arrearsIncludedCount = 0;
            const negativeArrears: Array<{ id: string; remainingPaise: number; adjustedPaise: number }> = [];

            for (const row of arrearsRows) {
                const amountPaise = Math.round(Number(row.amount) * 100);
                const adjustedPaise = Math.round(Number(row.adjustedAmount) * 100);
                const remaining = amountPaise - adjustedPaise;
                if (remaining > 0) {
                    positiveArrearsPaise += remaining;
                    await tx.arrears.update({ where: { id: row.id }, data: { adjustedAmount: amountPaise / 100 } });
                    arrearsIncludedCount += 1;
                } else if (remaining < 0) {
                    negativeArrears.push({ id: row.id, remainingPaise: -remaining, adjustedPaise });
                }
            }
            for (const row of bonusRows) {
                const amountPaise = Math.round(Number(row.amount) * 100);
                bonusTotalPaise += amountPaise;
                if (row.taxable) taxableBonusPaise += amountPaise;
            }

            if (positiveArrearsPaise > 0) {
                const value = positiveArrearsPaise / 100;
                earningsBreakdown['Arrears'] = round2((earningsBreakdown['Arrears'] || 0) + value);
                grossEarned += value;
            }
            if (bonusTotalPaise > 0) {
                const value = bonusTotalPaise / 100;
                earningsBreakdown['Bonus'] = round2((earningsBreakdown['Bonus'] || 0) + value);
                grossEarned += value;
            }

            // --- D7-T09: loan EMI deduction (step 4) - full amount, never capped ---
            if (loanEmiPaise > 0) {
                const value = loanEmiPaise / 100;
                deductionsBreakdown['Loan EMI'] = round2((deductionsBreakdown['Loan EMI'] || 0) + value);
                totalDeductions += value;
            }

            // --- D7-T09: negative arrears recovery (step 5) - FIFO, capped so net >= 0 ---
            let availablePaise = Math.max(0, Math.round(grossEarned * 100) - Math.round(totalDeductions * 100));
            let recoveredPaise = 0;
            let arrearsPartialCount = 0;
            for (const item of negativeArrears) {
                const applied = Math.min(item.remainingPaise, availablePaise);
                availablePaise -= applied;
                recoveredPaise += applied;
                // adjustedAmount sign amount ke saath chalta hai (negative arrear me -):
                // FnF `amount − adjustedAmount` se remaining nikalta hai.
                const newAdjustedPaise = item.adjustedPaise - applied;
                const fullyApplied = applied === item.remainingPaise;
                if (fullyApplied) {
                    arrearsIncludedCount += 1;
                } else {
                    // Partial: row pending rehti hai (payrollId linked, taaki reprocess
                    // adjustedAmount reset kar sake) aur adjustedAmount accumulate hota hai.
                    arrearsPartialCount += 1;
                }
                await tx.arrears.update({
                    where: { id: item.id },
                    data: fullyApplied
                        ? { adjustedAmount: newAdjustedPaise / 100 }
                        : { status: 'pending', adjustedAmount: newAdjustedPaise / 100 },
                });
            }
            if (recoveredPaise > 0) {
                const value = recoveredPaise / 100;
                deductionsBreakdown['Arrears Recovery'] = round2((deductionsBreakdown['Arrears Recovery'] || 0) + value);
                totalDeductions += value;
            }

            // --- TDS (step 6): extraTaxableIncome = positive arrears + taxable bonus + applied negative arrears ---
            const extraTaxableIncome = (positiveArrearsPaise + taxableBonusPaise - recoveredPaise) / 100;
            const calculatedTds = await PayrollService.calculateTDS(emp.id, req.user!.companyId, grossEarned, payrollMonth, payrollYear, { config: statutoryConfig, declaration: declarationByEmployee.get(emp.id) ?? null, countryId, countryCode, extraTaxableIncome });
            // TDS cap: net kabhi negative TDS ki wajah se na ho.
            const tdsCapPaise = Math.max(0, Math.round(grossEarned * 100) - Math.round(totalDeductions * 100));
            let tdsPaise = Math.round(calculatedTds * 100);
            if (tdsPaise > tdsCapPaise) {
                if (tdsPaise > 0) {
                    warnings.push({ employeeId: emp.id, code: 'TDS_CAPPED', message: 'TDS capped so net pay does not go negative' });
                }
                tdsPaise = tdsCapPaise;
            }
            if (tdsPaise > 0) {
                const tdsComponent = structure.components.find(c =>
                    PayrollService.normalizeStatutoryCode(c.component.statutoryCode) === 'tds'
                ) ?? structure.components.find(c => PayrollService.isTDS(c.component.name));
                const tdsLabel = tdsComponent?.component.name || 'TDS';
                deductionsBreakdown[tdsLabel] = tdsPaise / 100;
                totalDeductions += tdsPaise / 100;
            }

            const netSalary = grossEarned - totalDeductions;

            // Warnings kabhi run abort nahi karte (D7-D5).
            if (netSalary < 0) {
                warnings.push({ employeeId: emp.id, code: 'NEGATIVE_NET', message: 'Deductions exceed earnings; net pay is negative' });
            }
            if (arrearsPartialCount > 0) {
                warnings.push({ employeeId: emp.id, code: 'ARREARS_PARTIAL', message: 'Negative arrears partially recovered; remainder stays pending' });
            }
            adjustments.loanInstallments += loanInstallmentCount;
            adjustments.arrearsIncluded += arrearsIncludedCount;
            adjustments.arrearsPartial += arrearsPartialCount;
            adjustments.bonusesIncluded += bonusRows.length;

            const processedBasic = (Object.entries(earningsBreakdown).find(([name]) => PayrollService.isBasic(name))?.[1] as number) || 0;
            const totalAllowances = grossEarned - processedBasic;

            // F11: employer contributions persist (GL posting in services ke liye).
            const employerBreakdown = statutory.employerContributions || {};
            const employerTotal = Object.values(employerBreakdown).reduce((sum: number, v: any) => sum + (Number(v) || 0), 0);

            // D7-D6 (d): final update of the provisional row - atomic per unique(employeeId, month, year).
            const payroll = await tx.payroll.update({
                where: { id: payrollId },
                data: {
                    basicSalary: processedBasic,
                    allowances: totalAllowances,
                    deductions: totalDeductions,
                    earningsBreakdown,
                    deductionsBreakdown,
                    employerBreakdown,
                    employerTotal,
                    grossSalary: grossEarned,
                    netSalary,
                    status: 'processed',
                    processedAt: new Date()
                },
                include: {
                    employee: {
                        select: { firstName: true, lastName: true, employeeId: true }
                    }
                }
            });
                results.push({ ...payroll, absentDays });
            }

            return results;
        });

        // Payslip ready → employee user ko preference-aware in-app + email (fire-and-forget).
        const userIdByEmployeeId = new Map(employees.map(emp => [emp.id, emp.userId]));
        void Promise.all(
            payrolls.map((payroll: any) => {
                const employeeUserId = userIdByEmployeeId.get(payroll.employeeId);
                if (!employeeUserId) return Promise.resolve();
                return notifyUserEvent(employeeUserId, 'payslip_ready', {
                    title: 'Payslip ready',
                    message: `Your payslip for ${payroll.month}/${payroll.year} is ready.`,
                    link: '/payroll/my-payslips',
                    emailSubject: `Payslip ready for ${payroll.month}/${payroll.year}`,
                });
            })
        ).catch(error => console.error('Payslip ready notifications failed:', error));

        const reference = `PAYROLL-${year}-${month.toString().padStart(2, '0')}`;
        const existingEntry = await prisma.journalEntry.findFirst({
            where: {
                companyId: req.user!.companyId,
                reference,
                status: 'posted'
            }
        });
        const isPosted = !!existingEntry || (payrolls.length > 0 && payrolls.every((p: any) => p.status === 'paid'));

        res.json({ 
            message: `Processed payroll for ${payrolls.length} employees`, 
            payrolls, 
            isPosted,
            journalId: existingEntry?.id,
            adjustments,
            warnings
        });

    } catch (error: any) {
        console.error('Process payroll error:', error);
        res.status(500).json({ error: 'Failed to process payroll' });
    }
};

export const postPayrollToAccounting = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Accounting', 'update')) {
            return res.status(403).json({ error: 'Access denied: Accounting update permission required' });
        }

        const { month, year } = req.body;
        const companyId = req.user!.companyId;

        const result = await PayrollAccountingService.postPayrollToAccounting(
            companyId,
            Number(month),
            Number(year),
            req.userId
        );

        res.json({ message: 'Payroll posted to accounting successfully', entry: result });
    } catch (error: any) {
        console.error('Post to accounting error:', error);
        res.status(500).json({ error: error.message || 'Failed to post payroll to accounting' });
    }
};

export const disbursePayroll = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Accounting', 'update')) {
            return res.status(403).json({ error: 'Access denied: Accounting update permission required' });
        }

        const { month, year, paymentDate, bankAccountId } = req.body;
        const companyId = req.user!.companyId;

        const date = paymentDate ? new Date(paymentDate) : new Date();
        const reference = `PAYMENT-SALARY-${year}-${month.toString().padStart(2, '0')}`;

        // Check if payment entry already exists
        const existing = await prisma.journalEntry.findFirst({
            where: { companyId, reference, status: 'posted' }
        });

        if (existing) {
            return res.status(400).json({ error: `Bank disbursement for ${month}/${year} has already been recorded (Ref: ${existing.reference}).` });
        }

        // Get total net salary for this month
        const payrolls = await prisma.payroll.findMany({
            where: { month: Number(month), year: Number(year), employee: { companyId } }
        });

        if (payrolls.length === 0) {
            return res.status(404).json({ error: 'No payroll records found for this period' });
        }

        const totalNetSalary = payrolls.reduce((sum, p) => sum + Number(p.netSalary), 0);

        // Fetch Accounts (MC-2 role mapping)
        const salaryPayableAcct = await getPostingAccount(companyId, POSTING_ROLES.SALARY_PAYABLE);

        const bankAcc = bankAccountId
            ? await prisma.ledgerAccount.findUnique({ where: { id: bankAccountId } })
            : await getPostingAccount(companyId, POSTING_ROLES.BANK);

        // Create Disbursement Journal Entry
        const entry = await createJournalEntry(
            companyId,
            date,
            `Salary Bank Payout for ${month}/${year}`,
            reference,
            [
                { accountId: salaryPayableAcct.id, debit: totalNetSalary, credit: 0 },
                { accountId: bankAcc!.id, debit: 0, credit: totalNetSalary }
            ],
            true,
            req.userId
        );

        // Mark payroll records as paid
        await prisma.payroll.updateMany({
            where: { month: Number(month), year: Number(year), employee: { companyId } },
            data: { status: 'paid' }
        });

        res.json({ message: 'Payroll disbursement recorded successfully', entry });
    } catch (error: any) {
        console.error('Disburse payroll error:', error);
        res.status(500).json({ error: error.message || 'Failed to disburse payroll' });
    }
};

export const getPayrollList = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { month, year, page, limit } = req.query;
        if (!month || !year) return res.status(400).json({ error: 'Month and Year required' });

        // --- SCOPED ACCESS ---
        const currentUserEmployee = await prisma.employee.findUnique({ where: { userId } });
        const currentEmpId = currentUserEmployee?.id;

        const scope = PermissionService.getPermissionScope(req.user, 'Payroll', 'read');

        if (!scope.all && !scope.owned && !scope.added) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const where: any = {
            month: Number(month),
            year: Number(year),
            employee: { companyId: req.user!.companyId }
        };

        if (!scope.all) {
            const orConditions: any[] = [];
            if (scope.owned && currentEmpId) {
                orConditions.push({ employeeId: currentEmpId });
            }
            if (scope.added) {
                orConditions.push({ employee: { createdById: userId } });
            }

            if (orConditions.length > 0) {
                where.OR = orConditions;
            } else {
                return res.json([]);
            }
        }

        const pageNum = page ? Math.max(1, Number(page)) : 1;
        const limitNum = limit ? Math.max(1, Math.min(100, Number(limit))) : 0;

        const [payrolls, total] = await Promise.all([
            prisma.payroll.findMany({
                where,
                include: {
                    employee: {
                        select: {
                            firstName: true,
                            lastName: true,
                            employeeId: true,
                            department: { select: { name: true } }
                        }
                    }
                },
                orderBy: { createdAt: 'desc' },
                ...(limitNum > 0 ? { skip: (pageNum - 1) * limitNum, take: limitNum } : {})
            }),
            limitNum > 0 ? prisma.payroll.count({ where }) : Promise.resolve(0)
        ]);

        if (limitNum > 0) {
            res.json({
                data: payrolls,
                pagination: {
                    page: pageNum,
                    limit: limitNum,
                    total,
                    totalPages: Math.ceil(total / limitNum)
                }
            });
        } else {
            res.json(payrolls);
        }
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch payroll list' });
    }
};

export const approvePayroll = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // Approval is an Update action logic?
        if (!PermissionService.hasBasicPermission(req.user, 'Payroll', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Payroll' });
        }

        const { id } = req.params;
        const companyId = req.user!.companyId;

        // 1. Fetch Payroll (company-scoped: dusri company ka payroll 404)
        const payroll = await prisma.payroll.findFirst({
            where: { id, employee: { companyId } },
            include: { employee: true }
        });

        if (!payroll) return res.status(404).json({ error: 'Payroll not found' });
        if (payroll.status !== 'processed') return res.status(400).json({ error: 'Payroll must be in processed status to approve' });

        // 2. Accounts: MC-2 role mapping (hardcoded codes nahi)
        const salaryExpenseAcct = await getPostingAccount(companyId, POSTING_ROLES.SALARY_EXPENSE);
        const salaryPayableAcct = await getPostingAccount(companyId, POSTING_ROLES.SALARY_PAYABLE);
        const pfPayableAcct = await getPostingAccount(companyId, POSTING_ROLES.PF_PAYABLE);
        const esiPayableAcct = await getPostingAccount(companyId, POSTING_ROLES.ESI_PAYABLE);
        const ptPayableAcct = await getPostingAccount(companyId, POSTING_ROLES.PT_PAYABLE);
        const tdsPayableAcct = await getPostingAccount(companyId, POSTING_ROLES.TDS_PAYABLE);
        const employerExpenseAcct = await getPostingAccount(companyId, POSTING_ROLES.EMPLOYER_STATUTORY_EXPENSE);

        // 3. Journal lines: bulk builder jaisa. Cents arithmetic se Dr == Cr hamesha guaranteed.
        const salaryComponentRows = await prisma.salaryComponent.findMany({
            where: { companyId, isActive: true },
            select: { name: true, ledgerAccountId: true } as any
        });
        const salaryComponents = salaryComponentRows as unknown as Array<{ name: string; ledgerAccountId: string | null }>;

        const accountAmounts: Record<string, { debit: number; credit: number }> = {};
        const addAmount = (accountId: string, amount: number, isDebit: boolean) => {
            const cents = Math.round((Number(amount) || 0) * 100);
            if (cents <= 0) return;
            if (!accountAmounts[accountId]) accountAmounts[accountId] = { debit: 0, credit: 0 };
            if (isDebit) accountAmounts[accountId].debit += cents;
            else accountAmounts[accountId].credit += cents;
        };

        // Earnings -> Debit (mapped ledger account, warna Salary Expense)
        const earningsBreakdown = (payroll.earningsBreakdown as Record<string, number>) || {};
        let earningsTotal = 0;
        for (const [name, amount] of Object.entries(earningsBreakdown)) {
            if (!(Number(amount) > 0)) continue;
            earningsTotal += Number(amount);
            const comp = salaryComponents.find(c => c.name === name || c.name.toUpperCase() === name.toUpperCase());
            addAmount(comp?.ledgerAccountId || salaryExpenseAcct.id, Number(amount), true);
        }
        // Total earnings = gross (breakdown missing/incomplete ho to Salary Expense se balance)
        const grossSalary = Number(payroll.grossSalary) || 0;
        if (earningsTotal < grossSalary) addAmount(salaryExpenseAcct.id, grossSalary - earningsTotal, true);

        // Employee deductions -> Credit payables; other deduction bhi Credit Salaries Payable (pehle debit hota tha)
        const deductionsBreakdown = (payroll.deductionsBreakdown as Record<string, number>) || {};
        for (const [name, amount] of Object.entries(deductionsBreakdown)) {
            if (!(Number(amount) > 0)) continue;
            const n = name.toUpperCase();
            if (PayrollService.isPF(name) || n.includes('PENSION') || n.includes('401K') || n.includes('SUPERANNUATION')) {
                addAmount(pfPayableAcct.id, Number(amount), false);
            } else if (PayrollService.isESI(name) || n.includes('MEDICARE') || n.includes('HEALTH')) {
                addAmount(esiPayableAcct.id, Number(amount), false);
            } else if (PayrollService.isPT(name) || n.includes('PROFESSIONAL TAX') || n.includes('LOCAL TAX') || n.includes('STATE TAX')) {
                addAmount(ptPayableAcct.id, Number(amount), false);
            } else if (PayrollService.isTDS(name) || n.includes('WITHHOLDING') || n.includes('PAYE')) {
                addAmount(tdsPayableAcct.id, Number(amount), false);
            } else {
                addAmount(salaryPayableAcct.id, Number(amount), false);
            }
        }

        // F11: Employer contributions -> Dr Employer Statutory Expense, Cr PF/ESI payables
        const employerBreakdown = (payroll.employerBreakdown as Record<string, number>) || {};
        for (const [name, amount] of Object.entries(employerBreakdown)) {
            if (!(Number(amount) > 0)) continue;
            addAmount(employerExpenseAcct.id, Number(amount), true);
            const n = name.toUpperCase();
            if (PayrollService.isPF(name) || n.includes('PENSION') || n.includes('401K') || n.includes('SUPERANNUATION')) {
                addAmount(pfPayableAcct.id, Number(amount), false);
            } else if (PayrollService.isESI(name) || n.includes('MEDICARE') || n.includes('HEALTH')) {
                addAmount(esiPayableAcct.id, Number(amount), false);
            } else {
                addAmount(salaryPayableAcct.id, Number(amount), false);
            }
        }

        // Net pay -> Credit Salaries Payable
        addAmount(salaryPayableAcct.id, Number(payroll.netSalary) || 0, false);

        // Guarantee Dr == Cr: residual ko Salary Expense side plug karo, kabhi throw nahi.
        const totals = Object.values(accountAmounts).reduce(
            (acc, a) => ({ debit: acc.debit + a.debit, credit: acc.credit + a.credit }),
            { debit: 0, credit: 0 }
        );
        const diffCents = totals.credit - totals.debit;
        if (diffCents > 0) addAmount(salaryExpenseAcct.id, diffCents / 100, true);
        else if (diffCents < 0) addAmount(salaryExpenseAcct.id, -diffCents / 100, false);

        const journalLines = Object.entries(accountAmounts).map(([accountId, amounts]) => ({
            accountId,
            debit: amounts.debit / 100,
            credit: amounts.credit / 100
        })).filter(l => l.debit > 0 || l.credit > 0);

        await createJournalEntry(
            companyId,
            new Date(),
            `Payroll for ${payroll.employee.firstName} ${payroll.employee.lastName} - ${payroll.month}/${payroll.year}`,
            `PAYROLL-${payroll.month}-${payroll.year}-${payroll.employee.employeeId}`,
            journalLines,
            true,
            req.userId
        );

        // 4. Update Payroll Status
        const updated = await prisma.payroll.update({
            where: { id },
            data: {
                status: 'paid', // or 'approved', assume paid/liability booked
                processedAt: new Date()
            }
        });

        // D7-D7: settlement best-effort - failure payroll ko fail nahi karta; retry
        // endpoint POST /api/payroll/loans/settle se dobara chal sakta hai.
        try {
            await PayrollSettlementService.settlePayroll(id, req.userId);
        } catch (settleError) {
            console.error('Payroll settlement failed:', settleError);
        }

        res.json({ message: 'Payroll approved and accounting entry posted', payroll: updated });
    } catch (error) {
        console.error('Approve payroll error:', error);
        res.status(500).json({ error: 'Failed to approve payroll' });
    }
};




export const downloadPayslip = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { id } = req.params;

        // --- CHECK ACCESS ---
        const payroll = await prisma.payroll.findUnique({
            where: { id },
            include: {
                employee: {
                    include: {
                        department: true,
                        position: true
                    }
                }
            }
        });

        if (!payroll) return res.status(404).json({ error: 'Payroll record not found' });

        // Verify Scope
        const currentUserEmployee = await prisma.employee.findUnique({ where: { userId } });
        const currentEmpId = currentUserEmployee?.id;

        const scope = PermissionService.getPermissionScope(req.user, 'Payroll', 'read');
        let hasAccess = false;

        if (scope.all) hasAccess = true;
        else if (scope.owned && payroll.employeeId === currentEmpId) hasAccess = true;
        else if (scope.added && payroll.employee.createdById === userId) hasAccess = true;

        if (!hasAccess) {
            return res.status(403).json({ error: 'Access denied: You cannot allow this payslip.' });
        }

        const company = await prisma.company.findUnique({
            where: { id: payroll.employee.companyId }
        });

        if (!company) return res.status(404).json({ error: 'Company not found' });

        const buffer = await PDFService.generatePayslip(payroll, company);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename=Payslip_${payroll.month}_${payroll.year}_${payroll.employee.firstName}.pdf`);
        res.send(buffer);

    } catch (error) {
        console.error('Download payslip error:', error);
        res.status(500).json({ error: 'Failed to generate payslip' });
    }
};

export const emailPayslip = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { id } = req.params;

        // Fetch Payroll with Employee Details
        const payroll = await prisma.payroll.findUnique({
            where: { id },
            include: {
                employee: {
                    include: {
                        department: true,
                        position: true
                    }
                }
            }
        });

        if (!payroll) return res.status(404).json({ error: 'Payroll record not found' });
        if (!payroll.employee.email) return res.status(400).json({ error: 'Employee email not found' });

        // --- CHECK ACCESS ---
        const currentUserEmployee = await prisma.employee.findUnique({ where: { userId: req.user.id } });
        const currentEmpId = currentUserEmployee?.id;

        const scope = PermissionService.getPermissionScope(req.user, 'Payroll', 'read');
        let hasAccess = false;

        if (scope.all) hasAccess = true;
        else if (scope.owned && payroll.employeeId === currentEmpId) hasAccess = true;
        else if (scope.added && payroll.employee.createdById === userId) hasAccess = true;

        if (!hasAccess) {
            return res.status(403).json({ error: 'Access denied: You cannot email this payslip.' });
        }

        const company = await prisma.company.findUnique({
            where: { id: payroll.employee.companyId }
        });

        if (!company) return res.status(404).json({ error: 'Company not found' });

        // Generate PDF
        const buffer = await PDFService.generatePayslip(payroll, company);

        // Send Email
        const monthName = new Date(payroll.year, payroll.month - 1).toLocaleString('default', { month: 'long' });

        await sendPayslipEmail(
            payroll.employee.email,
            {
                employeeName: `${payroll.employee.firstName} ${payroll.employee.lastName}`,
                monthName,
                year: payroll.year,
                netSalary: Number(payroll.netSalary),
                currency: company.currency || 'INR'
            },
            buffer
        );

        res.json({ message: `Payslip emailed to ${payroll.employee.email}` });

    } catch (error) {
        console.error('Email payslip error:', error);
        res.status(500).json({ error: 'Failed to email payslip' });
    }
};

export const bulkEmailPayslips = async (req: AuthRequest, res: Response) => {
    try {
        const { month, year, employeeIds } = req.body;
        const companyId = req.user!.companyId;

        if (!month || !year) {
            return res.status(400).json({ error: 'Month and year are required' });
        }

        const where: any = { month: Number(month), year: Number(year), employee: { companyId } };
        if (Array.isArray(employeeIds) && employeeIds.length > 0) {
            where.employeeId = { in: employeeIds };
        }

        const payrolls = await prisma.payroll.findMany({
            where,
            include: { employee: true }
        });

        if (payrolls.length === 0) {
            return res.status(404).json({ error: 'No payrolls found for the given period' });
        }

        let sent = 0;
        let failed = 0;

        const company = await prisma.company.findUnique({ where: { id: companyId } });
        if (!company) return res.status(404).json({ error: 'Company not found' });

        for (const payroll of payrolls) {
            try {
                const pdfBuffer = await PDFService.generatePayslip(payroll, company);
                const monthName = new Date(payroll.year, payroll.month - 1).toLocaleString('default', { month: 'long' });

                await sendPayslipEmail(
                    payroll.employee.email,
                    {
                        employeeName: `${payroll.employee.firstName} ${payroll.employee.lastName}`,
                        monthName,
                        year: payroll.year,
                        netSalary: Number(payroll.netSalary),
                        currency: company?.currency || 'INR',
                        companyId
                    },
                    pdfBuffer
                );
                sent++;
            } catch (err) {
                console.error(`Failed to email payslip for ${payroll.employee.firstName}:`, err);
                failed++;
            }
        }

        res.json({ message: `Sent ${sent} payslips${failed > 0 ? `, ${failed} failed` : ''}`, sent, failed });
    } catch (error) {
        console.error('Bulk email payroll error:', error);
        res.status(500).json({ error: 'Failed to send bulk payslips' });
    }
};

// --- Salary Template Master ---

export const getSalaryTemplates = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const templates = await prisma.salaryTemplate.findMany({
            where: { companyId },
            include: {
                components: {
                    include: { component: true }
                }
            }
        });
        res.json(templates);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch templates' });
    }
};

export const createSalaryTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { name, description, components } = req.body;

        const template = await prisma.salaryTemplate.create({
            data: {
                companyId,
                name,
                description,
                components: {
                    create: components.map((c: any) => ({
                        componentId: c.componentId,
                        calculationType: c.calculationType,
                        value: c.value,
                        formula: c.formula
                    }))
                }
            }
        });
        res.json(template);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create template' });
    }
};

export const getSalaryTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { id } = req.params;

        const template = await prisma.salaryTemplate.findFirst({
            where: { id, companyId },
            include: {
                components: {
                    include: { component: true }
                }
            }
        });

        if (!template) {
            return res.status(404).json({ error: 'Template not found' });
        }

        res.json(template);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch template' });
    }
};

export const updateSalaryTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { id } = req.params;
        const { name, description, components } = req.body;

        const template = await prisma.salaryTemplate.findFirst({ where: { id, companyId } });
        if (!template) return res.status(404).json({ error: 'Template not found' });

        // Update with transaction to replace components
        const updated = await prisma.$transaction(async (tx) => {
            // 1. Update details
            await tx.salaryTemplate.update({
                where: { id },
                data: { name, description }
            });

            // 2. Delete existing components
            await tx.salaryTemplateComponent.deleteMany({
                where: { templateId: id }
            });

            // 3. Create new components
            return await tx.salaryTemplate.update({
                where: { id },
                data: {
                    components: {
                        create: components.map((c: any) => ({
                            componentId: c.componentId,
                            calculationType: c.calculationType,
                            value: c.value,
                            formula: c.formula
                        }))
                    }
                },
                include: {
                    components: {
                        include: { component: true }
                    }
                }
            });
        });

        res.json(updated);
    } catch (error) {
        console.error('Update template error:', error);
        res.status(500).json({ error: 'Failed to update template' });
    }
};

export const deleteSalaryTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { id } = req.params;

        // Verify ownership
        const template = await prisma.salaryTemplate.findFirst({
            where: { id, companyId }
        });

        if (!template) {
            return res.status(404).json({ error: 'Template not found' });
        }

        // Delete (Cascade verify? Prisma usually handles cascade if defined, 
        // but SalaryTemplateComponent typically cascades on delete of SalaryTemplate)
        await prisma.salaryTemplate.delete({
            where: { id }
        });

        res.json({ message: 'Template deleted successfully' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete template' });
    }
};


export const bulkAssignTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { templateId, employeeIds } = req.body;

        if (!templateId || !employeeIds || !Array.isArray(employeeIds)) {
            return res.status(400).json({ error: 'Invalid request data' });
            return; // Explicit return to satisfy TS
        }

        const result = await PayrollService.bulkAssignTemplate(companyId, templateId, employeeIds);
        res.json(result);
    } catch (error) {
        console.error('Bulk assign error:', error);
        res.status(500).json({ error: 'Bulk assignment failed' });
    }
};

export const previewTemplateStructure = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { templateId, ctc } = req.body;
        const breakdown = await PayrollService.calculateStructureFromTemplate(companyId, templateId, Number(ctc));
        res.json(breakdown);
    } catch (error) {
        res.status(500).json({ error: 'Calculation failed' });
    }
};

export const exportCompliance = async (req: AuthRequest, res: Response) => {
    const { month, year, type } = req.query;
    const companyId = req.user!.companyId;
    const queryCountry = typeof req.query.country === 'string' && req.query.country.trim()
        ? req.query.country.trim().toUpperCase()
        : undefined;
    let countryCode = queryCountry;

    try {
        const monthNum = Number(month);
        const yearNum = Number(year);

        if (typeof type !== 'string' || !type
            || !Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12
            || !Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
            return res.status(400).json({ error: 'Invalid compliance export parameters' });
        }

        const companyCountry = await ComplianceService.getCompanyCountryCode(companyId);
        countryCode = queryCountry || companyCountry;

        // Export company ki apni payroll data se banta hai; dusre country ka file
        // bina jhooth bolay nahi bana sakte, isliye override mismatch par 501.
        if (queryCountry && queryCountry !== companyCountry) {
            return res.status(501).json({
                error: `Compliance export '${type}' is not supported for your country`,
                supported: ComplianceService.supportedTypes(queryCountry),
            });
        }

        const file = await ComplianceService.exportCompliance(type, monthNum, yearNum, companyId);
        res.setHeader('Content-Type', file.contentType);
        res.setHeader('Content-Disposition', `attachment; filename=${file.fileName}`);
        return res.send(file.content);
    } catch (error: any) {
        const message = typeof error?.message === 'string' ? error.message : 'Export failed';
        if (message.includes('not supported for your country') || message.includes('Phase later')) {
            return res.status(501).json({
                error: message,
                supported: ComplianceService.supportedTypes(countryCode),
            });
        }
        console.error('Compliance export error:', error);
        res.status(500).json({ error: 'Export failed' });
    }
};

/**
 * MC-HYBRID-B: preflight - exporter ke required fields ki missing report.
 * Kabhi 501 nahi: stub exporters ke liye bhi report milti hai; unsupported
 * type/country par 400 validation error.
 */
export const compliancePreflight = async (req: AuthRequest, res: Response) => {
    const { month, year, type } = req.query;
    const companyId = req.user!.companyId;
    const monthNum = Number(month);
    const yearNum = Number(year);

    if (typeof type !== 'string' || !type
        || !Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12
        || !Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100) {
        return res.status(400).json({ error: 'Invalid compliance preflight parameters' });
    }

    try {
        const report = await ComplianceService.preflight(type, companyId);
        return res.json(report);
    } catch (error: any) {
        const message = typeof error?.message === 'string' ? error.message : 'Preflight failed';
        if (message.includes('not supported for your country')) {
            let countryCode: string | undefined;
            try {
                countryCode = await ComplianceService.getCompanyCountryCode(companyId);
            } catch {
                countryCode = undefined;
            }
            return res.status(400).json({
                error: message,
                supported: ComplianceService.supportedTypes(countryCode),
            });
        }
        console.error('Compliance preflight error:', error);
        return res.status(500).json({ error: 'Preflight failed' });
    }
};
