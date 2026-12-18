import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { logAction } from '../services/audit.service';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service'; // Added this import
import { notifyLeaveRequested, notifyLeaveStatusUpdate } from '../services/email.service';
import { notifyUserEvent } from '../services/notification-preference.service';
import {
    seedLeaveBalance,
    computeLopByYear,
    chargeApprovedLeave,
    restoreApprovedLeave,
    isMonthlyAccrualType,
    roundLeaveDays,
} from '../services/leave-balance.service';
import {
    walkLeaveDays,
    toDateKey,
    normalizeWorkDays,
    isHalfDayType,
    LeaveDayError,
} from '../services/leave-day.service';

// --- Shared leave day/LOP helpers (apply, preview, approve, revert sab ek hi logic) ---

const parsePolicySettings = (leaveType: any): any => {
    if (typeof leaveType?.policySettings === 'object' && leaveType.policySettings) return leaveType.policySettings;
    if (typeof leaveType?.policySettings === 'string') {
        try { return JSON.parse(leaveType.policySettings); } catch { return {}; }
    }
    return {};
};

/** Ek leave ke liye day-walk context: holidays, roster, employee shift aur company offDays. */
const buildLeaveDayBase = async (db: any, params: {
    employee: any;
    companyId: string | null | undefined;
    leaveType: any;
    rangeStart: Date;
    rangeEnd: Date;
}) => {
    const { employee, companyId, leaveType, rangeStart, rangeEnd } = params;
    const policySettings = parsePolicySettings(leaveType);

    const [holidaysRaw, rosterRaw, shift, company] = await Promise.all([
        db.holiday.findMany({
            where: {
                date: { gte: rangeStart, lte: rangeEnd },
                isActive: true,
                OR: [{ companyId: companyId ?? null }, { companyId: null }],
            },
        }),
        db.shiftRoster.findMany({
            where: { employeeId: employee.id, date: { gte: rangeStart, lte: rangeEnd } },
            include: { shift: true },
        }),
        employee.shiftId ? db.shift.findUnique({ where: { id: employee.shiftId } }) : Promise.resolve(null),
        companyId ? db.company.findUnique({ where: { id: companyId }, select: { offDays: true } }) : Promise.resolve(null),
    ]);

    const rosterWorkDaysByDate = new Map<string, string[]>();
    for (const row of rosterRaw ?? []) {
        const workDays = normalizeWorkDays(row?.shift?.workDays);
        if (workDays) rosterWorkDaysByDate.set(toDateKey(new Date(row.date)), workDays);
    }

    return {
        sandwichRule: !!leaveType?.sandwichRule,
        includeNonWorkingDays: policySettings.includeNonWorkingDays === true,
        holidays: (holidaysRaw ?? []).map((h: any) => toDateKey(new Date(h.date))),
        rosterWorkDaysByDate,
        employeeShiftWorkDays: normalizeWorkDays(shift?.workDays),
        companyOffDays: company?.offDays ?? null,
    };
};

type LeaveDayBase = Awaited<ReturnType<typeof buildLeaveDayBase>>;

const walkForRequest = (base: LeaveDayBase, start: Date, end: Date, durationType?: string | null) =>
    walkLeaveDays({
        start,
        end,
        durationType,
        sandwichRule: base.sandwichRule,
        includeNonWorkingDays: base.includeNonWorkingDays,
        holidays: base.holidays,
        rosterWorkDaysByDate: base.rosterWorkDaysByDate,
        employeeShiftWorkDays: base.employeeShiftWorkDays,
        companyOffDays: base.companyOffDays,
    });

/** Day-walk ke per-year days ko request ke stored total par normalize (legacy requests ka total preserve). */
const normalizeDaysByYear = (
    daysByYear: Record<number, number>,
    targetDays: number,
    fallbackYear: number,
): Record<number, number> => {
    const total = Object.values(daysByYear).reduce((acc, d) => acc + d, 0);
    if (total <= 0) return targetDays > 0 ? { [fallbackYear]: targetDays } : {};
    const factor = targetDays / total;
    const normalized: Record<number, number> = {};
    for (const [year, days] of Object.entries(daysByYear)) {
        normalized[Number(year)] = roundLeaveDays(days * factor);
    }
    return normalized;
};

/** Pending requests ka per-year split (day-walk) taaki LOP double-count na ho. */
const loadPendingYearSplits = async (db: any, base: LeaveDayBase, params: {
    employeeId: string;
    leaveTypeId: string;
    excludeId?: string;
}) => {
    const pending = await db.leaveRequest.findMany({
        where: {
            employeeId: params.employeeId,
            leaveTypeId: params.leaveTypeId,
            status: 'pending',
            ...(params.excludeId ? { id: { not: params.excludeId } } : {}),
        },
    });

    return (pending ?? []).map((req: any) => {
        const reqStart = new Date(req.startDate);
        const reqEnd = new Date(req.endDate);
        let perYear: Record<number, number> = {};
        try {
            perYear = walkForRequest(base, reqStart, reqEnd, req.durationType).perYear;
        } catch {
            // invalid legacy range -> fallback start year par
        }
        return {
            id: req.id,
            days: Number(req.days) || 0,
            lopDays: Number(req.lopDays) || 0,
            daysByYear: normalizeDaysByYear(perYear, Number(req.days) || 0, reqStart.getFullYear()),
        };
    });
};

/** Extended range jahan existing requests bhi ho sakti hain (month/quarter bounds). */
const extendedRangeFor = (start: Date, end: Date, includeQuarter: boolean) => {
    let rangeStart = new Date(start.getFullYear(), start.getMonth(), 1);
    let rangeEnd = new Date(end.getFullYear(), end.getMonth() + 1, 0);
    if (includeQuarter) {
        rangeStart = new Date(start.getFullYear(), Math.floor(start.getMonth() / 3) * 3, 1);
        rangeEnd = new Date(end.getFullYear(), Math.floor(end.getMonth() / 3) * 3 + 3, 0);
    }
    return { rangeStart, rangeEnd };
};

/**
 * Leave approve karne wale users (managers/HR): company-scoped roles jinke paas
 * Leave update scope 'all' ya 'added' hai. 'owned' (self-service) approver nahi hai.
 */
const resolveLeaveApproverUsers = async (companyId: string, excludeUserId?: string) => {
    return prisma.user.findMany({
        where: {
            companyId,
            isActive: true,
            ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
            roles: {
                some: {
                    role: {
                        permissions: {
                            some: { module: 'Leave', updateLevel: { in: ['all', 'added'] } },
                        },
                    },
                },
            },
        },
        select: { id: true, email: true },
    });
};

/**
 * Naya pending leave request → managers/HR ko preference-aware in-app + email.
 * Email purane `notifyLeaveRequested` template se jata hai (same preference gate).
 */
