import prisma from '../prisma/client';
import { PayrollService } from './payroll.service';
import { StatutoryRuleService } from './statutory-rule.service';

export type ComplianceExportFile = {
    fileName: string;
    contentType: string;
    content: Buffer | string;
};

export type ComplianceExporter = {
    /** ISO 3166-1 alpha-2 codes jinke liye ye exporter valid hai. Omitted = sab countries. */
    countryCodes?: string[];
    generate: (month: number, year: number, companyId: string) => Promise<ComplianceExportFile>;
};

/** EPS (pension) share employer PF ka statutory hissa hai - 8.33% of EPS wage. */
const EPS_RATE = 8.33;

const DEFAULT_COUNTRY = 'IN';

// MC-HYBRID-B: preflight ke liye country-wise required identifiers.
// Company values `Company.taxRegistrations` JSON se, employee values
// `Employee.statutoryIdentifiers` JSON se aate hain. IN me gstin optional hai
// isliye company-required list khaali hai.
export const COMPLIANCE_REQUIRED_FIELDS: Record<string, { company: string[]; employee: string[] }> = {
    IN: { company: [], employee: ['uan', 'esiNumber'] },
    US: { company: ['ein'], employee: ['ssn'] },
    GB: { company: ['payeRef', 'aoRef'], employee: ['nino'] },
    AE: { company: ['molId', 'wpsAgentCode'], employee: ['iban', 'labourId'] },
    SG: { company: ['uen'], employee: ['nric'] },
};

export type CompliancePreflightReport = {
    country: string;
    exporterType: string;
    companyMissing: string[];
    employees: Array<{ id: string; name: string; missing: string[] }>;
};

const isFilled = (value: unknown): boolean =>
    value !== null && value !== undefined && String(value).trim() !== '';

/** Prisma JsonValue -> plain object record (array/scalar/null reject). */
const isJsonRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

const notImplemented = (label: string, country: string) => async (): Promise<ComplianceExportFile> => {
    throw new Error(`${label} compliance export for ${country} is not implemented yet (Phase later)`);
};

/**
 * MC-4 compliance exporter registry.
 * IN: EPFO ECR + ESIC return (real files). US/GB/AE/SG: country-aware hooks jo
 * clearly "Phase later" throw karte hain - jhootha filing data kabhi nahi.
 */
export const EXPORTERS: Record<string, ComplianceExporter> = {
    epfo: {
        countryCodes: ['IN'],
        generate: async (month, year, companyId) => ({
            fileName: `EPF_ECR_${month}_${year}.txt`,
            contentType: 'text/plain',
            content: await ComplianceService.generateEPFO_ECR(month, year, companyId),
        }),
    },
    esic: {
        countryCodes: ['IN'],
        generate: async (month, year, companyId) => ({
            fileName: `ESI_Return_${month}_${year}.csv`,
            contentType: 'text/csv',
            content: await ComplianceService.generateESIC_Return(month, year, companyId),
        }),
    },
    us_tax_withholding: {
        countryCodes: ['US'],
        generate: notImplemented('US tax withholding (Form 941)', 'US'),
    },
    gb_rti: {
        countryCodes: ['GB'],
        generate: notImplemented('GB RTI (FPS)', 'GB'),
    },
    ae_wps: {
        countryCodes: ['AE'],
        generate: notImplemented('AE WPS payroll file', 'AE'),
    },
    sg_ir8a: {
        countryCodes: ['SG'],
        generate: notImplemented('SG IR8A', 'SG'),
    },
};

const findStoredAmount = (breakdown: Record<string, any> | null | undefined, matcher: (name: string) => boolean): number => {
    if (!breakdown) return 0;
    return Object.entries(breakdown).reduce((sum, [name, value]) => {
        const amount = Number(value);
        return matcher(name) && Number.isFinite(amount) ? sum + amount : sum;
    }, 0);
};

export class ComplianceService {
    /**
     * Company ka ISO country code; legacy companies bina country ke IN maani jaati hain
     * (payroll controller ka default bhi IN hai).
     */
    static async getCompanyCountryCode(companyId: string): Promise<string> {
        const countryId = await StatutoryRuleService.getCountryForCompany(companyId);
        if (countryId) {
            const country = await prisma.country.findUnique({ where: { id: countryId }, select: { code: true } });
            if (country?.code) return country.code.toUpperCase();
        }
        return DEFAULT_COUNTRY;
    }

    /** Country ke liye available export types (registry se), e.g. IN -> ['epfo','esic']. */
    static supportedTypes(countryCode?: string): string[] {
        const code = countryCode?.toUpperCase();
        return Object.entries(EXPORTERS)
            .filter(([, exporter]) => !code || !exporter.countryCodes || exporter.countryCodes.includes(code))
            .map(([type]) => type);
    }

