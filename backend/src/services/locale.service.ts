import prisma from '../prisma/client';

export interface LocaleConfig {
  code: string;
  label: string;
  dateFormat: string;
  timeFormat: string;
  dateTimeFormat: string;
  numberGroupSeparator: string;
  numberDecimalSeparator: string;
  currencyCode: string;
  currencySymbol: string;
  currencyFormat: 'prefix' | 'suffix';
  firstDayOfWeek: 0 | 1;
  timezone: string;
}

const LOCALE_MAP: Record<string, LocaleConfig> = {
  'en-IN': {
    code: 'en-IN',
    label: 'English (India)',
    dateFormat: 'dd/MM/yyyy',
    timeFormat: 'hh:mm a',
    dateTimeFormat: 'dd/MM/yyyy hh:mm a',
    numberGroupSeparator: ',',
    numberDecimalSeparator: '.',
    currencyCode: 'INR',
    currencySymbol: '\u20B9',
    currencyFormat: 'prefix',
    firstDayOfWeek: 1,
    timezone: 'Asia/Kolkata',
  },
  'en-US': {
    code: 'en-US',
    label: 'English (US)',
    dateFormat: 'MM/dd/yyyy',
    timeFormat: 'hh:mm a',
    dateTimeFormat: 'MM/dd/yyyy hh:mm a',
    numberGroupSeparator: ',',
    numberDecimalSeparator: '.',
    currencyCode: 'USD',
    currencySymbol: '$',
    currencyFormat: 'prefix',
    firstDayOfWeek: 0,
    timezone: 'America/New_York',
  },
  'en-GB': {
    code: 'en-GB',
    label: 'English (UK)',
    dateFormat: 'dd/MM/yyyy',
    timeFormat: 'HH:mm',
    dateTimeFormat: 'dd/MM/yyyy HH:mm',
    numberGroupSeparator: ',',
    numberDecimalSeparator: '.',
    currencyCode: 'GBP',
    currencySymbol: '\u00A3',
    currencyFormat: 'prefix',
    firstDayOfWeek: 1,
    timezone: 'Europe/London',
  },
  'en-AE': {
    code: 'en-AE',
    label: 'English (UAE)',
    dateFormat: 'dd/MM/yyyy',
    timeFormat: 'hh:mm a',
    dateTimeFormat: 'dd/MM/yyyy hh:mm a',
    numberGroupSeparator: ',',
    numberDecimalSeparator: '.',
    currencyCode: 'AED',
    currencySymbol: '\u062F.\u0625',
    currencyFormat: 'prefix',
    firstDayOfWeek: 1,
    timezone: 'Asia/Dubai',
  },
  'en-SG': {
    code: 'en-SG',
    label: 'English (Singapore)',
    dateFormat: 'dd/MM/yyyy',
    timeFormat: 'hh:mm a',
    dateTimeFormat: 'dd/MM/yyyy hh:mm a',
    numberGroupSeparator: ',',
    numberDecimalSeparator: '.',
    currencyCode: 'SGD',
    currencySymbol: 'S$',
    currencyFormat: 'prefix',
    firstDayOfWeek: 1,
    timezone: 'Asia/Singapore',
  },
  'hi-IN': {
    code: 'hi-IN',
    label: 'हिन्दी (India)',
    dateFormat: 'dd/MM/yyyy',
    timeFormat: 'hh:mm a',
    dateTimeFormat: 'dd/MM/yyyy hh:mm a',
    numberGroupSeparator: ',',
    numberDecimalSeparator: '.',
    currencyCode: 'INR',
    currencySymbol: '\u20B9',
    currencyFormat: 'prefix',
    firstDayOfWeek: 1,
    timezone: 'Asia/Kolkata',
  },
};

export const SUPPORTED_LOCALES = Object.keys(LOCALE_MAP);

// ── Country → company defaults ─────────────────────────────────────────────
// Multi-country (MC-3): country code se timezone + locale. Currency asal me
// Country.currency relation se aati hai (controller use fetch karta hai).
export interface CountryCompanyDefaults {
  currency: string;
  timezone: string;
  locale: string;
}

const COUNTRY_LOCALE_MAP: Record<string, { timezone: string; locale: string }> = {
  IN: { timezone: 'Asia/Kolkata', locale: 'en-IN' },
  US: { timezone: 'America/New_York', locale: 'en-US' },
  GB: { timezone: 'Europe/London', locale: 'en-GB' },
  AE: { timezone: 'Asia/Dubai', locale: 'en-AE' },
  SG: { timezone: 'Asia/Singapore', locale: 'en-SG' },
};

const DEFAULT_COUNTRY_LOCALE = { timezone: 'UTC', locale: 'en-US' };

/** Country code → { timezone, locale }; unknown/missing → UTC + en-US. */
export function getCountryLocaleDefaults(countryCode?: string | null): { timezone: string; locale: string } {
  return COUNTRY_LOCALE_MAP[String(countryCode || '').toUpperCase()] || DEFAULT_COUNTRY_LOCALE;
}

/**
 * Country record (currency relation included) → company defaults.
 * Currency Country.currency se; relation na ho to locale ka default currency.
 */
export function getCompanyDefaultsForCountry(
  country?: { code?: string | null; currency?: { code?: string | null } | null } | null
): CountryCompanyDefaults {
  const { timezone, locale } = getCountryLocaleDefaults(country?.code);
  return {
    currency: country?.currency?.code || getLocaleConfig(locale).currencyCode,
    timezone,
    locale,
  };
}

// ── Timezone helpers ────────────────────────────────────────────────────────
// HRMS attendance IST/company-timezone day keys ke liye. Bina kisi external dep
// ke Intl se local wall-clock parts nikalte hain; default Asia/Kolkata.
export const DEFAULT_TIMEZONE = 'Asia/Kolkata';

