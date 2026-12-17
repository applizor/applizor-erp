import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { AttendanceSecurityService } from '../services/attendance-security.service';
import { logAction } from '../services/audit.service';
import {
    addDaysToDateKey,
    dateKeyToDateOnly,
    getDateKeyInTimezone,
    getDateOnlyInTimezone,
    zonedTimeToUtc,
    DEFAULT_TIMEZONE,
} from '../services/locale.service';

// HRMS: attendance day keys company timezone se bante hain (default Asia/Kolkata).
const companyTimezone = (company: any) => company?.timezone || DEFAULT_TIMEZONE;

// Manual marking me allowed statuses (frontend contract: present | absent | half-day | leave | late).
const ALLOWED_ATTENDANCE_STATUSES = ['present', 'absent', 'half-day', 'late', 'leave', 'on-leave', 'holiday'];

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
 * Client coordinates ko safe parse karta hai: dono present, finite aur valid range.
 * null = missing ya invalid (caller decide karta hai 400 dena hai ya skip).
 */
function parseCoordinates(latitude: any, longitude: any): { lat: number; lon: number } | null {
    if (latitude === undefined || latitude === null || longitude === undefined || longitude === null) return null;
    const lat = Number(latitude);
    const lon = Number(longitude);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) return null;
    if (lat < -90 || lat > 90 || lon < -180 || lon > 180) return null;
    return { lat, lon };
}

function hasRawCoordinates(latitude: any, longitude: any): boolean {
    return latitude !== undefined && latitude !== null && longitude !== undefined && longitude !== null;
}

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

// Helper to calculate distance
function getDistanceFromLatLonInM(lat1: number, lon1: number, lat2: number, lon2: number) {
    var R = 6371 * 1000; // Radius of the earth in m
    var dLat = deg2rad(lat2 - lat1);
    var dLon = deg2rad(lon2 - lon1);
    var a =
        Math.sin(dLat / 2) * Math.sin(dLat / 2) +
        Math.cos(deg2rad(lat1)) * Math.cos(deg2rad(lat2)) *
        Math.sin(dLon / 2) * Math.sin(dLon / 2)
        ;
    var c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
    var d = R * c; // Distance in m
    return d;
}

function deg2rad(deg: number) {
    return deg * (Math.PI / 180);
}

