// D10-T6: Attendance muster matrix + register CSV export.
//
// Muster matrix construction pehle attendance.controller.getAllAttendance ke
// month/year branch me inline tha. Ab ye service hi JSON muster aur CSV register
// dono ka single source of truth hai (spec docs/superpowers/specs/2026-12-18-reports-expansion.md §3.3);
// getAllAttendance ka JSON contract unchanged rehta hai.

import prisma from '../prisma/client';
import { CsvCell } from '../utils/report';
import {
    addDaysToDateKey,
    dateKeyToDateOnly,
    DEFAULT_TIMEZONE,
    getDateKeyInTimezone,
    zonedTimeToUtc,
} from './locale.service';

/** Muster/register permission scope (PermissionService.getPermissionScope ka shape). */
export interface AttendanceScope {
    all: boolean;
    owned: boolean;
    added: boolean;
}

/** Matrix cell: attendance row, leave overlay ya holiday overlay se bana hua. */
export interface MusterCell {
    status?: string | null;
    checkIn?: Date | null;
    checkOut?: Date | null;
    isLate?: boolean;
    isHalfDay?: boolean;
    onLeaveButPresent?: boolean;
    leaveType?: string;
    isLeave?: boolean;
    isPaid?: boolean;
    durationType?: string | null;
    holidayName?: string;
    isHoliday?: boolean;
}

export interface MusterEmployee {
    id: string;
    employeeId: string;
    firstName: string;
    lastName: string;
    department: { name: string } | null;
    dateOfJoining: Date;
    exitDate: Date | null;
    status: string | null;
    exitDetail: { lastWorkingDay: Date | null } | null;
}

export interface MusterRow {
    employee: MusterEmployee;
    attendance: Record<number, MusterCell>;
}

export interface MusterResult {
    meta: { month: unknown; year: unknown; daysInMonth: number; offDays: string };
    matrix: MusterRow[];
    holidays: any[];
}

/** 400-worthy register input error; controllers ise `400 { error: message }` me map karte hain. */
export class AttendanceRegisterError extends Error {
    readonly statusCode = 400;

    constructor(message: string) {
        super(message);
        this.name = 'AttendanceRegisterError';
    }
}

// Muster overlay precedence status field par (attendance priority > leave > absent > holiday).
const ATTENDANCE_STATUS_PRIORITY: Record<string, number> = {
    present: 4,
    late: 4,
    'half-day': 4,
    leave: 3,
    'on-leave': 3,
    absent: 2,
    holiday: 1,
};
const cellPriority = (cell: any) => ATTENDANCE_STATUS_PRIORITY[cell?.status] ?? 0;

/**
 * Muster window: employee us month me kabhi active tha?
 * - exitDate ya ExitDetail.lastWorkingDay (HR-initiated exit) me se jo available ho,
 *   company-TZ date key se month start se compare hota hai.
 * - Inactive/resigned bina kisi exit date ke hamesha ke liye muster me nahi rehta.
 */
export function isEmployeeActiveInMonth(
    emp: { status?: string | null; exitDate?: Date | null; exitDetail?: { lastWorkingDay?: Date | null } | null },
    monthStartKey: string,
    timeZone: string = DEFAULT_TIMEZONE
): boolean {
    const exit = emp.exitDate ?? emp.exitDetail?.lastWorkingDay ?? null;
    if (exit) return getDateKeyInTimezone(new Date(exit), timeZone) >= monthStartKey;
    return emp.status === 'active';
}

/**
 * Scope → employee restriction. `allowed: false` = koi valid scope filter nahi
 * (legacy muster is case me empty result deta hai). `all` scope unrestricted hai.
 */
export function resolveAttendanceScopeFilter(
    scope: AttendanceScope,
    currentEmployeeId?: string
): { allowed: boolean; employeeId?: string } {
    if (scope.all) return { allowed: true };
    if (scope.owned && currentEmployeeId) return { allowed: true, employeeId: currentEmployeeId };
    return { allowed: false };
}

const isBlank = (value: unknown) => value === undefined || value === null || value === '';

/** Register CSV ke liye month/year validation (spec §3.3 ke exact messages). */
export function parseRegisterMonthYear(monthRaw: unknown, yearRaw: unknown): { month: number; year: number } {
    if (isBlank(monthRaw) || isBlank(yearRaw)) {
        throw new AttendanceRegisterError('month and year are required');
    }
    const month = Number(monthRaw);
    const year = Number(yearRaw);
    if (!Number.isInteger(month) || month < 1 || month > 12 || !Number.isInteger(year) || year < 2000 || year > 2100) {
        throw new AttendanceRegisterError('Invalid month or year');
    }
    return { month, year };
}

export interface MusterQueryInput {
    companyId: string;
    /** Raw query values (legacy JSON response meta inhein as-is echo karta hai). */
    month: unknown;
    year: unknown;
    departmentId?: string;
    /** Scope restriction: sirf is employee ka data (owned scope). */
    scopeEmployeeId?: string;
    timeZone?: string;
    offDays?: string | null;
}

