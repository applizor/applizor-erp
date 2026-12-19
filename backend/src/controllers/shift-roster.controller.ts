import { Response } from 'express';
import fs from 'fs';
import path from 'path';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { RosterValidatorService, RosterAssignmentInput } from '../services/roster-validator.service';

// PM-5b: har handler par ShiftRoster permission + company scope. Non-global scope
// (manager) sirf apni department ya khud ke employees ka roster dekh/sakta hai -
// callerCanModifyProject jaisa hi manager-level guard.
const requireShiftRosterPermission = (req: AuthRequest, res: Response, action: 'read' | 'update'): boolean => {
    if (!req.user?.companyId) {
        res.status(400).json({ error: 'Company context missing' });
        return false;
    }
    if (!PermissionService.hasBasicPermission(req.user, 'ShiftRoster', action)) {
        res.status(403).json({ error: `Access denied: ShiftRoster ${action} permission required` });
        return false;
    }
    return true;
};

const getRosterScope = async (req: AuthRequest, action: 'read' | 'update') => {
    const scope: any = PermissionService.getPermissionScope(req.user, 'ShiftRoster', action);
    if (scope?.all) return { all: true as const, employee: null };

    const employee = req.user?.id
        ? await prisma.employee.findUnique({
            where: { userId: req.user.id },
            select: { id: true, departmentId: true }
        })
        : null;
    return { all: false as const, employee };
};

const employeeScopeWhere = (
    companyId: string,
    employee: { id: string; departmentId?: string | null }
) => ({
    companyId,
    OR: [
        { id: employee.id },
        ...(employee.departmentId ? [{ departmentId: employee.departmentId }] : []),
    ],
});

// ─────────────────────────────────────────────────────────────
// Helper: Parse uploaded CSV file into an array of row objects
// Supports both comma and semicolon delimiters.
// Expected columns (case-insensitive, order-independent):
//   employeeId OR email, shiftId OR shiftName OR shiftCode, date (YYYY-MM-DD)
// ─────────────────────────────────────────────────────────────
function parseCSV(filePath: string): Record<string, string>[] {
    // BOM strip: template download BOM-prefixed CSV deta hai; re-upload par
    // pehla header warna "\uFEFFemployeeid" ban jata.
    const content = fs.readFileSync(filePath, 'utf-8').replace(/^\uFEFF/, '');
    const lines = content.split(/\r?\n/).map(l => l.trim()).filter(Boolean);

    if (lines.length < 2) return [];

    const delimiter = lines[0].includes(';') ? ';' : ',';
    const headers = lines[0].split(delimiter).map(h => h.trim().toLowerCase().replace(/\s+/g, ''));

    return lines.slice(1).map(line => {
        const values = line.split(delimiter).map(v => v.trim());
        const row: Record<string, string> = {};
        headers.forEach((header, i) => {
            row[header] = values[i] ?? '';
        });
        return row;
    }).filter(row => Object.values(row).some(v => v !== ''));
}