// Check-in (Create a new attendance record)
export const checkIn = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        const { latitude, longitude, isMocked, accuracy } = req.body;
        const clientIp = req.ip || req.headers['x-forwarded-for'];

        if (!userId) {
            return res.status(401).json({ error: 'User not authenticated' });
        }

        if (!PermissionService.hasBasicPermission(req.user, 'Attendance', 'create')) {
            return res.status(403).json({ error: 'Access denied: No permission to check-in' });
        }

        const employee = await prisma.employee.findUnique({
            where: { userId },
            include: {
                company: true,
                shift: true
            }
        });

        if (!employee) {
            return res.status(404).json({ error: 'Employee record not found for this user' });
        }

        const timeZone = companyTimezone(employee.company);
        const coords = parseCoordinates(latitude, longitude);
        const officeConfigured = employee.company.latitude != null && employee.company.longitude != null;

        // GPS omission bypass fix: invalid coords always 400; office configured ho to coords mandatory.
        if (hasRawCoordinates(latitude, longitude) && !coords) {
            return res.status(400).json({ error: 'Invalid location coordinates' });
        }
        if (officeConfigured && !coords) {
            return res.status(400).json({ error: 'Location (latitude, longitude) is required for attendance punch' });
        }

        // ── GPS Spoofing & Security Checks ──
        const metaCheck = AttendanceSecurityService.verifyClientMetadata(isMocked, accuracy);
        if (!metaCheck.isSecure) {
            return res.status(403).json({ error: metaCheck.reason });
        }

        if (coords) {
            const travelCheck = await AttendanceSecurityService.checkImpossibleTravel(employee.id, coords.lat, coords.lon);
            if (!travelCheck.isSecure) {
                return res.status(403).json({ error: travelCheck.reason });
            }

            const ipCheck = await AttendanceSecurityService.verifyIpLocationProximity(clientIp as string, coords.lat, coords.lon);
            if (!ipCheck.isSecure) {
                return res.status(403).json({ error: ipCheck.reason });
            }
        }

        const now = new Date();
        const today = getDateOnlyInTimezone(now, timeZone);

        // Find the LATEST attendance entry for today
        const latestAttendance = await prisma.attendance.findFirst({
            where: {
                employeeId: employee.id,
                date: today
            },
            orderBy: { createdAt: 'desc' }
        });

        // If latest exists and has NO checkOut, user is already checked in.
        if (latestAttendance && !latestAttendance.checkOut) {
            return res.status(409).json({
                error: 'You are already checked in. Please check out first.',
                attendance: latestAttendance
            });
        }

        // Prepare new record
        let status = 'present';
        let notes = '';

        // Only calculate "Late" if this is the FIRST record of the day
        if (!latestAttendance && employee.shift) {
            const [hours, minutes] = employee.shift.startTime.split(':').map(Number);
            // Shift start company timezone me (server-local nahi).
            const shiftStart = zonedTimeToUtc(getDateKeyInTimezone(now, timeZone), hours, minutes, timeZone);

            const gracePeriodMinutes = 15;
            const lateThreshold = new Date(shiftStart.getTime() + gracePeriodMinutes * 60000);

            if (now > lateThreshold) {
                status = 'late';
                const diffMinutes = Math.floor((now.getTime() - shiftStart.getTime()) / 60000);
                notes = `Late by ${diffMinutes} mins`;
            }
        }

        // IP allowlist enforcement (PM-5b): allowlist set ho to client IP match zaroori.
        // Empty/missing list = allow. x-forwarded-for proxy chain ke candidates check hote hain.
        const allowedIPsRaw = (employee.company as any).allowedIPs;
        if (allowedIPsRaw) {
            const normalizeIp = (value: string) => value.trim().replace(/^::ffff:/i, '');
            const allowed = String(allowedIPsRaw)
                .split(',')
                .map(normalizeIp)
                .filter(Boolean);

            if (allowed.length > 0) {
                const candidates = String(clientIp || '')
                    .split(',')
                    .map(normalizeIp)
                    .filter(Boolean);
                if (!candidates.some(candidate => allowed.includes(candidate))) {
                    return res.status(403).json({ error: 'Invalid IP Address' });
                }
            }
        }

        if (officeConfigured && coords) {
            const distance = getDistanceFromLatLonInM(
                employee.company.latitude as number,
                employee.company.longitude as number,
                coords.lat,
                coords.lon
            );
            if (distance > (employee.company.radius || 100)) {
                return res.status(403).json({
                    error: `You are too far from office location (${Math.round(distance)}m). Max allowed: ${employee.company.radius}m`
                });
            }
        }

        // Check if already checked in today
        const existingAttendance = await prisma.attendance.findUnique({
            where: {
                employeeId_date: {
                    employeeId: employee.id,
                    date: today
                }
            }
        });

        if (existingAttendance) {
            // Duplicate punch: stale 200 success nahi — conflict + existing record state.
            return res.status(409).json({
                error: 'Attendance already marked for today',
                attendance: existingAttendance
            });
        }

        // Concurrent duplicate punch: create par unique violation (P2002) → 409 + row state.
        let attendance;
        try {
            attendance = await prisma.attendance.create({
                data: {
                    employeeId: employee.id,
                    date: today,
                    checkIn: new Date(),
                    status,
                    notes: notes || undefined,
                    ipAddress: clientIp as string,
                    location: coords ? `${coords.lat},${coords.lon}` : undefined
                }
            });
        } catch (createError: any) {
            if (createError?.code === 'P2002') {
                const existing = await prisma.attendance.findUnique({
                    where: { employeeId_date: { employeeId: employee.id, date: today } }
                });
                return res.status(409).json({
                    error: 'Attendance already marked for today',
                    attendance: existing
                });
            }
            throw createError;
        }

        res.status(201).json(attendance);
    } catch (error) {
        console.error('Check-in error:', error);
        res.status(500).json({ error: 'Failed to check-in' });
    }
};

