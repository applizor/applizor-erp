/**
 * Shared display formatters (currency / date / time).
 *
 * Single source of truth for how money and dates are rendered across the ERP.
 * Currency falls back to the company currency when the caller has it (the
 * `useCurrency()` context exposes it inside the authenticated shell); portal
 * pages pass the currency that belongs to the record they render.
 *
 * No React / no hooks here on purpose, so server components and plain helpers
 * can use the same functions.
 */

/** Fallback currency when a caller has no company/record currency. Matches CurrencyContext's initial value (Made in India default). */
export const DEFAULT_CURRENCY = 'INR';

/** Fallback locale. INR keeps its Indian grouping by default, everything else is en-US. */
export const DEFAULT_LOCALE = 'en-US';

const localeFor = (currency: string, locale?: string): string => {
    if (locale) return locale;
    return currency === 'INR' ? 'en-IN' : DEFAULT_LOCALE;
};

/**
 * Format a money amount with Intl.
 *
 * @param amount   number, numeric string, or null/undefined (renders as 0).
 * @param currency ISO currency code (defaults to DEFAULT_CURRENCY).
 * @param locale   Override the locale (defaults to en-IN for INR, en-US otherwise).
 */
export function formatCurrency(
    amount: number | string | null | undefined,
    currency?: string | null,
    locale?: string
): string {
    const currencyCode = (currency || DEFAULT_CURRENCY).toUpperCase();
    const numeric = typeof amount === 'string' ? Number(amount) : amount;
    const value = Number.isFinite(Number(numeric)) ? Number(numeric) : 0;

    try {
        return new Intl.NumberFormat(localeFor(currencyCode, locale), {
            style: 'currency',
            currency: currencyCode,
            minimumFractionDigits: 2,
        }).format(value);
    } catch {
        // Unknown currency code: still show something readable instead of throwing.
        return `${currencyCode} ${value.toFixed(2)}`;
    }
}

/** Currency symbols that Intl does not resolve to a short glyph in en-US. */
const SYMBOL_OVERRIDES: Record<string, string> = { AED: 'د.إ' };

/**
 * Short symbol for a currency code (e.g. `₹`, `$`). Falls back to the code itself.
 * Used where a symbol is rendered next to an input/prefix rather than a full amount.
 */
export function getCurrencySymbol(currency?: string | null): string {
    const code = (currency || DEFAULT_CURRENCY).toUpperCase();
    if (SYMBOL_OVERRIDES[code]) return SYMBOL_OVERRIDES[code];
    try {
        const part = new Intl.NumberFormat(DEFAULT_LOCALE, {
            style: 'currency',
            currency: code,
            currencyDisplay: 'narrowSymbol',
        })
            .formatToParts(0)
            .find((p) => p.type === 'currency');
        if (part) return part.value;
    } catch {
        // Unknown currency code: fall through to the code itself.
    }
    return code;
}

/** Label for a currency picker option, e.g. `INR (₹)`. */
export const currencyLabel = (code: string): string => `${code} (${getCurrencySymbol(code)})`;

function toDate(value: Date | string | number | null | undefined): Date | null {
    if (value === null || value === undefined || value === '') return null;
    const date = value instanceof Date ? value : new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
}

export interface DateFormatOptions extends Intl.DateTimeFormatOptions {
    /** Override the locale for this call. */
    locale?: string;
}

function formatDateValue(
    value: Date | string | number | null | undefined,
    opts: DateFormatOptions | undefined,
    defaults: Intl.DateTimeFormatOptions
): string {
    const date = toDate(value);
    if (!date) return '—';

    const { locale, ...intl } = opts ?? {};
    const options = Object.keys(intl).length > 0 ? intl : defaults;

    try {
        return new Intl.DateTimeFormat(locale ?? DEFAULT_LOCALE, options).format(date);
    } catch {
        return date.toLocaleDateString();
    }
}

/**
 * Format a date (defaults to `14 Dec 2026`).
 * Accepts ISO strings, timestamps and Date objects; invalid/empty values render `—`.
 */
export function formatDate(
    value: Date | string | number | null | undefined,
    opts?: DateFormatOptions
): string {
    return formatDateValue(value, opts, { year: 'numeric', month: 'short', day: 'numeric' });
}

/**
 * Format a date + time (defaults to `14 Dec 2026, 10:32 am`).
 */
export function formatDateTime(
    value: Date | string | number | null | undefined,
    opts?: DateFormatOptions
): string {
    return formatDateValue(value, opts, {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
    });
}

/**
 * Format a time of day (defaults to `10:32 am`).
 */
export function formatTime(
    value: Date | string | number | null | undefined,
    opts?: DateFormatOptions
): string {
    return formatDateValue(value, opts, { hour: '2-digit', minute: '2-digit' });
}

/**
 * Format a duration in seconds as `hh:mm:ss` (timer bar / timesheets).
 */
export function formatDuration(totalSeconds: number | null | undefined): string {
    const seconds = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return [h, m, s].map((part) => String(part).padStart(2, '0')).join(':');
}