// ─────────────────────────────────────────────────────────────
// GET /api/shift-rosters  – Fetch roster for a date range
// ─────────────────────────────────────────────────────────────
export const getRoster = async (req: AuthRequest, res: Response) => {
    try {
        if (!requireShiftRosterPermission(req, res, 'read')) return;

        const companyId = req.user.companyId;
        const { startDate, endDate, departmentId } = req.query;
        if (!startDate || !endDate) {
            return res.status(400).json({ error: 'startDate and endDate are required' });
        }
        const start = new Date(`${startDate}T00:00:00`);
        const end   = new Date(`${endDate}T00:00:00`);
        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            return res.status(400).json({ error: 'Invalid startDate/endDate' });
        }

        const scope = await getRosterScope(req, 'read');
        let employeeWhere: any = { companyId };
        if (!scope.all) {
            if (!scope.employee) {
                return res.status(403).json({ error: 'Access denied: employee profile required for scoped roster access' });
            }
            employeeWhere = employeeScopeWhere(companyId, scope.employee);
        } else if (departmentId && departmentId !== 'all') {
            employeeWhere.departmentId = departmentId as string;
        }

        const where: any = {
            date: { gte: start, lte: end },
            employee: employeeWhere
        };

        // 1. Assigned Shifts
        const roster = await prisma.shiftRoster.findMany({
            where,
            include: {
                employee: { select: { firstName: true, lastName: true, employeeId: true } },
                shift: true
            }
        });

        // 2. Approved Leaves overlapping the range (company/scope ke andar)
        const leaves = await prisma.leaveRequest.findMany({
            where: {
                status: 'approved',
                employee: employeeWhere,
                OR: [
                    { startDate: { gte: start, lte: end } },
                    { endDate:   { gte: start, lte: end } },
                    { startDate: { lte: start }, endDate: { gte: end } }
                ]
            },
            include: {
                employee:  { select: { firstName: true, lastName: true, employeeId: true } },
                leaveType: true
            }
        });

        // 3. Build virtual "leave" entries for cells with no shift assigned
        const leaveEntries: any[] = [];
        for (const leave of leaves) {
            let curr = new Date(leave.startDate);
            const lEnd = new Date(leave.endDate);

            while (curr <= lEnd) {
                if (curr >= start && curr <= end) {
                    const existingShift = roster.find(
                        r => r.employeeId === leave.employeeId &&
                             r.date.toDateString() === curr.toDateString()
                    );
                    if (!existingShift) {
                        leaveEntries.push({
                            id: `leave-${leave.id}-${curr.getTime()}`,
                            employeeId: leave.employeeId,
                            date: new Date(curr),
                            shift: {
                                name: `Leave: ${leave.leaveType.name}`,
                                startTime: '-',
                                endTime: '-',
                                color: 'red'
                            },
                            employee: leave.employee,
                            isLeave: true,
                            durationType: leave.durationType
                        });
                    } else {
                        (existingShift as any).isLeave    = true;
                        (existingShift as any).leaveType  = leave.leaveType.name;
                        (existingShift as any).durationType = leave.durationType;
                    }
                }
                curr.setDate(curr.getDate() + 1);
            }
        }

        res.json([...roster, ...leaveEntries]);
    } catch (error) {
        console.error('Get roster error:', error);
        res.status(500).json({ error: 'Failed to fetch roster' });
    }
};

// ─────────────────────────────────────────────────────────────
// POST /api/shift-rosters/batch  – Batch assign shifts
// Now uses RosterValidatorService for partial processing:
//   Valid rows → upserted into DB.
//   Invalid rows → returned as warnings (not a hard failure).
// ─────────────────────────────────────────────────────────────
export const updateRoster = async (req: AuthRequest, res: Response) => {
    try {
        if (!requireShiftRosterPermission(req, res, 'update')) return;

        const { assignments } = req.body; // [{ employeeId, shiftId, date }]

        if (!Array.isArray(assignments)) {
            return res.status(400).json({ error: 'Assignments must be an array' });
        }
        if (assignments.some((a: any) => !a || typeof a.employeeId !== 'string' || !a.employeeId)) {
            return res.status(400).json({ error: 'Each assignment needs an employeeId' });
        }

        const companyId = req.user.companyId;

        // Multitenancy: verify all employees belong to this company
        const employeeIds = Array.from(new Set(assignments.map((a: any) => a.employeeId)));
        const validEmpCount = await prisma.employee.count({
            where: { id: { in: employeeIds as string[] }, companyId }
        });
        if (validEmpCount !== employeeIds.length) {
            return res.status(404).json({ error: 'One or more employees do not belong to your organisation.' });
        }

        // Manager guard: non-global scope sirf apni department/self ke employees manage karta hai.
        const managerScope = await getRosterScope(req, 'update');
        if (!managerScope.all) {
            if (!managerScope.employee) {
                return res.status(403).json({ error: 'Access denied: employee profile required for scoped roster access' });
            }
            const scopedEmpCount = await prisma.employee.count({
                where: { id: { in: employeeIds as string[] }, ...employeeScopeWhere(companyId, managerScope.employee) }
            });
            if (scopedEmpCount !== employeeIds.length) {
                return res.status(403).json({ error: 'You can only manage roster for your own department.' });
            }
        }

        // Multitenancy: verify all shifts belong to this company
        const shiftIds = Array.from(new Set(
            assignments.filter((a: any) => a.shiftId).map((a: any) => a.shiftId)
        ));
        if (shiftIds.length > 0) {
            const validShiftCount = await prisma.shift.count({
                where: { id: { in: shiftIds as string[] }, companyId }
            });
            if (validShiftCount !== shiftIds.length) {
                return res.status(404).json({ error: 'One or more shifts do not belong to your organisation.' });
            }
        }

        // Run Conflict Engine (partial processing: valid rows only)
        const { validAssignments, warnings } = await RosterValidatorService.validateAssignments(
            companyId,
            assignments as RosterAssignmentInput[]
        );

        // Persist valid assignments
        const operations = validAssignments.map((ass) => {
            const date = new Date(ass.date);
            if (!ass.shiftId) {
                return prisma.shiftRoster.deleteMany({ where: { employeeId: ass.employeeId, date } });
            }
            return prisma.shiftRoster.upsert({
                where:  { employeeId_date: { employeeId: ass.employeeId, date } },
                update: { shiftId: ass.shiftId },
                create: { employeeId: ass.employeeId, shiftId: ass.shiftId, date }
            });
        });

        if (operations.length > 0) {
            await prisma.$transaction(operations);
        }

        res.json({
            success:   true,
            saved:     validAssignments.length,
            skipped:   warnings.length,
            warnings
        });
    } catch (error: any) {
        console.error('Update roster error:', error);
        res.status(500).json({ error: 'Failed to update roster', details: error.message });
    }
};

