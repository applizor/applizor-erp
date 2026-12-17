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

/** MC-HYBRID-A: eligibility context jo payroll controller employee data se deta hai. */
export interface EligibilityContext {
  age?: number;
  nationality?: string | null;
  residencyStatus?: string | null;
}

export interface RuleEligibility {
  nationalities?: string[];
  minAge?: number;
  maxAge?: number;
  residencyStatuses?: string[];
}

export class StatutoryRuleService {
  /** Income-tax codes jo TDS engine handle karta hai (statutory breakdown me double na aayen). */
  static readonly INCOME_TAX_RULE_CODES = ['federal_tax', 'paye', 'income_tax', 'state_tax'];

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
        // MC-HYBRID-A: eligibility wali rows alag-alag bands hain (age/ nationality),
        // inhe dedupe nahi karna - sab retain hoti hain.
        if (rule.eligibility !== null && rule.eligibility !== undefined) continue;
        const existing = ruleMap.get(rule.code);
        if (!existing || (rule.companyId && !existing.companyId)) {
          ruleMap.set(rule.code, rule);
        }
      }
      // Original order (code asc, effectiveFrom desc) preserve - calculateAllDeductions
      // pehli matching row per code leta hai.
      return rules.filter(rule => rule.eligibility != null || ruleMap.get(rule.code) === rule);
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

  /**
   * MC-HYBRID-A: eligibility shape validate karo (platform rule API ke liye).
   * Returns error messages; [] = valid.
   */
  static validateEligibility(eligibility: unknown): string[] {
    const errors: string[] = [];
    if (eligibility === null || eligibility === undefined) return errors;
    if (typeof eligibility !== 'object' || Array.isArray(eligibility)) {
      return ['eligibility ek object hona chahiye'];
    }
    const value = eligibility as Record<string, unknown>;
    const allowedKeys = ['nationalities', 'minAge', 'maxAge', 'residencyStatuses'];
    for (const key of Object.keys(value)) {
      if (!allowedKeys.includes(key)) errors.push(`eligibility: unknown key '${key}'`);
    }
    if (value.nationalities !== undefined) {
      if (!Array.isArray(value.nationalities) || value.nationalities.some(n => typeof n !== 'string' || !n.trim())) {
        errors.push('eligibility.nationalities string[] hona chahiye');
      }
    }
    if (value.residencyStatuses !== undefined) {
      if (!Array.isArray(value.residencyStatuses) || value.residencyStatuses.some(s => typeof s !== 'string' || !s.trim())) {
        errors.push('eligibility.residencyStatuses string[] hona chahiye');
      }
    }
    for (const key of ['minAge', 'maxAge'] as const) {
      const age = value[key];
      if (age !== undefined && (typeof age !== 'number' || !Number.isFinite(age) || age < 0)) {
        errors.push(`eligibility.${key} non-negative number hona chahiye`);
      }
    }
    if (typeof value.minAge === 'number' && typeof value.maxAge === 'number' && value.minAge > value.maxAge) {
      errors.push('eligibility.minAge maxAge se bada nahi ho sakta');
    }
    return errors;
  }

  /**
   * Eligibility match. Missing employee context = explicit skip (koi silent default nahi);
   * malformed config ko restriction ki tarah treat nahi karte (shape errors API validation me).
   */
  static matchesEligibility(eligibility: unknown, context?: EligibilityContext): boolean {
    if (eligibility === null || eligibility === undefined) return true;
    if (typeof eligibility !== 'object' || Array.isArray(eligibility)) return true;
    if (this.validateEligibility(eligibility).length > 0) return true;

    const value = eligibility as RuleEligibility;
    const ctx = context ?? {};
    const normalize = (v: unknown) => String(v ?? '').trim().toUpperCase();

    if (Array.isArray(value.nationalities) && value.nationalities.length > 0) {
      const employeeNationality = normalize(ctx.nationality);
      if (!employeeNationality) return false;
      if (!value.nationalities.map(normalize).includes(employeeNationality)) return false;
    }

    if (typeof value.minAge === 'number' || typeof value.maxAge === 'number') {
      if (typeof ctx.age !== 'number' || !Number.isFinite(ctx.age)) return false;
      if (typeof value.minAge === 'number' && ctx.age < value.minAge) return false;
      if (typeof value.maxAge === 'number' && ctx.age > value.maxAge) return false;
    }

    if (Array.isArray(value.residencyStatuses) && value.residencyStatuses.length > 0) {
      const employeeResidency = normalize(ctx.residencyStatus);
      if (!employeeResidency) return false;
      if (!value.residencyStatuses.map(normalize).includes(employeeResidency)) return false;
    }

    return true;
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
    eligibility?: any;
  }, gross: number, basic: number, context?: { month?: number; ptState?: string | null } & EligibilityContext): DeductionResult {
    // MC-HYBRID-A: eligibility mismatch (ya required context missing) => rule skip.
    if (!this.matchesEligibility(rule.eligibility, context)) {
      return { employee: 0, employer: 0, total: 0 };
    }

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
    employee: { basicSalary: number; grossSalary: number; ptState?: string | null } & EligibilityContext,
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

    // MC-HYBRID-A: ek code ke multiple eligibility rows (age bands) me se pehli matching
    // row use hoti hai. Jab code ke eligibility rows hain, eligibility-less row fallback
    // nahi banti (missing context par silent flat rate nahi).
    const eligibilityCodes = new Set(
      rules.filter(rule => rule.eligibility != null).map(rule => rule.code),
    );
    const usedCodes = new Set<string>();

    for (const rule of rules) {
      if (usedCodes.has(rule.code)) continue;

      if (rule.eligibility != null) {
        if (!this.matchesEligibility(rule.eligibility, employee)) continue;
      } else if (eligibilityCodes.has(rule.code)) {
        continue;
      }
      // Row match ho gayi - code applied, chahe amount 0 nikle (dobara band try nahi).
      usedCodes.add(rule.code);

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
        eligibility: rule.eligibility,
      }, employee.grossSalary, employee.basicSalary, {
        month,
        ptState: employee.ptState ?? undefined,
        age: employee.age,
        nationality: employee.nationality,
        residencyStatus: employee.residencyStatus,
      });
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