// Check-out (Update the LATEST open attendance record)
export const checkOut = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        const { latitude, longitude, isMocked, accuracy } = req.body;
        const clientIp = req.ip || req.headers['x-forwarded-for'];

        if (!userId) {
            return res.status(401).json({ error: 'User not authenticated' });
        }

        if (!PermissionService.hasBasicPermission(req.user, 'Attendance', 'update')) {
            return res.status(403).json({ error: 'Access denied: No permission to check-out' });
        }

        const employee = await prisma.employee.findUnique({
            where: { userId },
            include: { company: true, shift: true }
        });

        if (!employee) {
            return res.status(404).json({ error: 'Employee record not found for this user' });
        }

        const timeZone = companyTimezone(employee.company);
        const coords = parseCoordinates(latitude, longitude);
        const officeConfigured = employee.company.latitude != null && employee.company.longitude != null;

        // GPS omission bypass fix: invalid coords always 400; office configured ho to coords mandatory.
        if (hasRawCoordinates(latitude, longitude) && !coords) {
            return res.status(400).json({ error: 'Invalid location coordinates' });
        }
        if (officeConfigured && !coords) {
            return res.status(400).json({ error: 'Location (latitude, longitude) is required for attendance punch' });
        }

        // ── GPS Spoofing & Security Checks ──
        const metaCheck = AttendanceSecurityService.verifyClientMetadata(isMocked, accuracy);
        if (!metaCheck.isSecure) {
            return res.status(403).json({ error: metaCheck.reason });
        }

        if (coords) {
            const travelCheck = await AttendanceSecurityService.checkImpossibleTravel(employee.id, coords.lat, coords.lon);
            if (!travelCheck.isSecure) {
                return res.status(403).json({ error: travelCheck.reason });
            }

            const ipCheck = await AttendanceSecurityService.verifyIpLocationProximity(clientIp as string, coords.lat, coords.lon);
            if (!ipCheck.isSecure) {
                return res.status(403).json({ error: ipCheck.reason });
            }
        }

        const now = new Date();
        const today = getDateOnlyInTimezone(now, timeZone);

        const todayKey = getDateKeyInTimezone(now, timeZone);

        // Aaj ka latest record
        const todayAttendance = await prisma.attendance.findFirst({
            where: {
                employeeId: employee.id,
                date: today
            },
            orderBy: { createdAt: 'desc' }
        });

        let targetAttendance = todayAttendance && !todayAttendance.checkOut ? todayAttendance : null;

        // Night shift (endTime < startTime): checkout agle din ho to pichhle din ka
        // open record shift span ke andar dhoondho.
        if (!targetAttendance && employee.shift && employee.shift.endTime < employee.shift.startTime) {
            const [startH, startM] = employee.shift.startTime.split(':').map(Number);
            const [endH, endM] = employee.shift.endTime.split(':').map(Number);
            const yesterdayKey = addDaysToDateKey(todayKey, -1);
            const shiftStart = zonedTimeToUtc(yesterdayKey, startH, startM, timeZone);
            const shiftEnd = zonedTimeToUtc(todayKey, endH, endM, timeZone);

            if (now >= shiftStart && now <= shiftEnd) {
                const previousOpen = await prisma.attendance.findFirst({
                    where: {
                        employeeId: employee.id,
                        date: dateKeyToDateOnly(yesterdayKey),
                        checkOut: null
                    },
                    orderBy: { createdAt: 'desc' }
                });
                if (previousOpen) targetAttendance = previousOpen;
            }
        }

        if (!targetAttendance) {
            if (todayAttendance?.checkOut) {
                return res.status(400).json({ error: 'You are already checked out. Please check in again to start a new session.' });
            }
            return res.status(404).json({ error: 'No attendance record found for today. Please check-in first.' });
        }

        // Check Geofence distance on checkout if office location is set
        if (officeConfigured && coords) {
            const distance = getDistanceFromLatLonInM(
                employee.company.latitude as number,
                employee.company.longitude as number,
                coords.lat,
                coords.lon
            );
            if (distance > (employee.company.radius || 100)) {
                return res.status(403).json({
                    error: `You are too far from office location (${Math.round(distance)}m) to check out. Max allowed: ${employee.company.radius}m`
                });
            }
        }

        // Calculate Overtime
        let notes = targetAttendance.notes || '';
        if (employee.shift) {
            const [hours, minutes] = employee.shift.endTime.split(':').map(Number);
            const shiftEnd = zonedTimeToUtc(todayKey, hours, minutes, timeZone);

            if (now > shiftEnd) {
                const diffMs = now.getTime() - shiftEnd.getTime();
                if (diffMs > 30 * 60000) {
                    // Overtime handling
                }
            }
        }

        const updatedAttendance = await prisma.attendance.update({
            where: { id: targetAttendance.id },
            data: {
                checkOut: new Date(),
                notes: notes || undefined
            }
        });

        res.json(updatedAttendance);
    } catch (error) {
        console.error('Check-out error:', error);
        res.status(500).json({ error: 'Failed to check-out' });
    }
};