// ─────────────────────────────────────────────────────────────
// POST /api/shift-rosters/upload  – Bulk CSV Roster Upload
//
// CSV format (headers are case-insensitive):
//   employeeid OR email | shiftid OR shiftname OR shiftcode | date
//
// Example CSV:
//   employeeId,shiftName,date
//   EMP-0001,Morning Shift,2026-07-07
//   hr@company.com,Night Shift,2026-07-08
//
// Returns a detailed execution report.
// ─────────────────────────────────────────────────────────────
export const uploadRosterCSV = async (req: AuthRequest, res: Response) => {
    const filePath = (req as any).file?.path;

    try {
        if (!requireShiftRosterPermission(req, res, 'update')) return;

        if (!filePath) {
            return res.status(400).json({ error: 'No CSV file uploaded. Use field name "file".' });
        }

        const companyId = req.user.companyId;
        const managerScope = await getRosterScope(req, 'update');
        let employeeWhere: any = { companyId };
        if (!managerScope.all) {
            if (!managerScope.employee) {
                return res.status(403).json({ error: 'Access denied: employee profile required for scoped roster access' });
            }
            employeeWhere = employeeScopeWhere(companyId, managerScope.employee);
        }

        const rows = parseCSV(filePath);

        if (rows.length === 0) {
            return res.status(400).json({ error: 'CSV file is empty or has no valid data rows.' });
        }

        // ── Resolve employees (by employeeId code or email) ──────────────────
        const employees = await prisma.employee.findMany({
            where: employeeWhere,
            select: { id: true, employeeId: true, user: { select: { email: true } } }
        });
        const empByCode  = new Map(employees.map(e => [e.employeeId?.toLowerCase(), e.id]));
        const empByEmail = new Map(employees.map(e => [e.user?.email?.toLowerCase(), e.id]));

        // ── Resolve shifts (by id, name, or code) ────────────────────────────
        const shifts = await prisma.shift.findMany({
            where: { companyId },
            select: { id: true, name: true }
        });
        const shiftById   = new Map(shifts.map(s => [s.id.toLowerCase(), s.id]));
        const shiftByName = new Map(shifts.map(s => [s.name.toLowerCase(), s.id]));

        // ── Parse and resolve each CSV row ───────────────────────────────────
        const parseWarnings: Array<{ row: number; error: string }> = [];
        const resolved: RosterAssignmentInput[] = [];

        rows.forEach((row, i) => {
            const rowNum = i + 2; // +2 because row 1 is header

            // Resolve Employee ID
            const rawEmp = (row['employeeid'] || row['email'] || '').toLowerCase().trim();
            let employeeId = empByCode.get(rawEmp) ?? empByEmail.get(rawEmp);
            if (!employeeId) {
                parseWarnings.push({ row: rowNum, error: `Employee not found: "${rawEmp}"` });
                return;
            }

            // Resolve Shift ID
            const rawShift = (row['shiftid'] || row['shiftname'] || row['shiftcode'] || '').toLowerCase().trim();
            let shiftId: string | null = null;
            if (rawShift && rawShift !== 'off' && rawShift !== '-') {
                shiftId = shiftById.get(rawShift) ?? shiftByName.get(rawShift) ?? null;
                if (!shiftId) {
                    parseWarnings.push({ row: rowNum, error: `Shift not found: "${rawShift}"` });
                    return;
                }
            }

            // Validate Date format
            const date = (row['date'] || '').trim();
            if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
                parseWarnings.push({ row: rowNum, error: `Invalid date format "${date}". Expected YYYY-MM-DD.` });
                return;
            }

            resolved.push({ employeeId, shiftId, date });
        });

        // ── Run Conflict Engine ───────────────────────────────────────────────
        const { validAssignments, warnings: conflictWarnings } = await RosterValidatorService.validateAssignments(
            companyId,
            resolved
        );

        // ── Persist valid rows ────────────────────────────────────────────────
        const operations = validAssignments.map((ass) => {
            const date = new Date(ass.date);
            if (!ass.shiftId) {
                return prisma.shiftRoster.deleteMany({ where: { employeeId: ass.employeeId, date } });
            }
            return prisma.shiftRoster.upsert({
                where:  { employeeId_date: { employeeId: ass.employeeId, date } },
                update: { shiftId: ass.shiftId },
                create: { employeeId: ass.employeeId, shiftId: ass.shiftId, date }
            });
        });

        if (operations.length > 0) {
            await prisma.$transaction(operations);
        }

        // ── Cleanup temp file ─────────────────────────────────────────────────
        fs.unlinkSync(filePath);

        // ── Return execution report ───────────────────────────────────────────
        const allWarnings = [
            ...parseWarnings.map(w => ({ row: w.row, error: w.error })),
            ...conflictWarnings.map(w => ({ employeeId: w.employeeId, date: w.date, error: w.error }))
        ];

        res.json({
            success:    true,
            totalRows:  rows.length,
            imported:   validAssignments.length,
            skipped:    rows.length - validAssignments.length,
            warnings:   allWarnings
        });
    } catch (error: any) {
        // Ensure temp file is cleaned up even on error
        if (filePath && fs.existsSync(filePath)) fs.unlinkSync(filePath);
        console.error('Upload roster CSV error:', error);
        res.status(500).json({ error: 'Failed to process CSV upload', details: error.message });
    }
};

