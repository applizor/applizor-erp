/**
 * Fiscal-year helpers (multi-country hybrid config).
 *
 * The company fiscal year is configured on GET/PUT /company as
 * `fiscalYearStartMonth` (1-12) and `fiscalYearStartDay` (1-31), defaulting to
 * April 1.
 *
 * Two semantics exist on purpose:
 * - `getFiscalYearForPeriod` is month-granular and mirrors the backend
 *   (`backend/src/utils/fiscal-year.ts`: `fyStartYear = month >= startMonth ? year : year - 1`).
 *   Anything that shows or submits a financial-year string for a payroll
 *   period (`'2026-27'`) must use this so the UI and payroll engine agree.
 * - `getFiscalYear` resolves the exact-date window containing a moment and is
 *   only for the settings preview (it clamps the start day to the month
 *   length).
 *
 * No React in this file: pure date math so it can be used from pages, hooks
 * and plain helpers alike.
 */

/** Default fiscal year start: April 1 (India-first legacy default). */
export const DEFAULT_FISCAL_START_MONTH = 4;
export const DEFAULT_FISCAL_START_DAY = 1;

export interface FiscalYearInfo {
    /** Normalized 1-12 start month. */
    startMonth: number;
    /** Normalized 1-31 start day (clamped per month when the date is built). */
    startDay: number;
    /** Calendar year the fiscal year started in (2026 for FY 2026-27). */
    startYear: number;
    /** Start date (local time, first day of the fiscal year). */
    start: Date;
    /** Last moment of the fiscal year (inclusive end). */
    end: Date;
    /** API/declaration string, e.g. `2026-27`. */
    label: string;
    /** Display string, e.g. `FY 2026-27`. */
    displayLabel: string;
}

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

/** Days in a 1-based month for a given year (leap years included). */
export function daysInMonth(year: number, month: number): number {
    return new Date(year, month, 0).getDate();
}

/**
 * Normalize the raw company config into a valid month/day pair.
 * Missing/invalid values fall back to the April 1 default.
 */
export function normalizeFiscalStart(
    startMonth?: number | null,
    startDay?: number | null
): { month: number; day: number } {
    const rawMonth = Number(startMonth);
    const rawDay = Number(startDay);
    const month = clamp(
        Number.isFinite(rawMonth) && rawMonth > 0 ? Math.round(rawMonth) : DEFAULT_FISCAL_START_MONTH,
        1,
        12
    );
    const day = clamp(
        Number.isFinite(rawDay) && rawDay > 0 ? Math.round(rawDay) : DEFAULT_FISCAL_START_DAY,
        1,
        31
    );
    return { month, day };
}

/** Build the fiscal-year record for a start year, clamping the start day to the month length. */
function buildFiscalYearInfo(startYear: number, startMonth: number, startDay: number): FiscalYearInfo {
    const startInYear = (year: number) => {
        const safeDay = Math.min(startDay, daysInMonth(year, startMonth));
        return new Date(year, startMonth - 1, safeDay, 0, 0, 0, 0);
    };

    const start = startInYear(startYear);
    const nextStart = startInYear(startYear + 1);
    const end = new Date(nextStart.getTime() - 1);
    const label = `${startYear}-${String((startYear + 1) % 100).padStart(2, '0')}`;

    return {
        startMonth,
        startDay,
        startYear,
        start,
        end,
        label,
        displayLabel: `FY ${label}`,
    };
}

/**
 * Fiscal year that contains the payroll period (`year`, `month`), month-granular.
 *
 * Mirrors the backend exactly: `fyStartYear = month >= startMonth ? year : year - 1`.
 * `startDay` only shapes the displayed window dates, never the year bucket.
 *
 * Hand-checks (GB, start 4/6):
 * - 2026-04-03 (April 2026) → FY 2026-27. The exact-date window would answer
 *   2025-26 (3 April is before 6 April), but the backend buckets whole months,
 *   so the UI must show 2026-27.
 * - 2026-04-05 → FY 2026-27 as well (still April 2026).
 * - 2026-03-31 → FY 2025-26 (March < April).
 * - 2026-05-01 → FY 2026-27 (May >= April).
 */
export function getFiscalYearForPeriod(
    year: number,
    month: number,
    startMonth?: number | null,
    startDay?: number | null
): FiscalYearInfo {
    const { month: normalizedMonth, day } = normalizeFiscalStart(startMonth, startDay);
    const periodYear = Number.isFinite(Number(year)) ? Math.round(Number(year)) : new Date().getFullYear();
    const periodMonth = clamp(
        Number.isFinite(Number(month)) ? Math.round(Number(month)) : new Date().getMonth() + 1,
        1,
        12
    );
    const startYear = periodMonth >= normalizedMonth ? periodYear : periodYear - 1;
    return buildFiscalYearInfo(startYear, normalizedMonth, day);
}

/**
 * Exact-date fiscal year containing `now` - settings preview only.
 *
 * The start day is clamped to the month length (e.g. day 31 in February uses
 * the 28th/29th) so an out-of-range day never rolls the window into the next
 * month silently. Do NOT use this to pick the financial-year label for a
 * payroll period: at a start-day boundary it disagrees with the backend's
 * month-granular bucketing (see `getFiscalYearForPeriod`).
 */
export function getFiscalYear(
    startMonth?: number | null,
    startDay?: number | null,
    now: Date = new Date()
): FiscalYearInfo {
    const { month, day } = normalizeFiscalStart(startMonth, startDay);

    const startInYear = (year: number) => {
        const safeDay = Math.min(day, daysInMonth(year, month));
        return new Date(year, month - 1, safeDay, 0, 0, 0, 0);
    };

    let start = startInYear(now.getFullYear());
    if (now.getTime() < start.getTime()) {
        start = startInYear(now.getFullYear() - 1);
    }

    return buildFiscalYearInfo(start.getFullYear(), month, day);
}

/**
 * Default payroll period: today's calendar month and year.
 *
 * Deliberately not derived from the fiscal start year - on GB 2026-04-03 the
 * period is April 2026, not April 2025 (the fiscal year that contains it is
 * still resolved separately with `getFiscalYearForPeriod`).
 */
export function getDefaultPayrollPeriod(now: Date = new Date()): { month: number; year: number } {
    return { month: now.getMonth() + 1, year: now.getFullYear() };
}

/** Human description of a fiscal start, e.g. `1 April` / `6 April`. */
export function describeFiscalStart(startMonth: number, startDay: number): string {
    const { month, day } = normalizeFiscalStart(startMonth, startDay);
    const name = new Date(2000, month - 1, 1).toLocaleDateString('en-US', { month: 'long' });
    return `${day} ${name}`;
}