const notifyLeaveRequestApprovers = async (params: {
    companyId: string;
    excludeUserId?: string;
    leaveRequest: any;
    employee: any;
    leaveTypeName: string;
    days: number;
}) => {
    try {
        const approvers = await resolveLeaveApproverUsers(params.companyId, params.excludeUserId);
        if (!approvers.length) {
            console.warn('leave_requested notification skipped: no approver users with Leave update permission');
            return;
        }
        const employeeName = `${params.employee.firstName || ''} ${params.employee.lastName || ''}`.trim() || 'Employee';
        for (const approver of approvers) {
            await notifyUserEvent(approver.id, 'leave_requested', {
                title: 'New Leave Request',
                message: `${employeeName} requested ${params.days} day(s) of ${params.leaveTypeName}.`,
                link: '/hrms/leaves/approvals',
                emailSender: approver.email
                    ? (email) => notifyLeaveRequested(params.leaveRequest, params.employee, email)
                    : undefined,
            });
        }
    } catch (error) {
        console.error('Failed to notify leave approvers:', error);
    }
};

// Get all Leave Types
export const getLeaveTypes = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'User not authenticated' });

        // Basic Read Permission check for LeaveType (Configuration)
        if (!PermissionService.hasBasicPermission(req.user, 'LeaveType', 'read')) {
            // Fallback: If they can read 'Leave', maybe they should see Types to apply?
            // Actually, usually everyone needs to see types to apply.
            // But let's stick to the request: Granular control.
            // If they don't have LeaveType read, maybe they rely on system default?
            // Let's assume for Apply Leave, we might need a bypass or specific check?
            // For now, Strict: Must have LeaveType read.
            return res.status(403).json({ error: 'Access denied' });
        }

        const isAdmin = PermissionService.hasBasicPermission(req.user, 'Leave', 'delete'); // Proxy for Admin/Manager who manages types?
        // Actually, Leave Types are "Configuration". Maybe different permission? 
        // But for now, let's assume if you can Read Leaves, you can see Leave Types (needed for dropdowns).
        // Filtering by Department/Position is business logic, not just permission.

        // If Admin (can manage types), return all?
        // If Employee, filter by scope.

        // Let's rely on Employee Record presence to determine filtering.
        const employee = await prisma.employee.findUnique({ where: { userId } });

        // If no employee record (e.g. Super Admin), return all.
        if (!employee) {
            const allTypes = await prisma.leaveType.findMany({ orderBy: { name: 'asc' } });
            return res.json(allTypes);
        }

        // Fetch all and filter in memory (Business Logic for applicability)
        const allTypes = await prisma.leaveType.findMany({ orderBy: { name: 'asc' } });

        const applicableTypes = allTypes.filter(type => {
            const deptMatch = type.departmentIds.length === 0 || (employee.departmentId && type.departmentIds.includes(employee.departmentId));
            const posMatch = type.positionIds.length === 0 || (employee.positionId && type.positionIds.includes(employee.positionId));
            // employmentStatus check could go here too (Probation etc)

            return deptMatch && posMatch;
        });

        res.json(applicableTypes);
    } catch (error) {
        console.error('Get leave types error:', error);
        res.status(500).json({ error: 'Failed to fetch leave types' });
    }
};

// Create Leave Type
export const createLeaveType = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // Strict Check: Need Create permission on 'Leave' (or separate 'Settings'?)?
        // Using 'Leave' Create might overlap with "Create Leave Request".
        // BUT 'Leave' module usually acts as the "Feature".
        // ideally, "Leave Type" Management should be restricted to Admins.
        // Let's assume user.roles includes 'Admin' or specific 'manage_leave_types' if we had it.
        // For now, let's stick to: "Update" permission on 'Leave' module implies Configuration access?
        // OR: We can use a Check for User Role 'Admin' explicitly for Configuration items if Granularity isn't enough.
        // Let's use 'update' level on 'Leave' as a proxy for "Manager" who can Config? 
        // Or better: 'delete' level usually implies Admin.

        // Safety: Let's require 'create' permission AND check if user is Admin/HR via Role Name just to be safe for Config?
        // Or just trust the Permission System: 'Leave' module permissions for 'create' might be assigned to Employees for Requests.
        // WAIT. 'Leave' module in RolePermission determines if they can Create "Leave Records" (Requests) presumably.
        // If so, we can't use the SAME permission for "Leave Type".
        // Options:
        // 1. New Module 'LeaveConfiguration'.
        // 2. Hardcoded Admin/HR check.
        // 3. 'Leave' Create permission is for Requests, 'Leave' Update/Delete is for Config? No, that's messy.

        // DECISION: Leave Types are Master Data.
        // We generally use 'Admin' role check for Master Data if no specific module exists.
        // Or, we assume 'Leave' module with 'Delete' permission = Admin.

        // Check Permission on 'LeaveType' module
        if (!PermissionService.hasBasicPermission(req.user, 'LeaveType', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for LeaveType' });
        }

        const {
            name, days, isPaid, description, frequency, carryForward,
            // Advanced Constraints
            maxCarryForward, monthlyLimit, maxConsecutiveDays, minServiceDays,
            sandwichRule, encashable, proofRequired, color,
            // Accrual & Probation
            accrualType, accrualRate, accrualStartMonth, maxAccrual,
            quarterlyLimit, probationQuota, confirmationBonus,
            // Relations
            departmentIds, positionIds, employmentStatus
        } = req.body;

        const leaveType = await prisma.leaveType.create({
            data: {
                name,
                days: parseInt(days),
                isPaid,
                description,
                frequency: frequency || 'yearly',
                carryForward: carryForward !== undefined ? carryForward : true,
                // Advanced
                maxCarryForward: maxCarryForward ? parseInt(maxCarryForward) : 0,
                monthlyLimit: monthlyLimit ? parseInt(monthlyLimit) : 0,
                maxConsecutiveDays: maxConsecutiveDays ? parseInt(maxConsecutiveDays) : 0,
                minServiceDays: minServiceDays ? parseInt(minServiceDays) : 0,
                sandwichRule: sandwichRule !== undefined ? sandwichRule : false,
                encashable: encashable !== undefined ? encashable : false,
                proofRequired: proofRequired !== undefined ? proofRequired : false,
                color: color || '#3B82F6',
                // Accrual & Probation
                accrualType: accrualType || 'yearly',
                accrualRate: (accrualRate !== undefined && accrualRate !== null) ? parseFloat(accrualRate) : 0,
                accrualStartMonth: (accrualStartMonth !== undefined && accrualStartMonth !== null) ? parseInt(accrualStartMonth) : 1,
                maxAccrual: (maxAccrual !== undefined && maxAccrual !== null) ? parseFloat(maxAccrual) : 0,
                quarterlyLimit: (quarterlyLimit !== undefined && quarterlyLimit !== null) ? parseInt(quarterlyLimit) : 0,
                probationQuota: (probationQuota !== undefined && probationQuota !== null) ? parseFloat(probationQuota) : 0,
                confirmationBonus: (confirmationBonus !== undefined && confirmationBonus !== null) ? parseFloat(confirmationBonus) : 0,
                // Relations
                departmentIds: departmentIds || [],
                positionIds: positionIds || [],
                employmentStatus: employmentStatus || [],
                // Dynamic Policy
                policySettings: req.body.policySettings || {}
            }
        });

        // Auto-initialize balances for all eligible employees for the current year
        const currentYear = new Date().getFullYear();

        // Find all employees matches the criteria (dept/pos)
        // If arrays are empty, it applies to ALL.
        const whereClause: any = { status: 'active' };

        if (departmentIds && departmentIds.length > 0) {
            whereClause.departmentId = { in: departmentIds };
        }
        if (positionIds && positionIds.length > 0) {
            whereClause.positionId = { in: positionIds };
        }
        // ignoring employmentStatus for simplicity in this auto-seed, or add if needed

        const eligibleEmployees = await prisma.employee.findMany({
            where: whereClause,
            select: { id: true }
        });

        if (eligibleEmployees.length > 0) {
            // C-12/C-14: inline "pro-rata from NOW" formula hatao — har eligible employee ke liye
            // canonical seeding (monthly => 0, probation quota, DOJ pro-rata) ek transaction me.
            await prisma.$transaction(async (tx) => {
                for (const emp of eligibleEmployees) {
                    await seedLeaveBalance(tx, {
                        employeeId: emp.id,
                        leaveType,
                        year: currentYear
                    });
                }
            });
        }

        await logAction(req, {
            action: 'CREATE',
            module: 'LEAVE',
            entityType: 'LeaveType',
            entityId: leaveType.id,
            details: `Created Leave Type: ${leaveType.name} `,
            changes: req.body
        });

        res.status(201).json(leaveType);
    } catch (error) {
        console.error('Create leave type error:', error);
        res.status(500).json({ error: 'Failed to create leave type' });
    }
};

