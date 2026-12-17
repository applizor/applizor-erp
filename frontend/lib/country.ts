/**
 * Country-aware UI helpers (MC-5).
 *
 * Single source of truth for the frontend side of multi-country support:
 * company → country code resolution, statutory label sets per country and the
 * country → currency/timezone/locale hints shown in company settings.
 *
 * Mirrors the backend locale.service country map (IN/US/GB/AE/SG). Extra
 * countries are intentionally not guessed here: unknown countries fall back to
 * the legacy India-first defaults and the generic labels.
 */

export type SupportedCountryCode = 'IN' | 'US' | 'GB' | 'AE' | 'SG';

export const SUPPORTED_COUNTRY_CODES: SupportedCountryCode[] = ['IN', 'US', 'GB', 'AE', 'SG'];

/** Minimal company shape needed to resolve a country code. */
export interface CountryLike {
    country?: string | null;
    countryCode?: string | null;
    countryId?: string | null;
}

const COUNTRY_NAME_TO_CODE: Record<string, SupportedCountryCode> = {
    india: 'IN',
    'united states': 'US',
    'united states of america': 'US',
    usa: 'US',
    'united kingdom': 'GB',
    uk: 'GB',
    'great britain': 'GB',
    england: 'GB',
    'united arab emirates': 'AE',
    uae: 'AE',
    emirates: 'AE',
    singapore: 'SG',
};

/**
 * Resolve a company's ISO country code.
 *
 * Order: explicit `countryCode` → `countryId` (or country name) matched
 * against a loaded countries list → raw 2-letter `country` value → country
 * name map → legacy fallback `IN` (Company.country defaults to "India" and the
 * product has been India-first).
 */
export function getCountryCode(
    company?: CountryLike | null,
    countries?: Array<{ id: string; code: string; name?: string }> | null
): string {
    if (!company) return 'IN';

    // Explicit code wins (e.g. company.countryCode from an API enrichment).
    const explicitCode = String(company.countryCode || '').trim().toUpperCase();
    if (explicitCode.length === 2) return explicitCode;

    const raw = String(company.country || '').trim();

    if (countries?.length) {
        if (company.countryId) {
            const byId = countries.find(c => c.id === company.countryId);
            if (byId?.code) return byId.code.trim().toUpperCase();
        }
        if (raw) {
            const byName = countries.find(c => (c.name || '').trim().toLowerCase() === raw.toLowerCase());
            if (byName?.code) return byName.code.trim().toUpperCase();
        }
    }

    if (raw.length === 2) return raw.toUpperCase();

    const byName = COUNTRY_NAME_TO_CODE[raw.toLowerCase()];
    if (byName) return byName;

    // Legacy India-first fallback (Company.country defaults to "India").
    return 'IN';
}

// ── Statutory labels ────────────────────────────────────────────────────────
// The four payroll statutory groups used by the config UI. `pf`, `esi`, `pt`
// and `tds` are the internal config keys; the values are the country-specific
// names shown to the user.

export interface StatutoryLabels {
    /** Retirement / social security group (PF in India). */
    pf: string;
    /** Health / medical insurance group (ESI in India). */
    esi: string;
    /** Professional / state tax group. */
    pt: string;
    /** Income tax group (TDS in India). */
    tds: string;
}

export const COUNTRY_LABELS: Record<SupportedCountryCode, StatutoryLabels> = {
    IN: { pf: 'Provident Fund (EPF)', esi: 'ESIC', pt: 'Professional Tax (PT)', tds: 'TDS' },
    US: { pf: 'Social Security', esi: 'Medicare', pt: 'State Tax (PT)', tds: 'Federal Tax' },
    GB: { pf: 'National Insurance (NIC)', esi: 'National Insurance', pt: 'PAYE', tds: 'PAYE' },
    AE: { pf: 'Social Insurance', esi: 'Not applicable', pt: 'Not applicable', tds: 'Not applicable' },
    SG: { pf: 'CPF', esi: 'Not applicable', pt: 'Not applicable', tds: 'Not applicable' },
};

export interface StatutoryFieldVisibility {
    pf: boolean;
    esi: boolean;
    pt: boolean;
    tds: boolean;
}

/** Which statutory config groups are relevant per country (hide the rest). */
export const COUNTRY_STATUTORY_FIELDS: Record<SupportedCountryCode, StatutoryFieldVisibility> = {
    IN: { pf: true, esi: true, pt: true, tds: true },
    US: { pf: true, esi: true, pt: false, tds: true },
    GB: { pf: true, esi: false, pt: false, tds: true },
    AE: { pf: true, esi: false, pt: false, tds: false },
    SG: { pf: true, esi: false, pt: false, tds: false },
};

