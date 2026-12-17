/**
 * Quotation reminder frequency: canonical lowercase values ('daily' | 'weekly' | '3_days').
 * Legacy rows 'DAILY'/'WEEKLY'/'3_DAYS' me hain, is liye har read/compare normalize karta hai.
 */

export const REMINDER_FREQUENCIES = ['daily', 'weekly', '3_days'] as const;
export type ReminderFrequency = (typeof REMINDER_FREQUENCIES)[number];

/** Uppercase/legacy values ko canonical lowercase me laata hai; unknown => null (disabled). */
export function normalizeReminderFrequency(value: unknown): ReminderFrequency | null {
    if (value === undefined || value === null) return null;
    const normalized = String(value).trim().toLowerCase();
    return (REMINDER_FREQUENCIES as readonly string[]).includes(normalized)
        ? (normalized as ReminderFrequency)
        : null;
}

/** Agla reminder date; frequency invalid/disabled ho to null. */
export function nextReminderDate(frequency: unknown, from: Date = new Date()): Date | null {
    const normalized = normalizeReminderFrequency(frequency);
    if (!normalized) return null;
    const days = normalized === 'daily' ? 1 : normalized === 'weekly' ? 7 : 3;
    return new Date(from.getTime() + days * 24 * 60 * 60 * 1000);
}