// Update Leave Type
export const updateLeaveType = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Leave', 'delete')) {
            return res.status(403).json({ error: 'Access denied: Requires Admin privileges' });
        }

        const { id } = req.params;
        const {
            name, days, isPaid, description, frequency, carryForward,
            // Advanced
            maxCarryForward, monthlyLimit, maxConsecutiveDays, minServiceDays,
            sandwichRule, encashable, proofRequired, color,
            // New Fields
            accrualType, accrualRate, accrualStartMonth, maxAccrual,
            quarterlyLimit, probationQuota, confirmationBonus,
            // Relations
            departmentIds, positionIds, employmentStatus
        } = req.body;

        const leaveType = await prisma.leaveType.update({
            where: { id },
            data: {
                name,
                days: days ? parseInt(days) : undefined,
                isPaid,
                description,
                frequency,
                carryForward,
                // Advanced
                maxCarryForward: maxCarryForward ? parseInt(maxCarryForward) : undefined,
                monthlyLimit: monthlyLimit ? parseInt(monthlyLimit) : undefined,
                maxConsecutiveDays: maxConsecutiveDays ? parseInt(maxConsecutiveDays) : undefined,
                minServiceDays: minServiceDays ? parseInt(minServiceDays) : undefined,
                sandwichRule,
                encashable,
                proofRequired,
                color,
                // Relations
                departmentIds: departmentIds || [],
                positionIds: positionIds || [],
                employmentStatus: employmentStatus || [],
                // Accrual & Probation
                accrualType,
                accrualRate: (accrualRate !== undefined && accrualRate !== null) ? parseFloat(accrualRate) : undefined,
                accrualStartMonth: (accrualStartMonth !== undefined && accrualStartMonth !== null) ? parseInt(accrualStartMonth) : undefined,
                maxAccrual: (maxAccrual !== undefined && maxAccrual !== null) ? parseFloat(maxAccrual) : undefined,
                quarterlyLimit: (quarterlyLimit !== undefined && quarterlyLimit !== null) ? parseInt(quarterlyLimit) : undefined,
                probationQuota: (probationQuota !== undefined && probationQuota !== null) ? parseFloat(probationQuota) : undefined,
                confirmationBonus: (confirmationBonus !== undefined && confirmationBonus !== null) ? parseFloat(confirmationBonus) : undefined,
                // Dynamic Policy
                policySettings: req.body.policySettings || undefined
            }
        });

        await logAction(req, {
            action: 'UPDATE',
            module: 'LEAVE',
            entityType: 'LeaveType',
        });

        res.json(leaveType);
    } catch (error) {
        console.error('Update leave type error:', error);
        res.status(500).json({ error: 'Failed to update leave type' });
    }
};

// Delete Leave Type
export const deleteLeaveType = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Leave', 'delete')) {
            return res.status(403).json({ error: 'Access denied: Requires Admin privileges' });
        }

        const { id } = req.params;

        // Check if there are any leave requests using this type
        const existingUsage = await prisma.leaveRequest.count({
            where: { leaveTypeId: id }
        });

        if (existingUsage > 0) {
            return res.status(400).json({
                error: `Cannot delete this Leave Type because it is used in ${existingUsage} leave requests.Please delete the requests or archive the type instead.`
            });
        }

        await prisma.leaveType.delete({ where: { id } });

        await logAction(req, {
            action: 'DELETE',
            module: 'LEAVE',
            entityType: 'LeaveType',
            entityId: id,
            details: `Deleted Leave Type(ID: ${id})`
        });

        res.json({ message: 'Leave type deleted successfully' });
    } catch (error) {
        console.error('Delete leave type error:', error);
        res.status(500).json({ error: 'Failed to delete leave type' });
    }
};