export interface ZonedDateParts {
  year: number;
  month: number;
  day: number;
  hours: number;
  minutes: number;
  seconds: number;
}

function resolveTimeZone(timeZone?: string | null): string {
  if (!timeZone) return DEFAULT_TIMEZONE;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return timeZone;
  } catch {
    return DEFAULT_TIMEZONE;
  }
}

export function getDatePartsInTimezone(date: Date, timeZone: string = DEFAULT_TIMEZONE): ZonedDateParts {
  const tz = resolveTimeZone(timeZone);
  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const map: Record<string, string> = {};
  for (const part of dtf.formatToParts(date)) {
    if (part.type !== 'literal') map[part.type] = part.value;
  }
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hours: Number(map.hour) % 24,
    minutes: Number(map.minute),
    seconds: Number(map.second),
  };
}

/** Offset = local wall clock − UTC, milliseconds me (east positive). */
function getTimezoneOffsetMs(date: Date, timeZone: string): number {
  const parts = getDatePartsInTimezone(date, timeZone);
  const asUtc = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hours, parts.minutes, parts.seconds);
  return asUtc - Math.floor(date.getTime() / 1000) * 1000;
}

/** Local wall time (dateKey + HH:mm) ko UTC instant me badalta hai (DST-safe). */
export function zonedTimeToUtc(
  dateKey: string,
  hours: number,
  minutes: number,
  timeZone: string = DEFAULT_TIMEZONE
): Date {
  const tz = resolveTimeZone(timeZone);
  const [year, month, day] = dateKey.split('-').map(Number);
  const wall = Date.UTC(year, month - 1, day, hours, minutes, 0, 0);
  const firstOffset = getTimezoneOffsetMs(new Date(wall), tz);
  const secondOffset = getTimezoneOffsetMs(new Date(wall - firstOffset), tz);
  return new Date(wall - secondOffset);
}

export function getDateKeyInTimezone(date: Date, timeZone: string = DEFAULT_TIMEZONE): string {
  const parts = getDatePartsInTimezone(date, timeZone);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

/** Us timezone ke local din ka UTC instant (00:00 local) — wall-clock/shift math ke liye. */
export function getStartOfDayInTimezone(date: Date, timeZone: string = DEFAULT_TIMEZONE): Date {
  return zonedTimeToUtc(getDateKeyInTimezone(date, timeZone), 0, 0, timeZone);
}

/**
 * @db.Date columns (Attendance.date, Holiday.date) ke liye: company-TZ ka calendar
 * din UTC-midnight Date ke roop me. (IST midnight = pichhla UTC din hota hai, isliye
 * date column me off-by-one na ho.)
 */
export function getDateOnlyInTimezone(date: Date, timeZone: string = DEFAULT_TIMEZONE): Date {
  return dateKeyToDateOnly(getDateKeyInTimezone(date, timeZone));
}

/** 'YYYY-MM-DD' → UTC-midnight Date (@db.Date storage/comparison ke liye). */
export function dateKeyToDateOnly(dateKey: string): Date {
  const [year, month, day] = dateKey.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day));
}

/** 'YYYY-MM-DD' key par din add/subtract (calendar-safe). */
export function addDaysToDateKey(dateKey: string, days: number): string {
  const [year, month, day] = dateKey.split('-').map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day));
  dt.setUTCDate(dt.getUTCDate() + days);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;
}

export function getLocaleConfig(locale: string): LocaleConfig {
  return LOCALE_MAP[locale] || LOCALE_MAP['en-IN'];
}

export function formatDate(date: Date | string, locale: string): string {
  const config = getLocaleConfig(locale);
  const d = new Date(date);
  const day = String(d.getDate()).padStart(2, '0');
  const month = String(d.getMonth() + 1).padStart(2, '0');
  const year = d.getFullYear();
  const hours = d.getHours();
  const minutes = String(d.getMinutes()).padStart(2, '0');
  const ampm = hours >= 12 ? 'PM' : 'AM';
  const h12 = hours % 12 || 12;

  return config.dateFormat
    .replace('dd', day)
    .replace('MM', month)
    .replace('yyyy', String(year))
    .replace('HH', String(hours).padStart(2, '0'))
    .replace('hh', String(h12).padStart(2, '0'))
    .replace('mm', minutes)
    .replace('a', ampm);
}

export function formatCurrencyWithCode(amount: number, currencyCode: string, locale: string): string {
  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: currencyCode,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  } catch {
    // Invalid currency/locale code → deterministic INR/en-IN fallback.
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    }).format(amount);
  }
}

export function formatCurrency(amount: number, locale: string): string {
  const config = getLocaleConfig(locale);
  return formatCurrencyWithCode(amount, config.currencyCode, locale);
}

export function formatNumber(amount: number, locale: string): string {
  return new Intl.NumberFormat(locale).format(amount);
}

export async function getCompanyTimezone(companyId: string): Promise<string> {
  const company = await prisma.company.findUnique({
    where: { id: companyId },
    select: { timezone: true },
  });
  // Company.timezone null/missing company → legacy default Asia/Kolkata.
  return company?.timezone || DEFAULT_TIMEZONE;
}

export const TIMEZONES = [
  'Asia/Kolkata', 'Asia/Dubai', 'Asia/Singapore', 'Asia/Kuala_Lumpur',
  'Asia/Riyadh', 'Asia/Doha', 'Asia/Shanghai', 'Asia/Tokyo',
  'Europe/London', 'Europe/Paris', 'Europe/Berlin', 'Europe/Moscow',
  'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles',
  'Australia/Sydney', 'Pacific/Auckland', 'Africa/Cairo', 'Africa/Lagos',
];