/**
 * Month/year muster matrix (employees + attendance/leave/holiday overlays).
 * Behaviour exactly wahi hai jo pehle controller me inline tha - extraction ke
 * baad golden JSON regression test ise lock karta hai.
 */
export async function buildMusterMatrix(input: MusterQueryInput): Promise<MusterResult> {
    const timeZone = input.timeZone || DEFAULT_TIMEZONE;
    const m = parseInt(String(input.month));
    const y = parseInt(String(input.year));
    if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y)) {
        throw new AttendanceRegisterError('Invalid month or year');
    }

    // Company-TZ month boundaries:
    // - date-only columns (Attendance/Holiday) → UTC-midnight calendar dates
    // - employee timestamps (dateOfJoining/exitDate) → month-start instant
    const monthKeyPrefix = `${y}-${String(m).padStart(2, '0')}`;
    const monthStartKey = `${monthKeyPrefix}-01`;
    const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const monthEndKey = `${monthKeyPrefix}-${String(lastDay).padStart(2, '0')}`;
    const startDate = dateKeyToDateOnly(monthStartKey);
    const endDate = dateKeyToDateOnly(monthEndKey);
    const nextMonthStartInstant = zonedTimeToUtc(addDaysToDateKey(monthEndKey, 1), 0, 0, timeZone);

    const companyId = input.companyId;
    // Month ke dauraan kabhi active rahe employees: DB sirf joining window
    // filter karta hai, exit window JS me (ExitDetail fallback ke saath).
    const empWhere: any = {
        companyId,
        dateOfJoining: { lt: nextMonthStartInstant },
    };
    if (input.scopeEmployeeId) empWhere.id = input.scopeEmployeeId;

    // Apply Filters from UI
    if (input.departmentId && input.departmentId !== 'all') {
        empWhere.departmentId = input.departmentId;
    }

    const employeesRaw = await prisma.employee.findMany({
        where: empWhere,
        select: {
            id: true,
            employeeId: true,
            firstName: true,
            lastName: true,
            department: { select: { name: true } },
            dateOfJoining: true,
            exitDate: true,
            status: true,
            exitDetail: { select: { lastWorkingDay: true } },
        },
        orderBy: { firstName: 'asc' }
    });
    const employees = employeesRaw.filter(emp => isEmployeeActiveInMonth(emp, monthStartKey, timeZone));

    // Fetch Attendance
    const attendanceLogs = await prisma.attendance.findMany({
        where: {
            date: { gte: startDate, lte: endDate },
            employeeId: { in: employees.map(e => e.id) }
        }
    });

    // Fetch Approved Leaves
    const leaveRequests = await prisma.leaveRequest.findMany({
        where: {
            status: 'approved',
            employeeId: { in: employees.map(e => e.id) },
            OR: [
                { startDate: { gte: startDate, lte: endDate } },
                { endDate: { gte: startDate, lte: endDate } },
                { startDate: { lte: startDate }, endDate: { gte: endDate } }
            ]
        },
        include: { leaveType: true }
    });

    // Fetch Holidays
    const holidays = await prisma.holiday.findMany({
        where: {
            date: { gte: startDate, lte: endDate },
            OR: [
                { companyId },
                { companyId: null }
            ]
        }
    });

    // Construct Matrix
    const musterRoll: any = {};

    // Initialize map with employees
    employees.forEach(emp => {
        musterRoll[emp.id] = {
            employee: emp,
            attendance: {}
        };
    });

    // Populate Attendance (date-only column → UTC calendar day)
    attendanceLogs.forEach(log => {
        const day = log.date.getUTCDate();
        if (musterRoll[log.employeeId]) {
            musterRoll[log.employeeId].attendance[day] = {
                status: log.status,
                checkIn: log.checkIn,
                checkOut: log.checkOut,
                isLate: log.status === 'late',
                isHalfDay: log.status === 'half-day'
            };
        }
    });

    // Overlay Leaves (status precedence: present/late/half-day nahi badalte,
    // sirf annotation; leave absent ko replace karti hai)
    leaveRequests.forEach(leave => {
        // Leave timestamps ko company-TZ date keys me convert karke iterate karo.
        let currKey = getDateKeyInTimezone(new Date(leave.startDate), timeZone);
        const endKey = getDateKeyInTimezone(new Date(leave.endDate), timeZone);
        if (currKey < monthStartKey) currKey = monthStartKey;
        const lastKey = endKey > monthEndKey ? monthEndKey : endKey;

        while (currKey <= lastKey) {
            const day = Number(currKey.slice(8, 10));
            const empData = musterRoll[leave.employeeId];

            if (empData) {
                const existing = empData.attendance[day];
                if (existing && cellPriority(existing) >= 4) {
                    existing.onLeaveButPresent = true;
                    existing.leaveType = leave.leaveType.name;
                    existing.durationType = leave.durationType;
                } else if (!existing || cellPriority(existing) < 3) {
                    empData.attendance[day] = {
                        status: 'leave',
                        leaveType: leave.leaveType.name,
                        isLeave: true,
                        isPaid: leave.leaveType.isPaid,
                        durationType: leave.durationType
                    };
                }
            }
            currKey = addDaysToDateKey(currKey, 1);
        }
    });

    // Overlay Holidays (sirf khaali cell par — manual absent/present overwrite nahi)
    holidays.forEach(holiday => {
        const day = holiday.date.getUTCDate();
        Object.values(musterRoll).forEach((row: any) => {
            const existing = row.attendance[day];
            if (!existing || cellPriority(existing) < 1) {
                row.attendance[day] = {
                    status: 'holiday',
                    holidayName: holiday.name,
                    isHoliday: true
                };
            }
        });
    });

    return {
        meta: {
            month: input.month,
            year: input.year,
            daysInMonth: lastDay,
            offDays: input.offDays || ""
        },
        matrix: Object.values(musterRoll),
        holidays
    };
}