    /**
     * Registry-based compliance export. Unknown type ya company country mismatch par
     * wahi error throw hota hai jo controller 501 JSON me badalta hai.
     */
    static async exportCompliance(type: string, month: number, year: number, companyId: string): Promise<ComplianceExportFile> {
        const exporter = EXPORTERS[type];
        const countryCode = await this.getCompanyCountryCode(companyId);

        if (!exporter || (exporter.countryCodes && !exporter.countryCodes.includes(countryCode))) {
            throw new Error(`Compliance export '${type}' is not supported for your country`);
        }

        return exporter.generate(month, year, companyId);
    }

    /**
     * MC-HYBRID-B: compliance preflight report - required identifiers (country
     * config se) per employee + company list karta hai. Exporter stub ho (US/GB/AE/SG)
     * to bhi ye chalta hai; fake file kabhi nahi. Unsupported type/country par wahi
     * clear error jo export deta hai (controller ise 400 banata hai, 501 nahi).
     */
    static async preflight(type: string, companyId: string): Promise<CompliancePreflightReport> {
        const exporter = EXPORTERS[type];
        const countryCode = await this.getCompanyCountryCode(companyId);

        if (!exporter || (exporter.countryCodes && !exporter.countryCodes.includes(countryCode))) {
            throw new Error(`Compliance export '${type}' is not supported for your country`);
        }

        const required = COMPLIANCE_REQUIRED_FIELDS[countryCode] || { company: [], employee: [] };

        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { taxRegistrations: true },
        });
        const registrations: Record<string, unknown> = isJsonRecord(company?.taxRegistrations)
            ? company.taxRegistrations
            : {};
        const companyMissing = required.company.filter((key) => !isFilled(registrations[key]));

        const employees = await prisma.employee.findMany({
            where: { companyId, status: 'active' },
            select: { id: true, firstName: true, lastName: true, statutoryIdentifiers: true },
            orderBy: { createdAt: 'asc' },
        });

        return {
            country: countryCode,
            exporterType: type,
            companyMissing,
            employees: employees.map((emp) => {
                const identifiers: Record<string, unknown> = isJsonRecord(emp.statutoryIdentifiers)
                    ? emp.statutoryIdentifiers
                    : {};
                return {
                    id: emp.id,
                    name: `${emp.firstName || ''} ${emp.lastName || ''}`.trim(),
                    missing: required.employee.filter((key) => !isFilled(identifiers[key])),
                };
            }),
        };
    }

    /**
     * Payroll process wali canonical attendance logic se month ke per-employee
     * present/LOP days (paid leave, holiday aur off-day paid maane jaate hain).
     * Bulk fetch isliye ki export me per-employee N+1 queries na hon.
     */
    private static async computeMonthlyAttendance(companyId: string, month: number, year: number, employeeIds: string[]) {
        const result = new Map<string, { presentDays: number; lopDays: number }>();
        if (employeeIds.length === 0) return result;

        const rangeStart = new Date(Date.UTC(year, month - 1, 1));
        const rangeEnd = new Date(Date.UTC(year, month, 0));
        const totalDays = rangeEnd.getUTCDate();
        const loopStart = new Date(year, month - 1, 1);

        const [company, holidays, leaveRequests, attendances] = await Promise.all([
            prisma.company.findUnique({ where: { id: companyId }, select: { offDays: true } as any }) as any,
            prisma.holiday.findMany({
                where: {
                    date: { gte: rangeStart, lte: rangeEnd },
                    OR: [{ companyId }, { companyId: null }],
                },
                select: { date: true },
            }),
            prisma.leaveRequest.findMany({
                where: {
                    employeeId: { in: employeeIds },
                    status: 'approved',
                    startDate: { lte: rangeEnd },
                    endDate: { gte: rangeStart },
                },
                select: { employeeId: true, startDate: true, endDate: true },
            }),
            prisma.attendance.findMany({
                where: { employeeId: { in: employeeIds }, date: { gte: rangeStart, lte: rangeEnd } },
            }),
        ]);

        const offDays = company?.offDays
            ? (company.offDays as string).split(',').map((s: string) => s.trim())
            : ['Saturday', 'Sunday'];
        const holidayDates = (holidays as any[]).map(h => PayrollService.formatLocalDate(new Date(h.date)));

        const attendanceByEmployee = new Map<string, any[]>();
        for (const att of attendances as any[]) {
            const list = attendanceByEmployee.get(att.employeeId) || [];
            list.push(att);
            attendanceByEmployee.set(att.employeeId, list);
        }

        const leaveDatesByEmployee = new Map<string, Set<string>>();
        for (const lr of leaveRequests as any[]) {
            const dates = leaveDatesByEmployee.get(lr.employeeId) || new Set<string>();
            const lrEnd = new Date(lr.endDate);
            for (const d = new Date(lr.startDate); d <= lrEnd; d.setDate(d.getDate() + 1)) {
                dates.add(PayrollService.formatLocalDate(d));
            }
            leaveDatesByEmployee.set(lr.employeeId, dates);
        }

        for (const employeeId of employeeIds) {
            const stats = PayrollService.computeAttendanceStats(
                attendanceByEmployee.get(employeeId) || [],
                totalDays,
                loopStart,
                offDays,
                holidayDates,
                leaveDatesByEmployee.get(employeeId) || new Set<string>(),
            );
            result.set(employeeId, { presentDays: stats.presentDays, lopDays: stats.lopDays });
        }

        return result;
    }

    /**
     * EPFO ECR (Electronic Challan-cum-Return), '#~#' separated:
     * UAN#MemberName#Gross#EPF_Wages#EPS_Wages#EDLI_Wages#EPF_Contri_Remitted#EPS_Contri_Remitted#EPF_EPS_Diff_Remitted#NCP_Days#Refunds
     *
     * Audit fixes: draft payrolls excluded, NCP = LOP days, contributions stored payroll
     * breakdown se (config se recompute nahi), duplicate employee+month ek hi line.
     */
    static async generateEPFO_ECR(month: number, year: number, companyId: string): Promise<string> {
        const config = await PayrollService.getStatutoryConfig(companyId);
        const pfWageCeiling = Number(config.pfBasicLimit) || 15000;

        const payrolls = await prisma.payroll.findMany({
            where: { month, year, status: { not: 'draft' }, employee: { companyId } },
            include: {
                employee: { select: { id: true, firstName: true, lastName: true, skills: true } },
            },
            orderBy: { employeeId: 'asc' },
        });

        const attendance = await this.computeMonthlyAttendance(companyId, month, year, payrolls.map(p => p.employeeId));

        const seen = new Set<string>();
        const lines: string[] = [];

        for (const p of payrolls) {
            const key = `${p.employeeId}-${p.month}-${p.year}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const uan = (p.employee.skills as any)?.uan || 'NA';
            const pfWage = Math.min(Number(p.basicSalary), pfWageCeiling);
            const epsWage = pfWage;
            const edliWage = pfWage;

            const storedEmployeePf = findStoredAmount(p.deductionsBreakdown as Record<string, any>, PayrollService.isPF);
            const storedEmployerPf = findStoredAmount(p.employerBreakdown as Record<string, any>, PayrollService.isPF);

            // Sirf statutory EPS split compute hota hai; amount stored employer PF se hi aata hai.
            const epsContri = Math.min(Math.floor(epsWage * EPS_RATE / 100), storedEmployerPf);
            const epfEpsDiff = Math.max(0, storedEmployerPf - epsContri);
            const ncpDays = attendance.get(p.employeeId)?.lopDays ?? 0;

            lines.push([
                uan,
                `${p.employee.firstName} ${p.employee.lastName}`,
                Number(p.grossSalary),
                pfWage,
                epsWage,
                edliWage,
                storedEmployeePf,
                epsContri,
                epfEpsDiff,
                ncpDays,
                0,
            ].join('#~#'));
        }

        return lines.join('\n');
    }

    /**
     * ESIC Monthly Return, comma separated:
     * IP_Number#IP_Name#No_of_Days_for_which_wages_paid/payable#Total_Monthly_Wages#Reason_Code_for_Zero_Working_Days
     *
     * Audit fixes: daysWorked payroll attendance stats se (paid leave/holiday/off-day included),
     * gross > ESI ceiling wale employees excluded, draft payrolls excluded.
     */
    static async generateESIC_Return(month: number, year: number, companyId: string): Promise<string> {
        const config = await PayrollService.getStatutoryConfig(companyId);
        const esiGrossCeiling = Number(config.esiGrossLimit) || 21000;

        const payrolls = await prisma.payroll.findMany({
            where: { month, year, status: { not: 'draft' }, employee: { companyId } },
            include: {
                employee: { select: { id: true, firstName: true, lastName: true, skills: true } },
            },
            orderBy: { employeeId: 'asc' },
        });

        const attendance = await this.computeMonthlyAttendance(companyId, month, year, payrolls.map(p => p.employeeId));

        const seen = new Set<string>();
        const lines: string[] = [];

        for (const p of payrolls) {
            const key = `${p.employeeId}-${p.month}-${p.year}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const wages = Number(p.grossSalary);
            if (wages > esiGrossCeiling) continue;

            const esiNumber = (p.employee.skills as any)?.esiNumber || 'NA';
            const daysWorked = attendance.get(p.employeeId)?.presentDays ?? 0;
            const reason = 0;

            lines.push(`${esiNumber},${p.employee.firstName} ${p.employee.lastName},${daysWorked},${wages},${reason}`);
        }

        return lines.join('\n');
    }
}