// Get all attendance records (Admin - Standard List or Muster Roll)
export const getAllAttendance = async (req: AuthRequest, res: Response) => {
    try {
        const { date, month, year, departmentId, employeeName } = req.query;

        // --- PERMISSION & SCOPE ---
        // 1. Get current User's Employee ID for 'Owned' scope
        const currentUserEmployee = await prisma.employee.findUnique({ where: { userId: req.user.id } });
        const currentEmpId = currentUserEmployee?.id;

        // 2. Determine Scope
        const scope = PermissionService.getPermissionScope(req.user, 'Attendance', 'read');

        if (!scope.all && !scope.owned && !scope.added) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Date-only columns (Attendance.date / Holiday.date) ke liye company timezone
        // ek hi jagah resolve hota hai (default Asia/Kolkata).
        const companyConfig = await prisma.company.findUnique({
            where: { id: req.user!.companyId },
            select: { timezone: true, offDays: true }
        });
        const timeZone = companyTimezone(companyConfig);

        const where: any = {};

        // 3. Apply Scope FIlters
        if (!scope.all) {
            const orConditions: any[] = [];
            if (scope.owned && currentEmpId) {
                orConditions.push({ employeeId: currentEmpId });
            }
            if (scope.added) {
                // Attendance doesn't store 'createdById' usually, it's system generated or by employee.
                // So 'Added' scope might fall back to "Employees I added".
                // Let's Find Employees created by Me, then filter Attendance by those EmployeeIds.
                // Logic: Attendance.employee.createdById = me.
                // This is complex for a simple query.
                // Let's Skip complex 'Added' logic for Attendance unless requested.
                // Usually Managers just want to see their team? Team logic is usually Department based.
                // For now, if "Added", let's assume we want to see "My Hires" attendance? Rare.
                // Let's stick to Owned or All for Attendance typically. 
                // If User has 'Both' or 'All', they see more.
            }

            if (orConditions.length > 0) {
                where.OR = orConditions;
            } else {
                return res.json([]); // Block if no valid scope/conditions
            }
        }

        // If specific date (List View) — @db.Date column, UTC-midnight calendar date.
        if (date) {
            const dateStr = String(date);
            const searchDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
                ? dateKeyToDateOnly(dateStr.slice(0, 10))
                : getDateOnlyInTimezone(new Date(dateStr), timeZone);
            if (isNaN(searchDate.getTime())) {
                return res.status(400).json({ error: 'Invalid date' });
            }
            where.date = searchDate;
        }

        // Employee filter
        if (employeeName) {
            where.employee = {
                OR: [
                    { firstName: { contains: employeeName as string, mode: 'insensitive' } },
                    { lastName: { contains: employeeName as string, mode: 'insensitive' } }
                ]
            };
        }

        // Department filter
        if (departmentId && departmentId !== 'all') {
            where.employee = {
                ...where.employee,
                departmentId: departmentId as string
            };
        }

        // Mode 1: Daily List View (Legacy/Simple)
        if (date) {
            const page = req.query.page ? parseInt(req.query.page as string) : 1;
            const limit = req.query.limit ? Math.min(100, parseInt(req.query.limit as string)) : 20;
            const skip = (page - 1) * limit;

            const [attendance, totalCount] = await Promise.all([
                prisma.attendance.findMany({
                    where,
                    include: {
                        employee: {
                            select: {
                                firstName: true,
                                lastName: true,
                                employeeId: true,
                                department: { select: { name: true } }
                            }
                        }
                    },
                    orderBy: { date: 'desc' },
                    take: limit,
                    skip
                }),
                prisma.attendance.count({ where })
            ]);

            return res.json({
                data: attendance,
                pagination: {
                    total: totalCount,
                    page,
                    limit,
                    totalPages: Math.ceil(totalCount / limit)
                }
            });
        }

        // Mode 2: Month/Year Muster Roll (Matrix Data)
        if (month && year) {
            // NOTE: For Muster Roll, we need to fetch Employees FIRST, then their attendance.
            // The Scope Filter above `where` applies to Attendance directly.
            // If `where.employeeId` implies fetching specific employees, pass it to employee query.

            const m = parseInt(month as string);
            const y = parseInt(year as string);
            if (!Number.isInteger(m) || m < 1 || m > 12 || !Number.isInteger(y)) {
                return res.status(400).json({ error: 'Invalid month or year' });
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

            // 1. Fetch Employees (Apply Permission Scope HERE too?)
            // If I can only see my own attendance, I should only see Myself here.

            const companyId = req.user!.companyId;
            // Month ke dauraan kabhi active rahe employees: DB sirf joining window
            // filter karta hai, exit window JS me (ExitDetail fallback ke saath).
            const empWhere: any = {
                companyId,
                dateOfJoining: { lt: nextMonthStartInstant },
            };
            if (scope.owned && !scope.all && currentEmpId) {
                empWhere.id = currentEmpId;
            }
            // (Ignoring 'Added' for now as discussed)

            // Apply Filters from UI
            if (departmentId && departmentId !== 'all') {
                empWhere.departmentId = departmentId;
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

            // 2. Fetch Attendance
            const attendanceLogs = await prisma.attendance.findMany({
                where: {
                    date: { gte: startDate, lte: endDate },
                    employeeId: { in: employees.map(e => e.id) }
                }
            });

            // 3. Fetch Approved Leaves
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

            // 4. Fetch Holidays
            const holidays = await prisma.holiday.findMany({
                where: {
                    date: { gte: startDate, lte: endDate },
                    OR: [
                        { companyId },
                        { companyId: null }
                    ]
                }
            });

            // 5. Construct Matrix
            const musterRoll: any = {};
            const dateMap: Record<string, any> = {};

            // Initialize map with employees
            employees.forEach(emp => {
                musterRoll[emp.id] = {
                    employee: emp,
                    attendance: {}
                };
            });

            // Helper to fill data
            // We iterate day by day? Or just fill what we have? 
            // For efficiency, we just map the data we have and let Frontend fill gaps.
            // Actually, blending logic is better on Server for "Status Priority".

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

            return res.json({
                meta: {
                    month,
                    year,
                    daysInMonth: lastDay,
                    offDays: companyConfig?.offDays || ""
                },
                matrix: Object.values(musterRoll),
                holidays: holidays
            });
        }

        // Fallback catch-all
        return res.json([]);
    } catch (error) {
        console.error('Get all attendance error:', error);
        res.status(500).json({ error: 'Failed to fetch attendance records' });
    }
};

// Get my attendance history
export const getMyAttendance = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: 'User not authenticated' });
        }

        // "My" methods usually imply Owned permission or just base access to the app?
        // Let's require READ on Attendance at minimum (Owned/All).
        if (!PermissionService.hasBasicPermission(req.user, 'Attendance', 'read')) {
            // return res.status(403).json({ error: 'Access denied' });
            // Relaxed: Every employee should be able to see their own attendance?
            // Usually yes.
        }

        const employee = await prisma.employee.findUnique({
            where: { userId }
        });

        if (!employee) {
            return res.status(404).json({ error: 'Employee record not found for this user' });
        }

        const { month, year } = req.query;

        const where: any = {
            employeeId: employee.id
        };

        if (month && year) {
            // @db.Date column → UTC-midnight calendar range (server-local nahi).
            const startDate = new Date(Date.UTC(Number(year), Number(month) - 1, 1));
            const endDate = new Date(Date.UTC(Number(year), Number(month), 0));
            where.date = {
                gte: startDate,
                lte: endDate
            };
        }

        const attendance = await prisma.attendance.findMany({
            where,
            orderBy: { date: 'desc' }
        });

        res.json(attendance);
    } catch (error) {
        console.error('Get attendance error:', error);
        res.status(500).json({ error: 'Failed to fetch attendance records' });
    }
};