const WEEKDAY_NAMES = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];

/** Company.offDays "Saturday, Sunday" → ['saturday','sunday']; blank → koi off day nahi (muster meta jaisa). */
export function parseMusterOffDays(offDays?: string | null): string[] {
    if (!offDays || !offDays.trim()) return [];
    return offDays.split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
}

// Matrix status → register cell code (spec §3.3).
const REGISTER_STATUS_CODES: Record<string, string> = {
    present: 'P',
    late: 'L',
    'half-day': 'HD',
    leave: 'OL',
    holiday: 'H',
    absent: 'A',
};

const LEAVE_HALF_DURATIONS = new Set(['half', 'first_half', 'second_half']);

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

export interface AttendanceRegisterCsv {
    headers: string[];
    rows: CsvCell[][];
}

/**
 * Muster matrix → attendance register CSV (spec §3.3): per-day codes + summary counts.
 * Summary sirf days 1..min(N, aaj) tak ginta hai (future days count nahi hote);
 * `now` tests ke liye injectable hai.
 */
export function buildAttendanceRegisterCsv(
    muster: MusterResult,
    options: { timeZone?: string; now?: Date } = {}
): AttendanceRegisterCsv {
    const timeZone = options.timeZone || DEFAULT_TIMEZONE;
    const now = options.now || new Date();
    const year = Number(muster.meta.year);
    const month = Number(muster.meta.month);
    const daysInMonth = muster.meta.daysInMonth;
    const offDaySet = new Set(parseMusterOffDays(muster.meta.offDays));

    // Aaj (company TZ) ke hisaab se summary window.
    const todayKey = getDateKeyInTimezone(now, timeZone);
    const [todayYear, todayMonth, todayDay] = todayKey.split('-').map(Number);
    let countedDays = daysInMonth;
    if (todayYear < year || (todayYear === year && todayMonth < month)) countedDays = 0;
    else if (todayYear === year && todayMonth === month) countedDays = Math.min(daysInMonth, todayDay);

    const headers: string[] = [
        'Employee ID',
        'Employee Name',
        'Department',
        ...Array.from({ length: daysInMonth }, (_, i) => String(i + 1)),
        'Present',
        'Half Days',
        'Paid Leave',
        'Unpaid Leave',
        'Holidays',
        'Week Offs',
        'Absent',
        'Paid Days',
    ];

    // Day-of-week calendar date se aata hai (UTC par bhi same), TZ se independent.
    const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();

    const rows: CsvCell[][] = muster.matrix.map((row) => {
        const codes: string[] = [];
        let present = 0;
        let halfDays = 0;
        let paidLeave = 0;
        let unpaidLeave = 0;
        let holidays = 0;
        let weekOffs = 0;
        let absent = 0;

        for (let day = 1; day <= daysInMonth; day++) {
            const cell = row.attendance[day];
            const weekday = (firstWeekday + day - 1) % 7;

            let code: string;
            if (!cell) {
                code = offDaySet.has(WEEKDAY_NAMES[weekday]) ? 'WO' : '-';
            } else {
                code = REGISTER_STATUS_CODES[cell.status ?? ''] ?? (cell.status ? 'X' : '-');
            }
            codes.push(code);

            if (day > countedDays) continue;
            switch (code) {
                case 'P':
                case 'L': present++; break;
                case 'HD': halfDays++; break;
                case 'H': holidays++; break;
                case 'WO': weekOffs++; break;
                case 'A': absent++; break;
                case 'OL': {
                    const amount = LEAVE_HALF_DURATIONS.has(String(cell?.durationType ?? '')) ? 0.5 : 1;
                    if (cell?.isPaid) paidLeave += amount;
                    else unpaidLeave += amount;
                    break;
                }
                default: break;
            }
        }

        const paidDays = round2(present + 0.5 * halfDays + paidLeave + holidays + weekOffs);

        return [
            row.employee.employeeId,
            `${row.employee.firstName} ${row.employee.lastName}`.trim(),
            row.employee.department?.name ?? '',
            ...codes,
            present,
            halfDays,
            round2(paidLeave),
            round2(unpaidLeave),
            holidays,
            weekOffs,
            absent,
            paidDays,
        ];
    });

    return { headers, rows };
}

/** Register export filename: attendance-register_<YYYY-MM>.csv */
export const attendanceRegisterFilename = (month: number, year: number): string =>
    `attendance-register_${year}-${String(month).padStart(2, '0')}.csv`;