// Apply for Leave
export const createLeaveRequest = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'User not authenticated' });

        // Basic Check: User must have 'Create' permission on Leave.
        // Assuming this covers "Apply for Leave".
        if (!PermissionService.hasBasicPermission(req.user, 'Leave', 'create')) {
            return res.status(403).json({ error: 'Access denied: No permission to apply for leave.' });
        }

        const employee = await prisma.employee.findUnique({ where: { userId } });
        if (!employee) return res.status(404).json({ error: 'Employee record not found for this user.' });

        // Input Validation
        const { leaveTypeId, startDate, endDate, reason, durationType, attachmentPath, employeeId } = req.body;

        // Determine target employee (self or another if admin assigning)
        const targetEmployeeId = employeeId || employee.id;

        // If assigning to another employee, check for management permissions
        if (employeeId && employeeId !== employee.id) {
            if (!PermissionService.hasBasicPermission(req.user, 'Leave', 'update')) {
                return res.status(403).json({ error: 'Access denied: No permission to assign leave to others.' });
            }
        }

        // Target employee sirf caller ki company me hi allowed (cross-tenant admin-assign band)
        const callerCompanyId = req.user?.companyId ?? employee.companyId;
        const targetEmployee = employeeId
            ? await prisma.employee.findFirst({ where: { id: employeeId, companyId: callerCompanyId } })
            : employee;
        if (!targetEmployee) return res.status(404).json({ error: 'Target employee record not found.' });

        if (!leaveTypeId || !startDate || !endDate) {
            return res.status(400).json({ error: 'Missing required fields: leaveType, startDate, or endDate.' });
        }

        const start = new Date(startDate);
        const end = new Date(endDate);

        // Date Validity Check
        if (isNaN(start.getTime()) || isNaN(end.getTime())) {
            return res.status(400).json({ error: 'Invalid date format provided.' });
        }

        // Logic Validation
        if (end < start) {
            return res.status(400).json({ error: 'End date cannot be before start date.' });
        }

        // Fetch Leave Type
        const leaveType = await prisma.leaveType.findUnique({ where: { id: leaveTypeId } });
        if (!leaveType) return res.status(404).json({ error: 'Selected Leave Type does not exist.' });

        // Overlap guard: same employee ke pending/approved request se dates overlap na ho
        const overlappingRequest = await prisma.leaveRequest.findFirst({
            where: {
                employeeId: targetEmployee.id,
                status: { in: ['pending', 'approved'] },
                startDate: { lte: end },
                endDate: { gte: start }
            }
        });
        if (overlappingRequest) {
            return res.status(400).json({ error: 'Overlapping leave request exists' });
        }

        // 0. Check Scope (Dept/Position) — TARGET employee par, requester par nahi
        if (leaveType.departmentIds && leaveType.departmentIds.length > 0) {
            if (!targetEmployee.departmentId || !leaveType.departmentIds.includes(targetEmployee.departmentId)) {
                return res.status(403).json({ error: 'This Leave Type is not applicable to your Department.' });
            }
        }
        if (leaveType.positionIds && leaveType.positionIds.length > 0) {
            if (!targetEmployee.positionId || !leaveType.positionIds.includes(targetEmployee.positionId)) {
                return res.status(403).json({ error: 'This Leave Type is not applicable to your Position.' });
            }
        }

        // Parse dynamic policy settings
        const policySettings: any = typeof leaveType.policySettings === 'object' && leaveType.policySettings
            ? leaveType.policySettings
            : typeof leaveType.policySettings === 'string'
                ? JSON.parse(leaveType.policySettings)
                : {};

        // 0. Dynamic Policy: Advance Notice Requirement
        // Example: "2 weeks notice for > 4 days leave"
        const noticePeriod = policySettings.noticePeriod || 0; // days
        const minDaysForNotice = policySettings.minDaysForNotice || 0; // threshold

        if (noticePeriod > 0) {
            // Estimate requested duration roughly first or use logic?
            // Let's rely on date diff or assume user intention.
            // Better: We check calculatedDays later, BUT we need to check notice BEFORE processing too much?
            // Actually, notice is based on Start Date vs Application Date (Now).

            const today = new Date();
            today.setHours(0, 0, 0, 0);
            const noticeThresholdDate = new Date(today);
            noticeThresholdDate.setDate(today.getDate() + noticePeriod);

            // If start date is BEFORE the required notice date...
            if (start < noticeThresholdDate) {
                // ONLY if duration exceeds threshold. We need to know duration first.
                // So we must defer this check until calculatedDays is computed?
                // Let's compute duration first, then check.
            }
        }

        // 1. Check Probation Period (Min Service Days) — TARGET employee par
        const joiningDate = new Date(targetEmployee.dateOfJoining);
        const serviceTime = new Date().getTime() - joiningDate.getTime();
        const serviceDays = Math.floor(serviceTime / (1000 * 60 * 60 * 24));
        const isProbation = targetEmployee.probationEndDate && new Date() < new Date(targetEmployee.probationEndDate);

        if (leaveType.minServiceDays > 0) {
            if (serviceDays < leaveType.minServiceDays) {
                return res.status(400).json({
                    error: `You are in probation / active service period(Served: ${serviceDays} days).Minimum ${leaveType.minServiceDays} days required for this leave type.`
                });
            }
        }

        // 2. Advanced Day Calculation (shared day-walk: roster > shift > company offDays,
        //    holidays, sandwich sirf beech ke non-working days, half-day validation)
        const empCompanyId = targetEmployee.companyId;
        const { rangeStart, rangeEnd } = extendedRangeFor(start, end, leaveType.quarterlyLimit > 0);
        const dayBase = await buildLeaveDayBase(prisma, {
            employee: targetEmployee,
            companyId: empCompanyId,
            leaveType,
            rangeStart,
            rangeEnd,
        });

        let walkResult;
        try {
            walkResult = walkForRequest(dayBase, start, end, durationType);
        } catch (dayError) {
            if (dayError instanceof LeaveDayError) {
                return res.status(400).json({ error: dayError.message });
            }
            throw dayError;
        }

        const calculatedDays = walkResult.totalDays;

        if (calculatedDays === 0) {
            return res.status(400).json({ error: 'Selected range contains only holidays or non-working days.' });
        }

        // 1b. Check Probation Quota (If > 0, enforce it. If 0, consider no limit as per user request)
        if (isProbation && leaveType.probationQuota > 0) {
            const existingRequestsInProbation = await prisma.leaveRequest.findMany({
                where: {
                    employeeId: targetEmployee.id,
                    leaveTypeId,
                    status: { not: 'rejected' },
                    startDate: {
                        gte: joiningDate,
                        lte: new Date(targetEmployee.probationEndDate!)
                    }
                }
            });

            const totalUsedInProbation = existingRequestsInProbation.reduce((acc, req) => acc + req.days, 0);
            if (totalUsedInProbation + calculatedDays > leaveType.probationQuota) {
                return res.status(400).json({
                    error: `Probation quota exceeded for ${leaveType.name}.Max allowed during probation: ${leaveType.probationQuota}, Used: ${totalUsedInProbation}, Requesting: ${calculatedDays}.`
                });
            }
        }


        // --- Deferred Check: Advance Notice ---
        if (noticePeriod > 0) {
            // Logic: If calculatedDays > minDaysForNotice (e.g. 4), then Enforce Notice
            // OR if minDaysForNotice is 0, enforce for ANY duration.

            if (calculatedDays > minDaysForNotice) {
                const today = new Date();
                const minStartDate = new Date(today);
                minStartDate.setDate(today.getDate() + noticePeriod);
                // Reset time to ignore hours
                minStartDate.setHours(0, 0, 0, 0);

                // If start date is BEFORE minStartDate
                if (start < minStartDate) {
                    return res.status(400).json({
                        error: `Advance notice required.For leaves > ${minDaysForNotice} days, you must apply ${noticePeriod} days in advance.`
                    });
                }
            }
        }

        // --- Dynamic Check: Proof Requirement Threshold ---
        const minDaysForProof = policySettings.minDaysForProof || 0;
        if (leaveType.proofRequired && calculatedDays > minDaysForProof) {
            if (!attachmentPath) {
                return res.status(400).json({
                    error: `Proof(Medical / Other) is required for leaves exceeding ${minDaysForProof} days.`
                });
            }
        }

        // 3. Check Max Consecutive Days
        if (leaveType.maxConsecutiveDays > 0 && calculatedDays > leaveType.maxConsecutiveDays) {
            return res.status(400).json({
                error: `Request exceeds maximum consecutive days limit(${leaveType.maxConsecutiveDays} days).`
            });
        }

        // 4. Monthly / Quarterly limits har touched month/quarter par (cross-month split)
        if (leaveType.monthlyLimit > 0 || (leaveType.quarterlyLimit && leaveType.quarterlyLimit > 0)) {
            const existingRequestsForLimits = await prisma.leaveRequest.findMany({
                where: {
                    employeeId: targetEmployee.id,
                    leaveTypeId,
                    status: { not: 'rejected' },
                    startDate: { lte: rangeEnd },
                    endDate: { gte: rangeStart },
                },
            });

            // Existing request ka is period me kitna hissa padta hai (day-walk proportion se)
            const existingDaysInPeriod = (periodStart: Date, periodEnd: Date) => {
                let sum = 0;
                for (const req of existingRequestsForLimits) {
                    const reqStart = new Date(req.startDate);
                    const reqEnd = new Date(req.endDate);
                    const isectStart = reqStart > periodStart ? reqStart : periodStart;
                    const isectEnd = reqEnd < periodEnd ? reqEnd : periodEnd;
                    if (isectStart > isectEnd) continue;

                    let fullDays = 0;
                    let partDays = 0;
                    try {
                        fullDays = walkForRequest(dayBase, reqStart, reqEnd, req.durationType).totalDays;
                        partDays = walkForRequest(dayBase, isectStart, isectEnd, req.durationType).totalDays;
                    } catch {
                        continue;
                    }
                    if (fullDays <= 0) continue;
                    const reqDays = Number(req.days) || fullDays;
                    sum += reqDays * (partDays / fullDays);
                }
                return roundLeaveDays(sum);
            };

            if (leaveType.monthlyLimit > 0) {
                for (const monthKey of Object.keys(walkResult.perMonth).sort()) {
                    const [year, month] = monthKey.split('-').map(Number);
                    const monthStart = new Date(year, month - 1, 1);
                    const monthEnd = new Date(year, month, 0);
                    const usedInMonth = existingDaysInPeriod(monthStart, monthEnd);
                    const requestingInMonth = walkResult.perMonth[monthKey];
                    if (usedInMonth + requestingInMonth > leaveType.monthlyLimit) {
                        return res.status(400).json({
                            error: `Monthly limit exceeded for ${leaveType.name} (${monthKey}). Max allowed: ${leaveType.monthlyLimit}/month, Used: ${usedInMonth}, Requesting: ${requestingInMonth}.`
                        });
                    }
                }
            }

            if (leaveType.quarterlyLimit && leaveType.quarterlyLimit > 0) {
                const perQuarter: Record<string, number> = {};
                for (const monthKey of Object.keys(walkResult.perMonth)) {
                    const [year, month] = monthKey.split('-').map(Number);
                    const qKey = `${year}-Q${Math.floor((month - 1) / 3) + 1}`;
                    perQuarter[qKey] = (perQuarter[qKey] ?? 0) + walkResult.perMonth[monthKey];
                }
                for (const quarterKey of Object.keys(perQuarter).sort()) {
                    const [yearStr, qStr] = quarterKey.split('-Q');
                    const year = Number(yearStr);
                    const q = Number(qStr);
                    const quarterStart = new Date(year, (q - 1) * 3, 1);
                    const quarterEnd = new Date(year, q * 3, 0);
                    const usedInQuarter = existingDaysInPeriod(quarterStart, quarterEnd);
                    const requestingInQuarter = roundLeaveDays(perQuarter[quarterKey]);
                    if (usedInQuarter + requestingInQuarter > leaveType.quarterlyLimit) {
                        return res.status(400).json({
                            error: `Quarterly limit exceeded for ${leaveType.name} (${quarterKey}). Max allowed: ${leaveType.quarterlyLimit}/quarter, Used: ${usedInQuarter}, Requesting: ${requestingInQuarter}.`
                        });
                    }
                }
            }
        }

        // 5. LOP per year (balance year-wise split; pending ka sirf paid portion subtract)
        const pendingSplits = await loadPendingYearSplits(prisma, dayBase, {
            employeeId: targetEmployee.id,
            leaveTypeId,
        });
        const lopResult = await computeLopByYear(prisma, {
            employeeId: targetEmployee.id,
            leaveTypeId,
            daysByYear: normalizeDaysByYear(walkResult.perYear, calculatedDays, start.getFullYear()),
            pendingRequests: pendingSplits,
        });
        const lopDays = lopResult.totalLopDays;

        // Create Request
        const status = employeeId ? 'approved' : 'pending';
        const leaveRequest = await prisma.leaveRequest.create({
            data: {
                employeeId: targetEmployee.id,
                leaveTypeId,
                startDate: start,
                endDate: isHalfDayType(durationType) ? start : end,
                days: calculatedDays,
                lopDays: lopDays, // Store LOP days
                reason: reason || 'No reason provided',
                status: status,
                durationType: durationType || 'full',
                attachmentPath: attachmentPath || null,
                assignedBy: employeeId ? userId : null,
                category: req.body.category || null, // Capture Sick/Casual category
                approvedBy: employeeId ? userId : null,
                approvedAt: employeeId ? new Date() : null
            }
        });

        // Update balance immediately if auto-approved (admin assigned) - per-year split
        if (status === 'approved') {
            await chargeApprovedLeave(prisma, {
                employeeId: targetEmployee.id,
                leaveType,
                perYear: lopResult.perYear,
            });
        }

        // Pending request → managers/HR ko preference-aware notification (best-effort).
        if (status === 'pending') {
            await notifyLeaveRequestApprovers({
                companyId: targetEmployee.companyId,
                excludeUserId: userId,
                leaveRequest,
                employee: targetEmployee,
                leaveTypeName: leaveType.name,
                days: calculatedDays,
            });
        }

        res.status(201).json(leaveRequest);
    } catch (error) {
        console.error('Create leave request error:', error);
        const errorMessage = error instanceof Error ? error.message : 'Unknown server error';
        res.status(500).json({ error: `Failed to create leave request: ${errorMessage}` });
    }
};