// ─────────────────────────────────────────────────────────────
// POST /api/shift-rosters/sync-prev  – Copy previous week's roster
// ─────────────────────────────────────────────────────────────
export const syncPreviousWeek = async (req: AuthRequest, res: Response) => {
    try {
        if (!requireShiftRosterPermission(req, res, 'update')) return;

        const { currentStartDate, currentEndDate } = req.body;
        const currentStart = new Date(`${currentStartDate}T00:00:00`);
        const currentEnd   = new Date(`${currentEndDate}T00:00:00`);

        const prevStart = new Date(currentStart);
        prevStart.setDate(prevStart.getDate() - 7);
        const prevEnd = new Date(currentEnd);
        prevEnd.setDate(prevEnd.getDate() - 7);

        const companyId = req.user.companyId;
        const managerScope = await getRosterScope(req, 'update');
        let employeeWhere: any = { companyId };
        if (!managerScope.all) {
            if (!managerScope.employee) {
                return res.status(403).json({ error: 'Access denied: employee profile required for scoped roster access' });
            }
            employeeWhere = employeeScopeWhere(companyId, managerScope.employee);
        }

        // Fetch previous week assignments (company + manager scope)
        const prevAssignments = await prisma.shiftRoster.findMany({
            where: {
                date: { gte: prevStart, lte: prevEnd },
                employee: employeeWhere
            }
        });

        if (prevAssignments.length === 0) {
            return res.json({ message: 'No assignments found in previous week to sync.' });
        }

        // Build RosterAssignmentInput for the current week
        const candidates: RosterAssignmentInput[] = prevAssignments.map(a => {
            const newDate = new Date(a.date);
            newDate.setDate(newDate.getDate() + 7);
            return {
                employeeId: a.employeeId,
                shiftId:    a.shiftId,
                date:       newDate.toISOString().split('T')[0]
            };
        });

        // Run Conflict Engine
        const { validAssignments, warnings } = await RosterValidatorService.validateAssignments(
            req.user.companyId,
            candidates
        );

        const operations = validAssignments.map(ass => {
            const date = new Date(ass.date);
            return prisma.shiftRoster.upsert({
                where:  { employeeId_date: { employeeId: ass.employeeId, date } },
                update: { shiftId: ass.shiftId! },
                create: { employeeId: ass.employeeId, shiftId: ass.shiftId!, date }
            });
        });

        if (operations.length > 0) {
            await prisma.$transaction(operations);
        }

        res.json({
            success:    true,
            syncedCount: validAssignments.length,
            skipped:    warnings.length,
            warnings
        });
    } catch (error: any) {
        console.error('Sync roster error:', error);
        res.status(500).json({ error: 'Failed to sync roster', details: error.message });
    }
};
