/**
 * MC-HYBRID-A: fiscal year helper.
 *
 * Company.fiscalYearStartMonth/Day se fiscal window nikalta hai. Country defaults
 * (migration backfill ke barabar): IN 4/1, GB 4/6, US/AE/SG 1/1, baaki 4/1.
 *
 * startDay approximation (documented): payroll periods poore months hote hain, isliye
 * monthIndexInFy / remainingMonths month boundaries par nikalte hain - startDay sirf
 * startDate/endDate ki exactness ke liye use hota hai. e.g. GB ka April payroll
 * (FY 6 April se) bhi FY ka pehla month gina jaata hai.
 */

export interface FiscalYearInput {
    /** Payroll year (calendar year of the payroll month). */
    year: number;
    /** Payroll month, 1-12. */
    month: number;
    /** Fiscal year start month, 1-12 (default 4 = April). */
    startMonth?: number;
    /** Fiscal year start day, 1-31 (default 1). */
    startDay?: number;
}

/** Prisma `OR` filter entry: payroll rows year/month par match karne ke liye. */
export interface FiscalMonthFilter {
    year: number;
    month: { gte?: number; lt?: number };
}

export interface FiscalYearInfo {
    /** Calendar year jisme fiscal year shuru hota hai. */
    fyStartYear: number;
    /** 0-based index of the payroll month inside the fiscal year (0 = pehla month). */
    monthIndexInFy: number;
    /** Months left including the current month (1-12). */
    remainingMonths: number;
    /** e.g. '2026-27'. */
    fyString: string;
    /** Fiscal year ka pehla din (UTC). */
    startDate: Date;
    /** Fiscal year ka aakhri din (UTC, inclusive). */
    endDate: Date;
    /** Prisma OR array: is FY ke pehle months ke payroll rows (YTD scan). */
    ytdFilters: FiscalMonthFilter[];
}

export const DEFAULT_FISCAL_START_MONTH = 4;
export const DEFAULT_FISCAL_START_DAY = 1;

/** Country-wise fiscal defaults - migration backfill ke barabar. */
const COUNTRY_FISCAL_DEFAULTS: Record<string, { month: number; day: number }> = {
    IN: { month: 4, day: 1 },
    GB: { month: 4, day: 6 },
    US: { month: 1, day: 1 },
    AE: { month: 1, day: 1 },
    SG: { month: 1, day: 1 },
};

export function getCountryFiscalDefaults(countryCode?: string | null): { month: number; day: number } {
    const code = (countryCode || '').toUpperCase();
    return COUNTRY_FISCAL_DEFAULTS[code] ?? { month: DEFAULT_FISCAL_START_MONTH, day: DEFAULT_FISCAL_START_DAY };
}

const assertInt = (name: string, value: number, min: number, max: number) => {
    if (!Number.isInteger(value) || value < min || value > max) {
        throw new Error(`getFiscalYear: ${name} must be an integer ${min}-${max} (got ${value})`);
    }
};

export function getFiscalYear({ year, month, startMonth = DEFAULT_FISCAL_START_MONTH, startDay = DEFAULT_FISCAL_START_DAY }: FiscalYearInput): FiscalYearInfo {
    if (!Number.isInteger(year) || year < 1900 || year > 9999) {
        throw new Error(`getFiscalYear: year must be an integer 1900-9999 (got ${year})`);
    }
    assertInt('month', month, 1, 12);
    assertInt('startMonth', startMonth, 1, 12);
    assertInt('startDay', startDay, 1, 31);

    const fyStartYear = month >= startMonth ? year : year - 1;
    const monthIndexInFy = (month - startMonth + 12) % 12;
    const remainingMonths = 12 - monthIndexInFy;

    // startDay invalid calendar combination (e.g. Feb 30) par JS date rollover hota hai;
    // settings API ko valid values write karne chahiye.
    const startDate = new Date(Date.UTC(fyStartYear, startMonth - 1, startDay));
    const endDate = new Date(Date.UTC(fyStartYear + 1, startMonth - 1, startDay) - 1);

    let ytdFilters: FiscalMonthFilter[];
    if (monthIndexInFy === 0) {
        // FY ka pehla month: koi prior month nahi.
        ytdFilters = [];
    } else if (startMonth === 1) {
        // Calendar FY: same year ke pehle months.
        ytdFilters = [{ year: fyStartYear, month: { lt: month } }];
    } else if (month > startMonth) {
        // Same calendar year: startMonth..month-1.
        ytdFilters = [{ year: fyStartYear, month: { gte: startMonth, lt: month } }];
    } else {
        // Year boundary cross: pichhle year ke startMonth..Dec + is year ke Jan..month-1.
        ytdFilters = [
            { year: fyStartYear, month: { gte: startMonth } },
            { year, month: { lt: month } },
        ];
    }

    return {
        fyStartYear,
        monthIndexInFy,
        remainingMonths,
        fyString: `${fyStartYear}-${String((fyStartYear + 1) % 100).padStart(2, '0')}`,
        startDate,
        endDate,
        ytdFilters,
    };
}

/** Pooray saal ki age (UTC) - dateOfBirth se payroll month end tak. */
export function getAgeAt(dateOfBirth: Date, at: Date): number {
    let age = at.getUTCFullYear() - dateOfBirth.getUTCFullYear();
    const monthDiff = at.getUTCMonth() - dateOfBirth.getUTCMonth();
    if (monthDiff < 0 || (monthDiff === 0 && at.getUTCDate() < dateOfBirth.getUTCDate())) {
        age -= 1;
    }
    return age;
}