// Get My Leave Requests
export const getMyLeaveRequests = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'User not authenticated' });

        // Basic Access Check
        if (!PermissionService.hasBasicPermission(req.user, 'Leave', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const employee = await prisma.employee.findUnique({ where: { userId } });
        if (!employee) return res.status(404).json({ error: 'Employee record not found' });

        const page = req.query.page ? parseInt(req.query.page as string) : 1;
        const limit = req.query.limit ? Math.min(100, parseInt(req.query.limit as string)) : 20;
        const skip = (page - 1) * limit;

        const where = { employeeId: employee.id };

        const [leaveRequests, totalCount] = await Promise.all([
            prisma.leaveRequest.findMany({
                where,
                include: { leaveType: true },
                orderBy: { createdAt: 'desc' },
                take: limit,
                skip
            }),
            prisma.leaveRequest.count({ where })
        ]);

        res.json({
            data: leaveRequests,
            pagination: {
                total: totalCount,
                page,
                limit,
                totalPages: Math.ceil(totalCount / limit)
            }
        });
    } catch (error) {
        console.error('Get my leave requests error:', error);
        res.status(500).json({ error: 'Failed to fetch leave requests' });
    }
};

// Get All Leave Requests (Admin/Manager)
export const getAllLeaveRequests = async (req: AuthRequest, res: Response) => {
    try {
        const { status } = req.query;

        // --- PERMISSION & SCOPE ---
        // 1. Get current User's Employee ID for 'Owned/Adding' scope resolution (if needed)
        const currentUserEmployee = await prisma.employee.findUnique({ where: { userId: req.user.id } });
        const currentEmpId = currentUserEmployee?.id;

        // 2. Determine Scope
        const scope = PermissionService.getPermissionScope(req.user, 'Leave', 'read');

        if (!scope.all && !scope.owned && !scope.added) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // 3. Construct Where Clause
        const where: any = {};
        if (status) where.status = status as string;

        if (!scope.all) {
            const orConditions: any[] = [];

            // Owned Scope: See OWN requests
            if (scope.owned && currentEmpId) {
                orConditions.push({ employeeId: currentEmpId });
            }

            // Added Scope: See requests from Employees I added/manage?
            // Since 'LeaveRequest' doesn't store 'createdById' (user creates it), 
            // we rely on relationship: LeaveRequest.employee.createdById === me.
            if (scope.added) {
                orConditions.push({
                    employee: {
                        createdById: req.user.id
                    }
                });
            }

            if (orConditions.length > 0) {
                where.OR = orConditions;
            } else {
                return res.json([]); // No access
            }
        }

        const page = req.query.page ? parseInt(req.query.page as string) : 1;
        const limit = req.query.limit ? Math.min(100, parseInt(req.query.limit as string)) : 20;
        const skip = (page - 1) * limit;

        const [leaveRequests, totalCount] = await Promise.all([
            prisma.leaveRequest.findMany({
                where,
                include: {
                    leaveType: true,
                    employee: {
                        select: { firstName: true, lastName: true, department: { select: { name: true } } }
                    }
                },
                orderBy: { createdAt: 'desc' },
                take: limit,
                skip
            }),
            prisma.leaveRequest.count({ where })
        ]);

        res.json({
            data: leaveRequests,
            pagination: {
                total: totalCount,
                page,
                limit,
                totalPages: Math.ceil(totalCount / limit)
            }
        });
    } catch (error) {
        console.error('Get all leave requests error:', error);
        res.status(500).json({ error: 'Failed to fetch leave requests' });
    }
};

