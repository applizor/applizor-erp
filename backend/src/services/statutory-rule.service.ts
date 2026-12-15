import prisma from '../prisma/client';

interface RuleSlab {
  min: number;
  max: number;
  amount?: number;
  rate?: number;
  exceptionMonth?: number;
  exceptionAmount?: number;
}

interface DeductionResult {
  employee: number;
  employer: number;
  total: number;
}

export class StatutoryRuleService {
  static async getActiveRules(countryId: string, companyId?: string) {
    const rules = await prisma.statutoryRule.findMany({
      where: {
        countryId,
        isActive: true,
        effectiveFrom: { lte: new Date() },
        OR: [
          { effectiveTo: null },
          { effectiveTo: { gte: new Date() } }
        ],
        AND: [
          {
            OR: [
              { companyId: null },
              companyId ? { companyId } : { id: 'none' }
            ]
          }
        ]
      },
      orderBy: [
        { code: 'asc' },
        { effectiveFrom: 'desc' }
      ]
    });

    if (companyId) {
      const ruleMap = new Map<string, any>();
      for (const rule of rules) {
        const existing = ruleMap.get(rule.code);
        if (!existing || (rule.companyId && !existing.companyId)) {
          ruleMap.set(rule.code, rule);
        }
      }
      return Array.from(ruleMap.values());
    }

    return rules;
  }

  static async getCountryForCompany(companyId: string): Promise<string | null> {
    const company = await prisma.company.findUnique({
      where: { id: companyId },
      select: { countryId: true },
    });
    return company?.countryId || null;
  }

  static evaluateRule(rule: {
    code: string;
    category: string;
    ruleType: string;
    employeeRate?: number | string | null;
    employerRate?: number | string | null;
    wageCeiling?: number | string | null;
    slabData?: any;
    wageBaseType?: string | null;
    period?: string | null;
    slabMode?: string | null;
  }, gross: number, basic: number, context?: { month?: number; ptState?: string | null }): DeductionResult {
    const code = (rule.code || '').toLowerCase();
    const category = (rule.category || '').toLowerCase();

    // Wage base: explicit rule.wageBaseType jeetta hai. Legacy (null) par purana
    // code-name matching: PF/Retirement basic, baaki gross.
    const isPFRule = code.includes('pf') || category === 'retirement';
    const wageBase = rule.wageBaseType === 'basic'
      ? (basic || gross)
      : rule.wageBaseType === 'gross'
        ? gross
        : (isPFRule ? (basic || gross) : gross);

    const ceiling = rule.wageCeiling !== null && rule.wageCeiling !== undefined && rule.wageCeiling !== ''
      ? Number(rule.wageCeiling)
      : null;
    const isHealthCeilingRule = code.includes('esi') || category === 'health';

    // ESI/health limit check: gross ceiling se upar ho to contribution 0 (existing behaviour).
    if (ceiling !== null && isHealthCeilingRule && gross > ceiling) {
      return { employee: 0, employer: 0, total: 0 };
    }

    // Period: annual rules annual wage par slab bounds/ceiling compare karte hain,
    // phir computed amount /12 (monthly deduction).
    const isAnnual = rule.period === 'annual';
    const periodWage = isAnnual ? wageBase * 12 : wageBase;

    // Ceiling sirf set hone par cap karta hai; ESI/health ka cut upar ho chuka hai.
    const wage = ceiling !== null && !isHealthCeilingRule
      ? Math.min(periodWage, ceiling)
      : periodWage;

    let result: DeductionResult;
    if (rule.ruleType === 'percentage') {
      result = this.evaluatePercentage(wage, rule);
    } else if (rule.ruleType === 'slab') {
      result = this.evaluateSlab(wage, rule, context?.month, context?.ptState ?? undefined);
    } else if (rule.ruleType === 'fixed') {
      result = this.evaluateFixed(rule);
    } else {
      result = { employee: 0, employer: 0, total: 0 };
    }

    if (isAnnual) {
      const employee = Math.floor(result.employee / 12);
      const employer = Math.floor(result.employer / 12);
      return { employee, employer, total: employee + employer };
    }

    return result;
  }

  private static evaluatePercentage(wage: number, rule: {
    employeeRate?: number | string | null;
    employerRate?: number | string | null;
  }): DeductionResult {
    const employee = Math.floor(wage * (Number(rule.employeeRate || 0) / 100));
    const employer = Math.floor(wage * (Number(rule.employerRate || 0) / 100));
    return { employee, employer, total: employee + employer };
  }