/** Labels for an unknown country: fall back to the India-first defaults. */
export function getStatutoryLabels(countryCode?: string | null): StatutoryLabels {
    return COUNTRY_LABELS[String(countryCode || '').toUpperCase() as SupportedCountryCode] || COUNTRY_LABELS.IN;
}

/** Field visibility for an unknown country: fall back to the India-first defaults. */
export function getStatutoryFields(countryCode?: string | null): StatutoryFieldVisibility {
    return COUNTRY_STATUTORY_FIELDS[String(countryCode || '').toUpperCase() as SupportedCountryCode]
        || COUNTRY_STATUTORY_FIELDS.IN;
}

// ── Country → company default hints ────────────────────────────────────────
// Same mapping as backend locale.service COUNTRY_LOCALE_MAP (+ Country.currency).

export interface CountryCurrencyHints {
    currency: string;
    timezone: string;
    locale: string;
}

export const COUNTRY_CURRENCY_HINTS: Record<SupportedCountryCode, CountryCurrencyHints> = {
    IN: { currency: 'INR', timezone: 'Asia/Kolkata', locale: 'en-IN' },
    US: { currency: 'USD', timezone: 'America/New_York', locale: 'en-US' },
    GB: { currency: 'GBP', timezone: 'Europe/London', locale: 'en-GB' },
    AE: { currency: 'AED', timezone: 'Asia/Dubai', locale: 'en-AE' },
    SG: { currency: 'SGD', timezone: 'Asia/Singapore', locale: 'en-SG' },
};

/** Country code → suggested currency/timezone/locale; null for unsupported countries. */
export function getCountryCurrencyHints(countryCode?: string | null): CountryCurrencyHints | null {
    return COUNTRY_CURRENCY_HINTS[String(countryCode || '').toUpperCase() as SupportedCountryCode] || null;
}

// ── Company tax registration keys (taxRegistrations JSON) ──────────────────
// Company.taxRegistrations is a free-form JSON object: the country only
// *suggests* keys, the tenant decides what to store.

export const COUNTRY_TAX_REGISTRATION_KEYS: Record<SupportedCountryCode, string[]> = {
    IN: ['gstin', 'pan', 'tan'],
    US: ['ein'],
    GB: ['payeRef', 'aoRef'],
    SG: ['uen'],
    AE: ['molId', 'wpsAgentCode'],
};

/** Suggested taxRegistrations keys for a country (India-first fallback). */
export function getSuggestedTaxRegistrationKeys(countryCode?: string | null): string[] {
    return COUNTRY_TAX_REGISTRATION_KEYS[String(countryCode || '').toUpperCase() as SupportedCountryCode]
        || COUNTRY_TAX_REGISTRATION_KEYS.IN;
}

// ── Employee statutory identifiers (statutoryIdentifiers JSON) ─────────────
// Employee.statutoryIdentifiers is a free-form JSON object; the country only
// suggests keys. Values read back from the server are masked, so the UI treats
// an untouched masked row as "preserve existing".

export const COUNTRY_EMPLOYEE_STATUTORY_KEYS: Record<SupportedCountryCode, string[]> = {
    IN: ['uan', 'esiNumber'],
    US: ['ssn'],
    GB: ['nino'],
    SG: ['nric'],
    AE: ['iban', 'labourId'],
};

/** Suggested statutoryIdentifiers keys for a country (India-first fallback). */
export function getSuggestedEmployeeStatutoryKeys(countryCode?: string | null): string[] {
    return COUNTRY_EMPLOYEE_STATUTORY_KEYS[String(countryCode || '').toUpperCase() as SupportedCountryCode]
        || COUNTRY_EMPLOYEE_STATUTORY_KEYS.IN;
}

// ── Fiscal year start hints ────────────────────────────────────────────────
// Suggestions only: the tenant edits the real values in company settings.

export interface FiscalYearHint {
    /** 1-12 */
    month: number;
    /** 1-31 */
    day: number;
}

export const COUNTRY_FISCAL_YEAR_HINTS: Record<SupportedCountryCode, FiscalYearHint> = {
    IN: { month: 4, day: 1 },   // April-March statutory year
    US: { month: 1, day: 1 },   // calendar tax year
    GB: { month: 4, day: 6 },   // UK tax year starts 6 April
    AE: { month: 1, day: 1 },   // calendar year
    SG: { month: 1, day: 1 },   // calendar year
};

/** Suggested fiscal-year start for a country; null for unsupported countries. */
export function getFiscalYearHint(countryCode?: string | null): FiscalYearHint | null {
    return COUNTRY_FISCAL_YEAR_HINTS[String(countryCode || '').toUpperCase() as SupportedCountryCode] || null;
}
