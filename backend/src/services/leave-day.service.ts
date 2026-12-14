/**
 * Leave day-walk: ek hi pure helper jo apply, dry-run preview, approval aur restore
 * sab jagah use hota hai.
 *
 * Working-day precedence (per date):
 *   1. ShiftRoster(date).shift.workDays
 *   2. Employee.shift.workDays
 *   3. Company.offDays (default "Saturday, Sunday")
 *
 * Counting rules:
 *   - includeNonWorkingDays: har din (holiday/weekend samet) count
 *   - sandwichRule: working days + sirf beech ke non-working days (leading/trailing nahi)
 *   - default: sirf working days (holiday non-working)
 *   - half-day (first_half/second_half): sirf single working day par valid, 0.5
 */

const DAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

export class LeaveDayError extends Error {
    status = 400;
    constructor(message: string) {
        super(message);
        this.name = 'LeaveDayError';
    }
}

export const isHalfDayType = (durationType?: string | null) =>
    durationType === 'first_half' || durationType === 'second_half';

/** Local calendar date key 'YYYY-MM-DD' (existing code local getDay() convention follow karta hai). */
export const toDateKey = (date: Date) => {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
};

export const toMonthKey = (date: Date) => toDateKey(date).slice(0, 7);

/** Shift.workDays (Json) -> lowercase string[] | null (empty/invalid => null so precedence continue). */
export const normalizeWorkDays = (days: unknown): string[] | null => {
    if (!Array.isArray(days)) return null;
    const normalized = days.map((d) => String(d).toLowerCase());
    return normalized.length > 0 ? normalized : null;
};

/** Company.offDays "Saturday, Sunday" -> ['saturday','sunday']; null/blank => schema default. */
export const parseOffDays = (offDays?: string | null): string[] => {
    if (!offDays || !offDays.trim()) return ['saturday', 'sunday'];
    return offDays.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean);
};

export interface LeaveDayContext {
    start: Date;
    end: Date;
    durationType?: string | null;
    sandwichRule?: boolean;
    includeNonWorkingDays?: boolean;
    /** Holiday date keys 'YYYY-MM-DD' */
    holidays?: Iterable<string>;
    /** date key 'YYYY-MM-DD' -> roster shift workDays (lowercase) */
    rosterWorkDaysByDate?: Map<string, string[]>;
    employeeShiftWorkDays?: string[] | null;
    companyOffDays?: string | null;
}

export interface LeaveDayEntry {
    date: string;
    day: string;
    type: 'working' | 'weekend' | 'holiday';
    counted: boolean;
}

export interface LeaveDayResult {
    totalDays: number;
    /** 'YYYY-MM' -> days */
    perMonth: Record<string, number>;
    /** year -> days */
    perYear: Record<number, number>;
    breakdown: LeaveDayEntry[];
}

export function walkLeaveDays(ctx: LeaveDayContext): LeaveDayResult {
    const start = new Date(ctx.start.getFullYear(), ctx.start.getMonth(), ctx.start.getDate());
    const end = new Date(ctx.end.getFullYear(), ctx.end.getMonth(), ctx.end.getDate());
    if (isNaN(start.getTime()) || isNaN(end.getTime())) throw new LeaveDayError('Invalid date format provided.');
    if (end < start) throw new LeaveDayError('End date cannot be before start date.');

    const holidaySet = new Set(Array.from(ctx.holidays ?? []));
    const offDays = parseOffDays(ctx.companyOffDays);
    const shiftWorkDays = normalizeWorkDays(ctx.employeeShiftWorkDays);
    const roster = ctx.rosterWorkDaysByDate;

    const resolveDay = (date: Date): { type: LeaveDayEntry['type']; dayName: string } => {
        const key = toDateKey(date);
        const dayName = DAY_NAMES[date.getDay()];
        if (holidaySet.has(key)) return { type: 'holiday', dayName };

        let workDays: string[] | null = null;
        const rosterDays = roster?.get(key);
        if (rosterDays && rosterDays.length > 0) workDays = rosterDays;
        if (!workDays) workDays = shiftWorkDays;
        if (!workDays) workDays = DAY_NAMES.filter((d) => !offDays.includes(d));

        return { type: workDays.includes(dayName) ? 'working' : 'weekend', dayName };
    };

    // Half-day: sirf single working day par valid
    if (isHalfDayType(ctx.durationType)) {
        if (toDateKey(start) !== toDateKey(end)) {
            throw new LeaveDayError('Half-day leave is only valid for a single day.');
        }
        const { type, dayName } = resolveDay(start);
        if (type !== 'working') {
            throw new LeaveDayError('Half-day leave is only valid on a working day.');
        }
        const key = toDateKey(start);
        return {
            totalDays: 0.5,
            perMonth: { [key.slice(0, 7)]: 0.5 },
            perYear: { [start.getFullYear()]: 0.5 },
            breakdown: [{ date: key, day: dayName, type, counted: true }],
        };
    }

    // Poora range classify karo
    const days: Array<{ date: Date; key: string; dayName: string; type: LeaveDayEntry['type'] }> = [];
    const cursor = new Date(start);
    while (cursor <= end) {
        const { type, dayName } = resolveDay(cursor);
        days.push({ date: new Date(cursor), key: toDateKey(cursor), dayName, type });
        cursor.setDate(cursor.getDate() + 1);
        cursor.setHours(0, 0, 0, 0);
    }

    const firstWorking = days.findIndex((d) => d.type === 'working');
    let lastWorking = -1;
    for (let i = days.length - 1; i >= 0; i--) {
        if (days[i].type === 'working') { lastWorking = i; break; }
    }

    const perMonth: Record<string, number> = {};
    const perYear: Record<number, number> = {};
    const breakdown: LeaveDayEntry[] = [];
    let totalDays = 0;

    days.forEach((d, i) => {
        let count = 0;
        if (ctx.includeNonWorkingDays) {
            count = 1;
        } else if (d.type === 'working') {
            count = 1;
        } else if (ctx.sandwichRule && firstWorking !== -1 && i > firstWorking && i < lastWorking) {
            // Sandwich: sirf beech ke non-working days (leading/trailing nahi)
            count = 1;
        }

        if (count > 0) {
            totalDays += count;
            const mk = d.key.slice(0, 7);
            perMonth[mk] = (perMonth[mk] ?? 0) + count;
            const y = d.date.getFullYear();
            perYear[y] = (perYear[y] ?? 0) + count;
        }
        breakdown.push({ date: d.key, day: d.dayName, type: d.type, counted: count > 0 });
    });

    return { totalDays, perMonth, perYear, breakdown };
}