// Get today's status for me
export const getTodayStatus = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) {
            return res.status(401).json({ error: 'User not authenticated' });
        }
        // Self-status should be open to all authenticated employees ideally.

        const employee = await prisma.employee.findUnique({
            where: { userId },
            include: { company: true }
        });

        if (!employee) {
            return res.status(404).json({ error: 'Employee record not found for this user' });
        }

        const today = getDateOnlyInTimezone(new Date(), companyTimezone(employee.company));

        // Find LATEST record for today
        const attendance = await prisma.attendance.findFirst({
            where: {
                employeeId: employee.id,
                date: today
            },
            orderBy: { createdAt: 'desc' }
        });

        // Check status
        const hasRecord = !!attendance;
        const isCheckedIn = !!attendance && !attendance.checkOut;
        const isCheckedOut = !!attendance && !!attendance.checkOut;

        res.json({
            hasRecord,
            checkedIn: isCheckedIn,
            checkedOut: isCheckedOut,
            checkInTime: attendance?.checkIn || null,
            checkOutTime: attendance?.checkOut || null
        });

    } catch (error) {
        console.error('Get today status error:', error);
        res.status(500).json({ error: 'Failed to fetch status' });
    }
};
// Manual Attendance Marking (Single or Bulk)
export const manualMarkAttendance = async (req: AuthRequest, res: Response) => {
    try {
        const { assignments } = req.body; // Array of { employeeId, date, status, checkIn, checkOut, notes }

        if (!Array.isArray(assignments) || assignments.length === 0) {
            return res.status(400).json({ error: 'Assignments must be a non-empty array' });
        }

        if (!PermissionService.hasBasicPermission(req.user, 'Attendance', 'update')) {
            return res.status(403).json({ error: 'Access denied: No permission to mark attendance' });
        }

        const company = await prisma.company.findUnique({
            where: { id: req.user!.companyId },
            select: { timezone: true }
        });
        const timeZone = companyTimezone(company);

        // ── Validate every assignment BEFORE any write ──
        const validationErrors: string[] = [];
        const normalized: Array<{
            employeeId: string;
            date: Date;
            status: string;
            notes?: string;
            checkIn?: Date | null;
            checkOut?: Date | null;
        }> = [];

        assignments.forEach((ass: any, idx: number) => {
            if (!ass || typeof ass.employeeId !== 'string' || ass.employeeId.trim() === '') {
                validationErrors.push(`assignments[${idx}]: employeeId is required`);
                return;
            }
            const parsedDate = ass.date ? new Date(ass.date) : null;
            if (!parsedDate || isNaN(parsedDate.getTime())) {
                validationErrors.push(`assignments[${idx}]: a valid date is required`);
                return;
            }
            const status = ass.status || 'present';
            if (!ALLOWED_ATTENDANCE_STATUSES.includes(status)) {
                validationErrors.push(`assignments[${idx}]: invalid status '${status}'`);
                return;
            }

            let checkIn: Date | null | undefined;
            if ('checkIn' in ass) {
                checkIn = ass.checkIn ? new Date(ass.checkIn) : null;
                if (checkIn && isNaN(checkIn.getTime())) {
                    validationErrors.push(`assignments[${idx}]: invalid checkIn`);
                    return;
                }
            }
            let checkOut: Date | null | undefined;
            if ('checkOut' in ass) {
                checkOut = ass.checkOut ? new Date(ass.checkOut) : null;
                if (checkOut && isNaN(checkOut.getTime())) {
                    validationErrors.push(`assignments[${idx}]: invalid checkOut`);
                    return;
                }
            }

            normalized.push({
                employeeId: ass.employeeId,
                // IST/company-timezone day-start (server-local setHours nahi).
                date: getDateOnlyInTimezone(parsedDate, timeZone),
                status,
                notes: typeof ass.notes === 'string' ? ass.notes : undefined,
                checkIn,
                checkOut,
            });
        });

        if (validationErrors.length > 0) {
            return res.status(400).json({ error: 'Invalid assignments', details: validationErrors });
        }

        // ── Scope check: sirf caller ke permission scope ke employees ──
        const employeeIds = Array.from(new Set(normalized.map(ass => ass.employeeId)));
        const scopeFilter = await PermissionService.getScopedWhereClause(
            req.user, 'Attendance', 'update', 'Employee', 'createdById', 'userId'
        );
        const validCount = await prisma.employee.count({
            where: { AND: [{ id: { in: employeeIds } }, scopeFilter] }
        });

        if (validCount !== employeeIds.length) {
            return res.status(403).json({ error: 'Access denied: Unauthorized employee access' });
        }

        const operations = normalized.map(ass => {
            const updateData: any = {
                status: ass.status,
                notes: ass.notes,
            };
            if (ass.checkIn !== undefined) updateData.checkIn = ass.checkIn;
            if (ass.checkOut !== undefined) updateData.checkOut = ass.checkOut;

            const createData: any = {
                employeeId: ass.employeeId,
                date: ass.date,
                status: ass.status,
                notes: ass.notes,
                checkIn: ass.checkIn ?? null,
                checkOut: ass.checkOut ?? null,
            };

            return prisma.attendance.upsert({
                where: {
                    employeeId_date: {
                        employeeId: ass.employeeId,
                        date: ass.date
                    }
                },
                update: updateData,
                create: createData
            });
        });

        const results = await prisma.$transaction(operations);

        await logAction(req, {
            action: 'UPDATE',
            module: 'HRMS',
            entityType: 'Attendance',
            details: `Manual attendance marked for ${normalized.length} assignment(s)`,
            changes: normalized.map(ass => ({
                employeeId: ass.employeeId,
                date: ass.date,
                status: ass.status,
            })),
        });

        res.json(results);
    } catch (error) {
        console.error('Manual mark attendance error:', error);
        res.status(500).json({ error: 'Failed to mark attendance' });
    }
};