// Update Leave Status (Approve/Reject)
export const updateLeaveStatus = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Leave', 'update')) {
            return res.status(403).json({ error: 'Access denied: No permission to approve/reject leaves matching criteria.' });
        }

        const { id } = req.params;
        const { status } = req.body;

        // Whitelist: UI sirf ye teen statuses bhejta hai (approved | rejected | pending revert)
        const allowedStatuses = ['pending', 'approved', 'rejected'];
        if (!allowedStatuses.includes(status)) {
            return res.status(400).json({ error: 'Invalid status' });
        }

        // C-09: fetch + scope + conditional transition + balance sab ek transaction me
        const { leaveRequest, statusChanged } = await prisma.$transaction(async (tx) => {
            // Caller ki company ke andar fetch (cross-tenant id par 404)
            const existing = await tx.leaveRequest.findFirst({
                where: { id, employee: { companyId: req.user?.companyId } },
                include: { employee: true }
            });
            if (!existing) throw Object.assign(new Error('Leave request not found'), { status: 404 });

            // Scope check: pehle wala hi logic
            const scope = PermissionService.getPermissionScope(req.user, 'Leave', 'update');
            let hasAccess = false;

            if (scope.all) hasAccess = true;
            else {
                const currentUserEmployee = await tx.employee.findUnique({ where: { userId } });
                const currentEmpId = currentUserEmployee?.id;

                if (scope.owned && existing.employeeId === currentEmpId) hasAccess = true; // Can I approve my own? Policy... maybe? Usually No.
                if (scope.added && existing.employee.createdById === userId) hasAccess = true;
            }

            if (!hasAccess) {
                throw Object.assign(new Error('Access denied: You do not have permission to manage this request.'), { status: 403 });
            }

            const isRevert = status === 'pending';
            const wasApproved = existing.status === 'approved';
            const isNewApproval = status === 'approved' && existing.status !== 'approved';

            // Conditional transition: concurrent approve/reject race cleanly lose (count 0)
            const transition = await tx.leaveRequest.updateMany({
                where: { id, status: existing.status },
                data: {
                    status,
                    approvedBy: isRevert ? null : (status === 'approved' ? userId : existing.approvedBy),
                    approvedAt: isRevert ? null : (status === 'approved' ? new Date() : existing.approvedAt)
                }
            });
            if (transition.count === 0) {
                throw Object.assign(new Error('Leave request was already updated'), { status: 409 });
            }

            const reqStart = new Date(existing.startDate);
            const reqEnd = new Date(existing.endDate);

            if (isNewApproval) {
                // Item 1: approval-time LOP recompute (apply-time frozen value par bharosa nahi)
                // Item 2: per-year charge (Dec29-Jan2 dono saal ke balance rows touch karti hai)
                const leaveType = await tx.leaveType.findUnique({ where: { id: existing.leaveTypeId } });
                if (leaveType) {
                    const { rangeStart, rangeEnd } = extendedRangeFor(reqStart, reqEnd, false);
                    const dayBase = await buildLeaveDayBase(tx, {
                        employee: existing.employee,
                        companyId: existing.employee?.companyId,
                        leaveType,
                        rangeStart,
                        rangeEnd,
                    });

                    let perYear: Record<number, number> = {};
                    try {
                        perYear = walkForRequest(dayBase, reqStart, reqEnd, existing.durationType).perYear;
                    } catch { /* invalid legacy range -> normalize fallback start year par */ }

                    const pendingSplits = await loadPendingYearSplits(tx, dayBase, {
                        employeeId: existing.employeeId,
                        leaveTypeId: existing.leaveTypeId,
                        excludeId: existing.id,
                    });
                    const lopResult = await computeLopByYear(tx, {
                        employeeId: existing.employeeId,
                        leaveTypeId: existing.leaveTypeId,
                        daysByYear: normalizeDaysByYear(perYear, existing.days, reqStart.getFullYear()),
                        pendingRequests: pendingSplits,
                    });

                    await tx.leaveRequest.update({ where: { id }, data: { lopDays: lopResult.totalLopDays } });
                    await chargeApprovedLeave(tx, {
                        employeeId: existing.employeeId,
                        leaveType,
                        perYear: lopResult.perYear,
                    });
                }
            } else if (wasApproved && status !== 'approved') {
                // Revert/reject-from-approved: per-year restore, total = days - lopDays
                const leaveType = await tx.leaveType.findUnique({ where: { id: existing.leaveTypeId } });
                let daysByYear: Record<number, number> = {};
                if (leaveType) {
                    const { rangeStart, rangeEnd } = extendedRangeFor(reqStart, reqEnd, false);
                    const dayBase = await buildLeaveDayBase(tx, {
                        employee: existing.employee,
                        companyId: existing.employee?.companyId,
                        leaveType,
                        rangeStart,
                        rangeEnd,
                    });
                    try {
                        daysByYear = walkForRequest(dayBase, reqStart, reqEnd, existing.durationType).perYear;
                    } catch { /* fallback start year */ }
                }
                await restoreApprovedLeave(tx, {
                    employeeId: existing.employeeId,
                    leaveTypeId: existing.leaveTypeId,
                    daysByYear: normalizeDaysByYear(daysByYear, existing.days, reqStart.getFullYear()),
                    paidDaysTotal: existing.days - existing.lopDays,
                });
            }

            const updated = await tx.leaveRequest.findUnique({ where: { id } });
            return { leaveRequest: updated, statusChanged: updated?.status !== existing.status };
        });

        // Notify Employee if Status Changed (tx commit ke baad, best-effort)
        if (statusChanged && leaveRequest) {
            try {
                const employee = await prisma.employee.findUnique({
                    where: { id: leaveRequest.employeeId },
                    select: { email: true, firstName: true, lastName: true, userId: true, companyId: true }
                });
                if (employee?.userId) {
                    await notifyUserEvent(employee.userId, 'leave_status', {
                        title: `Leave ${leaveRequest.status}`,
                        message: `Your leave request was ${leaveRequest.status}.`,
                        link: '/hrms/leaves',
                        emailSender: employee.email
                            ? (email) => notifyLeaveStatusUpdate(leaveRequest, { ...employee, email })
                            : undefined,
                    });
                } else if (employee?.email) {
                    // User account nahi hai to preferences bhi nahi — purana template hi bhejo.
                    await notifyLeaveStatusUpdate(leaveRequest, employee);
                }
            } catch (emailError) {
                console.error('Failed to send leave status update email:', emailError);
            }
        }

        res.json(leaveRequest);
    } catch (error) {
        const httpStatus = (error as any)?.status;
        if (typeof httpStatus === 'number') {
            return res.status(httpStatus).json({ error: (error as Error).message });
        }
        console.error('Update leave status error:', error);
        res.status(500).json({ error: 'Failed to update leave status' });
    }
};

