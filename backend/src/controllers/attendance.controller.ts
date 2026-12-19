import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { AttendanceSecurityService } from '../services/attendance-security.service';
import { logAction } from '../services/audit.service';
import {
    AttendanceRegisterError,
    attendanceRegisterFilename,
    buildAttendanceRegisterCsv,
    buildMusterMatrix,
    parseRegisterMonthYear,
    resolveAttendanceScopeFilter,
} from '../services/attendance-register.service';
import { sendCsv } from '../utils/report';
import {
    addDaysToDateKey,
    dateKeyToDateOnly,
    getDateKeyInTimezone,
    getDateOnlyInTimezone,
    zonedTimeToUtc,
    DEFAULT_TIMEZONE,
} from '../services/locale.service';

// Existing imports/tests ke liye re-export (implementation ab service me hai).
export { isEmployeeActiveInMonth } from '../services/attendance-register.service';

// HRMS: attendance day keys company timezone se bante hain (default Asia/Kolkata).
const companyTimezone = (company: any) => company?.timezone || DEFAULT_TIMEZONE;

// Manual marking me allowed statuses (frontend contract: present | absent | half-day | leave | late).
const ALLOWED_ATTENDANCE_STATUSES = ['present', 'absent', 'half-day', 'late', 'leave', 'on-leave', 'holiday'];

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

        // 3. Apply Scope Filters (shared helper: muster/register dono same set dekhte hain)
        const scopeFilter = resolveAttendanceScopeFilter(scope, currentEmpId);
        if (!scope.all) {
            if (!scopeFilter.allowed) {
                return res.json([]); // Block if no valid scope/conditions
            }
            where.OR = [{ employeeId: scopeFilter.employeeId }];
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
        // Matrix construction ab attendance-register.service me hai (D10-T6) - existing JSON
        // contract unchanged hai; wahi service register CSV export bhi feed karti hai.
        if (month && year) {
            try {
                const muster = await buildMusterMatrix({
                    companyId: req.user!.companyId,
                    month,
                    year,
                    departmentId: departmentId as string | undefined,
                    scopeEmployeeId: scopeFilter.employeeId,
                    timeZone,
                    offDays: companyConfig?.offDays,
                });
                return res.json(muster);
            } catch (error) {
                if (error instanceof AttendanceRegisterError) {
                    return res.status(error.statusCode).json({ error: error.message });
                }
                throw error;
            }
        }

        // Fallback catch-all
        return res.json([]);
    } catch (error) {
        console.error('Get all attendance error:', error);
        res.status(500).json({ error: 'Failed to fetch attendance records' });
    }
};

// Attendance register CSV export (D10-T6, spec §3.3) - muster matrix ka CSV form.
export const getAttendanceRegisterReport = async (req: AuthRequest, res: Response) => {
    try {
        // RBAC + scope (muster jaisa hi): koi scope nahi to 403.
        const scope = PermissionService.getPermissionScope(req.user, 'Attendance', 'read');
        if (!scope.all && !scope.owned && !scope.added) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { month, year, departmentId } = req.query;
        const period = parseRegisterMonthYear(month, year);

        const companyConfig = await prisma.company.findUnique({
            where: { id: req.user!.companyId },
            select: { timezone: true, offDays: true }
        });
        const timeZone = companyTimezone(companyConfig);

        const currentUserEmployee = await prisma.employee.findUnique({ where: { userId: req.user.id } });
        const scopeFilter = resolveAttendanceScopeFilter(scope, currentUserEmployee?.id);

        // Scope filter na ho (e.g. sirf 'added') to muster bhi empty set deta hai - CSV header-only.
        const muster = scopeFilter.allowed
            ? await buildMusterMatrix({
                  companyId: req.user!.companyId,
                  month,
                  year,
                  departmentId: typeof departmentId === 'string' ? departmentId : undefined,
                  scopeEmployeeId: scopeFilter.employeeId,
                  timeZone,
                  offDays: companyConfig?.offDays,
              })
            : {
                  meta: {
                      month,
                      year,
                      daysInMonth: new Date(Date.UTC(period.year, period.month, 0)).getUTCDate(),
                      offDays: companyConfig?.offDays || "",
                  },
                  matrix: [],
                  holidays: [],
              };

        const { headers, rows } = buildAttendanceRegisterCsv(muster, { timeZone });
        return sendCsv(res, {
            filename: attendanceRegisterFilename(period.month, period.year),
            headers,
            rows,
        });
    } catch (error) {
        if (error instanceof AttendanceRegisterError) {
            return res.status(error.statusCode).json({ error: error.message });
        }
        console.error('Attendance register report error:', error);
        return res.status(500).json({ error: 'Failed to generate attendance register report' });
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