  private static evaluateSlab(gross: number, rule: {
    slabData?: any;
    employeeRate?: number | string | null;
    slabMode?: string | null;
    code?: string;
    category?: string;
  }, targetMonth?: number, ptState?: string): DeductionResult {
    // slabData array-form (legacy) ya state-keyed object-form (seed: { Maharashtra: [...], default: [...] }) ho sakta hai.
    let rawSlabs: any[] = [];
    if (Array.isArray(rule.slabData)) {
      rawSlabs = rule.slabData;
    } else if (rule.slabData && typeof rule.slabData === 'object') {
      const picked = (ptState ? rule.slabData[ptState] : undefined)
        ?? rule.slabData['default']
        ?? [];
      rawSlabs = Array.isArray(picked) ? picked : [];
    }
    if (rawSlabs.length === 0) return { employee: 0, employer: 0, total: 0 };

    const slabs = rawSlabs.map((s: any) => {
      const min = s.min !== undefined ? Number(s.min) : (s.from !== undefined ? Number(s.from) : 0);
      const rawMax = (s.max !== undefined && s.max !== null) ? s.max
        : (s.to !== undefined && s.to !== null ? s.to : Infinity);
      // JSON null/undefined/Infinity sab top slab ke liye Infinity normalize hote hain
      const max = (rawMax === 'Infinity' || rawMax === 'inf' || rawMax === 999999999 || rawMax === 999999) ? Infinity : Number(rawMax);
      const amount = s.amount !== undefined ? Number(s.amount) : (s.tax !== undefined ? Number(s.tax) : undefined);
      const rate = s.rate !== undefined ? Number(s.rate) : undefined;
      return { ...s, min, max, amount, rate };
    });

    const month = targetMonth || (new Date().getMonth() + 1);
    const code = (rule.code || '').toLowerCase();
    const category = (rule.category || '').toLowerCase();
    // Tax rules (PT/income tax) me employee hi tax deta hai - fictitious employer share 0.
    // Baaki slab rules (social/slab-based contributions) me employer share = employee share.
    const isTaxRule = category === 'tax' || ['pt', 'federal_tax', 'paye', 'state_tax'].includes(code);

    let employee = 0;

    if (rule.slabMode === 'marginal') {
      // Progressive bands: har band ka sirf utna hissa jitna wage us band me aaya.
      for (const slab of slabs) {
        const portion = Math.max(0, Math.min(gross, slab.max) - slab.min);
        if (portion <= 0) continue;
        if (slab.rate !== undefined) {
          employee += portion * (Number(slab.rate) / 100);
        } else if (slab.amount !== undefined) {
          employee += slab.exceptionMonth && slab.exceptionMonth === month && slab.exceptionAmount
            ? Number(slab.exceptionAmount)
            : Number(slab.amount);
        }
      }
      employee = Math.floor(employee);
    } else {
      for (const slab of slabs) {
        if (gross >= slab.min && gross <= slab.max) {
          if (slab.amount !== undefined) {
            employee = slab.exceptionMonth && slab.exceptionMonth === month && slab.exceptionAmount
              ? Number(slab.exceptionAmount) : Number(slab.amount);
            break;
          }
          if (slab.rate !== undefined) {
            employee = Math.floor(gross * (Number(slab.rate) / 100));
            break;
          }
        }
      }
    }

    const employer = isTaxRule ? 0 : employee;
    return { employee, employer, total: employee + employer };
  }

  private static evaluateFixed(rule: { employeeRate?: number | string | null }): DeductionResult {
    const amount = Number(rule.employeeRate || 0);
    return { employee: amount, employer: 0, total: amount };
  }

  static async calculateAllDeductions(
    companyId: string,
    employee: { basicSalary: number; grossSalary: number; ptState?: string | null },
    month?: number,
    year?: number,
    preloaded?: { countryId?: string | null; rules?: any[] },
  ) {
    // F15: preloaded country/rules ho to dobara query nahi.
    let countryId = preloaded && preloaded.countryId !== undefined
      ? preloaded.countryId
      : await this.getCountryForCompany(companyId);
    if (!countryId) {
      const defaultCountry = await prisma.country.findFirst({ where: { code: 'IN' } });
      countryId = defaultCountry?.id || null;
    }
    if (!countryId) {
      return { deductions: {}, employerContributions: {}, totalDeductions: 0 };
    }

    const rules = preloaded?.rules !== undefined ? preloaded.rules : await this.getActiveRules(countryId, companyId);
    const deductions: Record<string, number> = {};
    const employerContributions: Record<string, number> = {};
    let totalDeductions = 0;

    for (const rule of rules) {
      const result = this.evaluateRule({
        code: rule.code,
        category: rule.category,
        ruleType: rule.ruleType,
        employeeRate: rule.employeeRate ? Number(rule.employeeRate) : null,
        employerRate: rule.employerRate ? Number(rule.employerRate) : null,
        wageCeiling: rule.wageCeiling ? Number(rule.wageCeiling) : null,
        slabData: rule.slabData,
        wageBaseType: rule.wageBaseType ?? null,
        period: rule.period ?? null,
        slabMode: rule.slabMode ?? null,
      }, employee.grossSalary, employee.basicSalary, { month, ptState: employee.ptState ?? undefined });
      if (result.employee > 0 || result.employer > 0) {
        deductions[rule.code] = result.employee;
        employerContributions[rule.code] = result.employer;
        totalDeductions += result.employee;
      }
    }

    return { deductions, employerContributions, totalDeductions };
  }

  // ── India-specific helpers (legacy compatibility) ──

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
}