// Delete Leave Request
export const deleteLeaveRequest = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { id } = req.params;

        const existing = await prisma.leaveRequest.findUnique({
            where: { id },
            include: { employee: true }
        });

        if (!existing) return res.status(404).json({ error: 'Leave request not found' });

        const scope = PermissionService.getPermissionScope(req.user, 'Leave', 'delete');
        let hasAccess = false;
        if (scope.all) hasAccess = true;
        else {
            const currentUserEmployee = await prisma.employee.findUnique({ where: { userId } });
            const currentEmpId = currentUserEmployee?.id;
            if (scope.owned && existing.employeeId === currentEmpId) hasAccess = true;
            if (scope.added && existing.employee.createdById === userId) hasAccess = true;
        }
        if (!hasAccess) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Restore balance + delete ek hi transaction me (approved leave delete par days wapas)
        await prisma.$transaction(async (tx) => {
            if (existing.status === 'approved') {
                const leaveType = await tx.leaveType.findUnique({ where: { id: existing.leaveTypeId } });
                const reqStart = new Date(existing.startDate);
                const reqEnd = new Date(existing.endDate);
                let daysByYear: Record<number, number> = {};
                if (leaveType) {
                    const { rangeStart, rangeEnd } = extendedRangeFor(reqStart, reqEnd, false);
                    const dayBase = await buildLeaveDayBase(tx, {
                        employee: existing.employee,
                        companyId: existing.employee?.companyId,
                        leaveType,
                        rangeStart,
                        rangeEnd,
                    });
                    try {
                        daysByYear = walkForRequest(dayBase, reqStart, reqEnd, existing.durationType).perYear;
                    } catch { /* fallback start year */ }
                }
                await restoreApprovedLeave(tx, {
                    employeeId: existing.employeeId,
                    leaveTypeId: existing.leaveTypeId,
                    daysByYear: normalizeDaysByYear(daysByYear, existing.days, reqStart.getFullYear()),
                    paidDaysTotal: existing.days - existing.lopDays,
                });
            }

            await tx.leaveRequest.delete({ where: { id } });
        });
        res.json({ message: 'Leave request deleted' });
    } catch (error) {
        console.error('Delete leave request error:', error);
        res.status(500).json({ error: 'Failed to delete leave request' });
    }
};

// Calculate Days (Dry Run)
export const calculateLeaveDaysValue = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'User not authenticated' });

        // Basic Auth enough?
        const employee = await prisma.employee.findUnique({ where: { userId } });
        if (!employee) return res.status(404).json({ error: 'Employee record not found.' });

        const { leaveTypeId, startDate, endDate } = req.body;
        if (!leaveTypeId || !startDate || !endDate) {
            return res.status(400).json({ error: 'Missing required fields.' });
        }

        const start = new Date(startDate);
        const end = new Date(endDate);

        if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
            return res.status(400).json({ error: 'Invalid date range.' });
        }

        const leaveType = await prisma.leaveType.findUnique({ where: { id: leaveTypeId } });
        if (!leaveType) return res.status(404).json({ error: 'Leave Type not found.' });

        const { durationType } = req.body;

        // Same helper as actual charge: roster > shift > company offDays, sandwich, half-day,
        // includeNonWorkingDays policy.
        const { rangeStart, rangeEnd } = extendedRangeFor(start, end, false);
        const dayBase = await buildLeaveDayBase(prisma, {
            employee,
            companyId: employee.companyId,
            leaveType,
            rangeStart,
            rangeEnd,
        });

        let result;
        try {
            result = walkForRequest(dayBase, start, end, durationType);
        } catch (dayError) {
            if (dayError instanceof LeaveDayError) {
                return res.status(400).json({ error: dayError.message });
            }
            throw dayError;
        }

        res.json({
            days: result.totalDays,
            breakdown: result.breakdown,
            perMonth: result.perMonth,
            perYear: result.perYear,
            sandwichApplied: !!leaveType.sandwichRule,
        });

    } catch (error) {
        console.error('Calculate days error:', error);
        res.status(500).json({ error: 'Failed to calculate days' });
    }
};