export const deleteAttendance = async (req: AuthRequest, res: Response) => {
    try {
        const { employeeId, date } = req.query;

        if (!employeeId || !date) {
            return res.status(400).json({ error: 'Missing employeeId or date' });
        }

        if (!PermissionService.hasBasicPermission(req.user, 'Attendance', 'update')) {
            return res.status(403).json({ error: 'Access denied: No permission to delete attendance' });
        }

        // Multitenancy check pehle (timezone bhi employee ki company se aata hai)
        const employee = await prisma.employee.findFirst({
            where: {
                id: employeeId as string,
                companyId: req.user.companyId
            },
            include: { company: { select: { timezone: true } } }
        });

        if (!employee) {
            return res.status(403).json({ error: 'Access denied: Unauthorized employee access' });
        }

        // @db.Date column → company-TZ calendar date (UTC-midnight).
        const dateStr = String(date);
        const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr.trim())
            ? dateKeyToDateOnly(dateStr.slice(0, 10))
            : getDateOnlyInTimezone(new Date(dateStr), companyTimezone(employee.company));
        if (isNaN(targetDate.getTime())) {
            return res.status(400).json({ error: 'Invalid date' });
        }

        await prisma.attendance.delete({
            where: {
                employeeId_date: {
                    employeeId: employeeId as string,
                    date: targetDate
                }
            }
        });

        res.json({ message: 'Attendance record deleted' });
    } catch (error: any) {
        console.error('Delete attendance error:', error);
        res.status(500).json({ error: 'Failed to delete attendance' });
    }
};