// Get My Leave Balances
export const getMyBalances = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // Check Permission: LeaveBalance 'read' (owned or higher)
        // If they have 'Leave' read, we might allow it, but we added explicit 'LeaveBalance' module.
        // Let's rely on 'LeaveBalance' module check.
        const hasAccess = PermissionService.hasBasicPermission(req.user, 'LeaveBalance', 'read');

        if (!hasAccess) {
            return res.status(403).json({ error: 'Access denied: Cannot view leave balances.' });
        }

        const employee = await prisma.employee.findUnique({ where: { userId } });
        if (!employee) return res.status(404).json({ error: 'Employee record not found' });

        const rawBalances = await prisma.employeeLeaveBalance.findMany({
            where: {
                employeeId: employee.id,
                year: new Date().getFullYear() // Current year balances
            },
            include: { leaveType: true }
        });

        // Calculate derived fields
        // Pending leaves are those in 'pending' status for this leave type in current year?
        // Ideally we should query them. For now let's set 0 or do a subquery if performance allows.
        // Let's keep it simple for now.

        const currentYear = new Date().getFullYear();
        const joinDate = new Date(employee.dateOfJoining);
        const joinYear = joinDate.getFullYear();

        let effectiveMonths = 12;
        if (joinYear === currentYear) {
            effectiveMonths = 12 - joinDate.getMonth();
        } else if (joinYear > currentYear) {
            effectiveMonths = 0;
        }

        // Fetch pending requests for this employee for current year
        const pendingRequests = await prisma.leaveRequest.findMany({
            where: {
                employeeId: employee.id,
                status: 'pending',
                startDate: {
                    gte: new Date(`${currentYear}-01-01`),
                    lte: new Date(`${currentYear}-12-31`)
                }
            }
        });

        const balances = rawBalances.map(b => {
            let displayTotal = 0;

            // Check if employee is in probation
            const isProbation = employee.probationEndDate && new Date() < new Date(employee.probationEndDate);

            // Robust check: handle 'Monthly', 'monthly', 'Monthly Accrual'
            const isMonthly = isMonthlyAccrualType(b.leaveType.accrualType);

            // If in probation and leave type has probation quota > 0, use it.
            // If quota is 0, user requested to treat it as "no limit" (show full balance).
            if (isProbation && b.leaveType.probationQuota > 0) {
                displayTotal = b.leaveType.probationQuota;
            } else if (isMonthly) {
                // Calculate projected total for this user
                // Using leaveType.days as base (Annual Quota)
                const annualQuota = b.leaveType.days;
                if (joinYear === currentYear) {
                    const proRata = (annualQuota / 12) * effectiveMonths;
                    displayTotal = Math.round(proRata * 2) / 2;

                } else {
                    displayTotal = annualQuota;
                }
            } else {
                // Yearly types - allocated is just the right value
                displayTotal = b.allocated + b.carriedOver;
            }

            const remaining = (isMonthly ? b.allocated : displayTotal) - b.used;

            // Calculate pending days for this specific leave type
            const pendingDays = pendingRequests
                .filter(req => req.leaveTypeId === b.leaveTypeId)
                .reduce((sum, req) => sum + req.days, 0);

            return {
                ...b,
                total: displayTotal,
                remaining: b.allocated - b.used, // Remaining is always (Allocrued/Assigned - Used)
                pending: pendingDays
            };
        });

        res.json(balances);
    } catch (error: any) {
        console.error('Get my balances error:', error);
        res.status(500).json({ error: 'Failed to fetch leave balances', details: error.message, stack: error.stack });
    }
};

// Get All Balances (HR/Admin)
export const getAllBalances = async (req: AuthRequest, res: Response) => {
    try {
        const { departmentId, employeeId, year } = req.query;
        const currentYear = year ? parseInt(year as string) : new Date().getFullYear();

        // Check Permissions
        console.log('getAllBalances: Checking permissions for user', req.user?.id);
        const scope = PermissionService.getPermissionScope(req.user, 'LeaveBalance', 'read');
        console.log('getAllBalances: Scope', scope);

        if (!scope.all && !scope.owned && !scope.added) {
            console.log('getAllBalances: Access denied');
            return res.status(403).json({ error: 'Access denied' });
        }

        const where: any = { year: currentYear };
        if (departmentId) where.employee = { departmentId: String(departmentId) };
        if (employeeId) where.employeeId = String(employeeId);

        console.log('getAllBalances: Initial where', where);

        if (!scope.all) {
            const orConditions: any[] = [];
            const currentUserEmployee = await prisma.employee.findUnique({ where: { userId: req.user.id } });

            console.log('getAllBalances: Current Employee', currentUserEmployee?.id);

            if (scope.owned && currentUserEmployee) {
                // If scope is 'owned', they can only see their own balances
                orConditions.push({ employeeId: currentUserEmployee.id });
            }
            if (scope.added) {
                orConditions.push({ employee: { createdById: req.user.id } });
            }

            if (orConditions.length > 0) {
                where.OR = orConditions;
            } else {
                return res.json([]);
            }
        }

        console.log('getAllBalances: Final where', JSON.stringify(where));

        const rawBalances = await prisma.employeeLeaveBalance.findMany({
            where,
            include: {
                leaveType: true,
                employee: {
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        employeeId: true,
                        dateOfJoining: true, // Needed for pro-rata
                        probationEndDate: true, // Needed for probation display
                        department: { select: { name: true } }
                    }
                }
            },
            orderBy: [
                { employee: { firstName: 'asc' } },
                { leaveType: { name: 'asc' } }
            ]
        });

        const balances = rawBalances.map(b => {
            // Robust check: handle 'Monthly', 'monthly', 'Monthly Accrual'
            const isMonthly = isMonthlyAccrualType(b.leaveType.accrualType);
            const annualQuota = b.leaveType.days;
            let displayTotal = 0;

            const empJoiningDate = b.employee?.dateOfJoining ? new Date(b.employee.dateOfJoining) : null;
            const empJoinYear = empJoiningDate?.getFullYear();
            const isProbation = b.employee?.probationEndDate && new Date() < new Date(b.employee.probationEndDate);

            let effectiveMonths = 12;
            if (empJoinYear === currentYear && empJoiningDate) {
                effectiveMonths = 12 - empJoiningDate.getMonth();
            } else if (empJoinYear && empJoinYear > currentYear) {
                effectiveMonths = 0;
            }

            // Sync with getMyBalances priority logic
            if (isProbation && b.leaveType.probationQuota > 0) {
                displayTotal = b.leaveType.probationQuota;
            } else if (isMonthly) {
                if (empJoinYear === currentYear) {
                    const proRata = (annualQuota / 12) * effectiveMonths;
                    displayTotal = Math.round(proRata * 2) / 2;
                } else if (empJoinYear && empJoinYear < currentYear) {
                    displayTotal = annualQuota;
                } else {
                    displayTotal = annualQuota;
                }
            } else {
                displayTotal = b.allocated + b.carriedOver;
            }

            const remaining = (isMonthly ? b.allocated : displayTotal) - b.used;
            return {
                ...b,
                total: displayTotal,
                remaining,
                pending: 0
            };
        });

        res.json(balances);

    } catch (error) {
        console.error('Get all balances error:', error);
        res.status(500).json({ error: 'Failed to fetch balances' });
    }
};

// Upload Leave Attachment
export const uploadAttachment = async (req: AuthRequest, res: Response) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        // Return the relative path/URL for database storage via StorageService
        const safeName = req.file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_');
        const fileName = `leaves/${req.userId}_${Date.now()}_${safeName}`;

        const fileUrl = await StorageService.uploadFile(req.file.buffer, fileName, req.file.mimetype);

        res.json({ filePath: fileUrl });
    } catch (error) {
        console.error('Upload attachment error:', error);
        res.status(500).json({ error: 'Failed to upload attachment' });
    }
};

