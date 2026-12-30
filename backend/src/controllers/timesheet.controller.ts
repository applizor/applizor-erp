import { Response } from 'express';
import Papa from 'papaparse';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { NotificationService } from '../services/notification.service';
import { escapeCsvFormula, withCsvBom } from '../utils/csv';

// Phase A (T4b): timer ownership — caller sirf apna timer pause/resume/stop kar sakta hai,
// ya global Timesheet/update scope (all) wala manager.
async function resolveCallerEmployeeId(req: AuthRequest): Promise<string | undefined> {
    const fromUser = (req.user as any)?.employee?.id;
    if (fromUser) return fromUser;
    const emp = await prisma.employee.findUnique({ where: { userId: req.user!.id }, select: { id: true } });
    return emp?.id;
}

async function callerCanManageTimer(req: AuthRequest, timerEmployeeId: string): Promise<boolean> {
    const callerEmployeeId = await resolveCallerEmployeeId(req);
    if (callerEmployeeId && timerEmployeeId === callerEmployeeId) return true;
    const scope: any = PermissionService.getPermissionScope(req.user, 'Timesheet', 'update');
    return !!scope?.all;
}

export const createTimeEntry = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        const user = req.user;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // ✅ Check create permission
        if (!PermissionService.hasBasicPermission(user, 'Timesheet', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Timesheet' });
        }

        const { projectId, taskId, date, startTime, endTime, hours, description, isBillable, billable } = req.body;

        const employeeId = user.employee?.id;
        if (!employeeId) return res.status(400).json({ error: 'Employee profile not found' });

        // Validation
        if (!date || hours === undefined || hours === null || hours === '') {
            return res.status(400).json({ error: 'Date and Hours are required' });
        }
        const hoursNum = Number(hours);
        if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
            return res.status(400).json({ error: 'Hours must be a positive number' });
        }

        const updateScope = PermissionService.getPermissionScope(user, 'Timesheet', 'update');
        const canOverrideBillable = !!updateScope.all;
        let resolvedBillable = true;
        if (projectId) {
            const project = await prisma.project.findFirst({
                where: { id: projectId, companyId: user.companyId },
                select: { isBillable: true }
            });
            if (project) resolvedBillable = project.isBillable !== false;
        }
        if (canOverrideBillable) {
            if (typeof isBillable === 'boolean') resolvedBillable = isBillable;
            else if (typeof billable === 'boolean') resolvedBillable = billable;
        }

        const timesheet = await prisma.timesheet.create({
            data: {
                companyId: user.companyId,
                employeeId,
                projectId: projectId || null,
                taskId: taskId || null,
                date: new Date(date),
                startTime: startTime ? new Date(startTime) : null,
                endTime: endTime ? new Date(endTime) : null,
                hours: hoursNum,
                description: description || null,
                isBillable: resolvedBillable,
                status: 'draft'
            },
            include: {
                project: { select: { id: true, name: true } },
                task: { select: { id: true, title: true } },
                employee: { select: { id: true, firstName: true, lastName: true, email: true } }
            }
        });

        // Real-time Update (Refresh Task spent hours)
        if (taskId && projectId) {
            const { NotificationService } = await import('../services/notification.service');
            NotificationService.emitProjectUpdate(projectId, 'TASK_UPDATED', { id: taskId, projectId });
        }

        res.status(201).json(timesheet);

    } catch (error: any) {
        console.error(error);
        res.status(500).json({ error: 'Failed to create time entry' });
    }
};

export const bulkCreateTimeEntries = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        const user = req.user;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // ✅ Check create permission
        if (!PermissionService.hasBasicPermission(user, 'Timesheet', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Timesheet' });
        }

        const { projectId, date, entries } = req.body;

        // Validation
        if (!date || !Array.isArray(entries) || entries.length === 0) {
            return res.status(400).json({ error: 'Date and at least one Entry are required' });
        }
        if (!projectId) {
            return res.status(400).json({ error: 'Project is required' });
        }

        for (const entry of entries) {
            const hoursNum = Number(entry.hours);
            if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
                return res.status(400).json({ error: 'Each entry must have positive hours' });
            }
        }

        const employeeId = user.employee?.id;
        if (!employeeId) {
            return res.status(400).json({ error: 'User must be associated with an employee record to log time' });
        }

        const project = await prisma.project.findFirst({
            where: { id: projectId, companyId: user.companyId },
            select: { id: true, isBillable: true }
        });
        if (!project) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // Only company-wide Timesheet managers may override billable; everyone else inherits project.isBillable
        const updateScope = PermissionService.getPermissionScope(user, 'Timesheet', 'update');
        const canOverrideBillable = !!updateScope.all;
        const projectBillableDefault = project.isBillable !== false;

        // Use transaction to ensure all or nothing
        const results = await prisma.$transaction(
            entries.map((entry: any) => {
                let isBillable = projectBillableDefault;
                if (canOverrideBillable) {
                    if (typeof entry.isBillable === 'boolean') isBillable = entry.isBillable;
                    else if (typeof entry.billable === 'boolean') isBillable = entry.billable;
                }
                return prisma.timesheet.create({
                    data: {
                        companyId: user.companyId,
                        employeeId,
                        projectId,
                        taskId: entry.taskId || null,
                        date: new Date(date),
                        hours: Number(entry.hours),
                        description: entry.description || null,
                        isBillable,
                        status: 'draft'
                    },
                    include: {
                        project: { select: { id: true, name: true } },
                        task: { select: { id: true, title: true } },
                        employee: { select: { id: true, firstName: true, lastName: true, email: true } }
                    }
                });
            })
        );

        // Real-time Update (Refresh Task spent hours)
        const taskIds = [...new Set(entries.map((e: any) => e.taskId).filter(Boolean))];
        if (taskIds.length > 0 && projectId) {
            const { NotificationService } = await import('../services/notification.service');
            taskIds.forEach(id => {
                NotificationService.emitProjectUpdate(projectId, 'TASK_UPDATED', { id, projectId });
            });
        }

        res.status(201).json(results);

    } catch (error: any) {
        console.error('Bulk Create Error:', error);
        res.status(500).json({ error: 'Failed to create bulk time entries' });
    }
};

type TimesheetListWhere = { where: any } | 'forbidden' | 'empty';

/**
 * P3b: timesheet list aur CSV export dono ke liye same scope + filters.
 * `forbidden` = no read permission, `empty` = scope me kuch nahi.
 */
async function buildTimesheetListWhere(req: AuthRequest): Promise<TimesheetListWhere> {
    const user = req.user;

    // ✅ Check read permission
    if (!PermissionService.hasBasicPermission(user, 'Timesheet', 'read')) {
        return 'forbidden';
    }

    const scope = PermissionService.getPermissionScope(user, 'Timesheet', 'read');
    const where: any = { companyId: user.companyId };
    let managedProjectIds: string[] = [];

    if (scope.all) {
        // view all
    } else if (scope.owned || scope.added) {
        // Own entries + timesheets on projects where user is manager/admin (for approvals)
        if (!user.employee) return 'empty';
        const memberships = await prisma.projectMember.findMany({
            where: {
                employeeId: user.employee.id,
                role: { in: ['manager', 'admin'] }
            },
            select: { projectId: true }
        });
        managedProjectIds = memberships.map(m => m.projectId);
        if (managedProjectIds.length > 0) {
            where.OR = [
                { employeeId: user.employee.id },
                { projectId: { in: managedProjectIds } }
            ];
        } else {
            where.employeeId = user.employee.id;
        }
    } else {
        // none
        return 'empty';
    }

    const { projectId, taskId, startDate, endDate, employeeId, search } = req.query;

    if (projectId) where.projectId = String(projectId);
    if (taskId) where.taskId = String(taskId);
    if (req.query.status) where.status = String(req.query.status);
    // Allow employee filter for global scope, or managers within their projects
    if (employeeId) {
        if (scope.all || managedProjectIds.length > 0) {
            where.employeeId = String(employeeId);
        }
    }

    if (startDate || endDate) {
        where.date = {};
        if (startDate) {
            const start = new Date(String(startDate));
            start.setHours(0, 0, 0, 0);
            where.date.gte = start;
        }
        if (endDate) {
            const end = new Date(String(endDate));
            end.setHours(23, 59, 59, 999);
            where.date.lte = end;
        }
    }

    const searchTerm = typeof search === 'string' ? search.trim() : '';
    if (searchTerm) {
        where.AND = [
            ...(where.AND || []),
            {
                OR: [
                    { description: { contains: searchTerm, mode: 'insensitive' } },
                    { project: { name: { contains: searchTerm, mode: 'insensitive' } } },
                    { task: { title: { contains: searchTerm, mode: 'insensitive' } } },
                    { employee: { firstName: { contains: searchTerm, mode: 'insensitive' } } },
                    { employee: { lastName: { contains: searchTerm, mode: 'insensitive' } } },
                ]
            }
        ];
    }

    return { where };
}

export const getTimesheets = async (req: AuthRequest, res: Response) => {
    try {
        const built = await buildTimesheetListWhere(req);
        if (built === 'forbidden') {
            return res.status(403).json({ error: 'Access denied: No read rights for Timesheet' });
        }
        if (built === 'empty') return res.json([]);
        const { where } = built;

        const { page, limit, sort } = req.query;

        const p = page ? parseInt(page as string) : 1;
        const l = limit ? Math.min(500, parseInt(limit as string)) : 50;
        const skip = (p - 1) * l;

        // Default: work date DESC, then most recently updated
        const orderBy =
            sort === 'updatedAt'
                ? [{ updatedAt: 'desc' as const }, { date: 'desc' as const }]
                : [{ date: 'desc' as const }, { updatedAt: 'desc' as const }];

        const [timesheets, totalCount] = await Promise.all([
            prisma.timesheet.findMany({
                where,
                include: {
                    project: { select: { id: true, name: true } },
                    task: { select: { id: true, title: true } },
                    employee: { select: { id: true, firstName: true, lastName: true, email: true } }
                },
                orderBy,
                take: l,
                skip
            }),
            prisma.timesheet.count({ where })
        ]);

        res.json({
            data: timesheets,
            pagination: {
                total: totalCount,
                page: p,
                limit: l,
                totalPages: Math.ceil(totalCount / l)
            }
        });

    } catch (error) {
        console.error(error);
        res.status(500).json({ error: 'Failed to fetch timesheets' });
    }
};

/**
 * P3b (audit P3 item 30): timesheet CSV export.
 * Same scope + filters as getTimesheets (`?status=` yahan bhi lagta hai), sirf safe columns.
 */
export const exportTimesheetsCsv = async (req: AuthRequest, res: Response) => {
    try {
        const built = await buildTimesheetListWhere(req);
        if (built === 'forbidden') {
            return res.status(403).json({ error: 'Access denied: No read rights for Timesheet' });
        }

        const timesheets = built === 'empty' ? [] : await prisma.timesheet.findMany({
            where: built.where,
            include: {
                project: { select: { name: true } },
                task: { select: { title: true } },
                employee: { select: { firstName: true, lastName: true, email: true } },
            },
            orderBy: [{ date: 'desc' }, { updatedAt: 'desc' }],
            take: 5000,
        });

        const columns = ['id', 'date', 'employee', 'email', 'project', 'task', 'hours', 'billable', 'status'];
        const rows = timesheets.map(entry => ({
            id: escapeCsvFormula(entry.id),
            date: entry.date.toISOString().slice(0, 10),
            employee: escapeCsvFormula(`${entry.employee?.firstName || ''} ${entry.employee?.lastName || ''}`.trim()),
            email: escapeCsvFormula(entry.employee?.email || ''),
            project: escapeCsvFormula(entry.project?.name || ''),
            task: escapeCsvFormula(entry.task?.title || ''),
            hours: Number(entry.hours),
            billable: entry.isBillable,
            status: escapeCsvFormula(entry.status),
        }));
        const csv = rows.length > 0 ? Papa.unparse(rows, { columns }) : columns.join(',') + '\n';

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=timesheets_export.csv');
        if (timesheets.length >= 5000) res.setHeader('X-Export-Truncated', 'true');
        return res.send(withCsvBom(csv));
    } catch (error) {
        res.status(500).json({ error: 'Failed to export timesheets' });
    }
};

export const updateTimeEntry = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Timesheet', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights' });
        }

        const entry = await prisma.timesheet.findFirst({
            where: { id, companyId: user.companyId }
        });
        if (!entry) return res.status(404).json({ error: 'Entry not found' });

        const scope = PermissionService.getPermissionScope(user, 'Timesheet', 'update');

        // Block if not all and not owned
        if (!scope.all) {
            if (scope.owned || scope.added) {
                if (entry.employeeId !== user.employee?.id) {
                    return res.status(403).json({ error: 'Access denied: You can only update your own timesheets' });
                }
            } else {
                return res.status(403).json({ error: 'Access denied' });
            }
        }

        const { hours, description, date, startTime, endTime, taskId, projectId, isBillable, billable, status } = req.body;

        // Only allow editing draft/rejected entries unless user has global update scope
        if (!scope.all && entry.status !== 'draft' && entry.status !== 'rejected') {
            return res.status(403).json({ error: 'Only draft or rejected entries can be edited' });
        }

        const data: any = {};
        if (hours !== undefined && hours !== null && hours !== '') {
            const hoursNum = Number(hours);
            if (!Number.isFinite(hoursNum) || hoursNum <= 0) {
                return res.status(400).json({ error: 'Hours must be a positive number' });
            }
            data.hours = hoursNum;
        }
        if (description !== undefined) data.description = description;
        if (date) data.date = new Date(date);
        if (startTime !== undefined) data.startTime = startTime ? new Date(startTime) : null;
        if (endTime !== undefined) data.endTime = endTime ? new Date(endTime) : null;
        if (taskId !== undefined) data.taskId = taskId || null;
        if (projectId !== undefined) data.projectId = projectId || null;
        // Only company-wide managers may change billable on update
        if (scope.all) {
            if (typeof isBillable === 'boolean') data.isBillable = isBillable;
            else if (typeof billable === 'boolean') data.isBillable = billable;
        }
        // Re-open rejected entries to draft when edited
        if (entry.status === 'rejected') data.status = 'draft';
        else if (status === 'draft' && entry.status === 'rejected') data.status = 'draft';

        const updated = await prisma.timesheet.update({
            where: { id },
            data,
            include: {
                project: { select: { id: true, name: true } },
                task: { select: { id: true, title: true } },
                employee: { select: { id: true, firstName: true, lastName: true, email: true } }
            }
        });

        // Real-time Update (Refresh Task spent hours)
        if (updated.taskId && updated.projectId) {
            const { NotificationService } = await import('../services/notification.service');
            NotificationService.emitProjectUpdate(updated.projectId, 'TASK_UPDATED', { id: updated.taskId, projectId: updated.projectId });
        }

        res.json(updated);

    } catch (error) {
        res.status(500).json({ error: 'Failed to update timesheet' });
    }
};

export const deleteTimeEntry = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;

        if (!PermissionService.hasBasicPermission(user, 'Timesheet', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights' });
        }

        const entry = await prisma.timesheet.findFirst({
            where: { id, companyId: user.companyId }
        });
        if (!entry) return res.status(404).json({ error: 'Entry not found' });

        const scope = PermissionService.getPermissionScope(user, 'Timesheet', 'delete');

        if (!scope.all) {
            if (scope.owned || scope.added) {
                if (entry.employeeId !== user.employee?.id) {
                    return res.status(403).json({ error: 'Access denied: You can only delete your own timesheets' });
                }
            } else {
                return res.status(403).json({ error: 'Access denied' });
            }
        }

        await prisma.timesheet.delete({ where: { id } });

        // Real-time Update (Refresh Task spent hours)
        if (entry.taskId && entry.projectId) {
            const { NotificationService } = await import('../services/notification.service');
            NotificationService.emitProjectUpdate(entry.projectId, 'TASK_UPDATED', { id: entry.taskId, projectId: entry.projectId });
        }

        res.json({ message: 'Deleted successfully' });

    } catch (error) {
        res.status(500).json({ error: 'Failed to delete timesheet' });
    }
};

export const startTimer = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const employeeId = user.employee?.id;
        if (!employeeId) return res.status(400).json({ error: 'Employee profile not found' });

        const { projectId, taskId } = req.body;
        if (!projectId) return res.status(400).json({ error: 'ProjectId is required' });

        const resolvedTaskId = taskId || null;

        // Read-then-create race band: per-employee advisory lock ek transaction ke andar,
        // plus DB backstop (partial unique index on active_timers(employeeId) WHERE isPaused = false).
        let timer: any;
        try {
            timer = await prisma.$transaction(async (tx) => {
                await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${employeeId}))`;

                // 1. Auto-pause any currently running (not paused) timers for this employee
                const runningTimers = await tx.activeTimer.findMany({
                    where: { employeeId, isPaused: false }
                });

                for (const running of runningTimers) {
                    // If it's the exact same task already running, just return it
                    if (running.taskId === resolvedTaskId && running.projectId === projectId) {
                        return running;
                    }

                    // Calculate additional accumulated time
                    const additionalSecs = Math.max(0, Math.floor((Date.now() - running.startTime.getTime()) / 1000));

                    await tx.activeTimer.update({
                        where: { id: running.id },
                        data: {
                            isPaused: true,
                            accumulatedTime: running.accumulatedTime + additionalSecs
                        }
                    });
                }

                // 2. Start or Resume the requested timer
                // Check if a paused timer already exists for this task
                const existingTimer = await tx.activeTimer.findFirst({
                    where: { employeeId, projectId, taskId: resolvedTaskId }
                });

                if (existingTimer) {
                    // Resume it
                    return tx.activeTimer.update({
                        where: { id: existingTimer.id },
                        data: {
                            isPaused: false,
                            startTime: new Date()
                        }
                    });
                }

                return await tx.activeTimer.create({
                    data: {
                        companyId: user.companyId,
                        employeeId,
                        projectId,
                        taskId: resolvedTaskId,
                        startTime: new Date(),
                        isPaused: false,
                        accumulatedTime: 0
                    }
                });
            });
        } catch (createError: any) {
            // P2002 ko aborted transaction ke andar handle nahi karte (Postgres tx abort ho jati hai).
            // Outer client se winner re-read karo (precedent: invoice.service.ts number collision).
            if (createError?.code === 'P2002') {
                const winner = await prisma.activeTimer.findFirst({ where: { employeeId, isPaused: false } });
                if (!winner) throw createError;
                timer = winner;
            } else {
                throw createError;
            }
        }

        // Real-time Update for both project and tasks
        NotificationService.emitProjectUpdate(projectId, 'TIMER_UPDATED', { employeeId, timer });
        if (resolvedTaskId) {
            NotificationService.emitProjectUpdate(projectId, 'TASK_UPDATED', { id: resolvedTaskId, projectId });
        }

        res.status(200).json({ ...timer, serverTime: new Date() });
    } catch (error) {
        console.error('Start Timer Error:', error);
        res.status(500).json({ error: 'Failed to start timer' });
    }
};

export const getActiveTimer = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const employeeId = user.employee?.id;
        if (!employeeId) return res.status(400).json({ error: 'Employee profile not found' });

        const activeTimer = await prisma.activeTimer.findFirst({
            where: { employeeId, isPaused: false }, // Only get the currently running one
            include: {
                project: { select: { name: true } },
                task: { select: { title: true } }
            }
        });

        // Also return all timers (including paused ones) for the task view if needed
        // But for the global bar, we just want the active one
        res.status(200).json(activeTimer ? { ...activeTimer, serverTime: new Date() } : null);
    } catch (error) {
        console.error('Get Active Timer Error:', error);
        res.status(500).json({ error: 'Failed to fetch active timer' });
    }
};

export const getTaskTimers = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const employeeId = user.employee?.id;
        if (!employeeId) return res.status(400).json({ error: 'Employee profile not found' });

        const { taskId } = req.params;

        const timer = await prisma.activeTimer.findFirst({
            where: { employeeId, taskId }
        });

        res.json(timer ? { ...timer, serverTime: new Date() } : null);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch task timers' });
    }
};

export const pauseTimer = async (req: AuthRequest, res: Response) => {
    try {
        const { id: timerId } = req.params;
        const timer = await prisma.activeTimer.findFirst({
            where: { id: timerId, companyId: req.user!.companyId }
        });
        if (!timer) return res.status(404).json({ error: 'Timer not found' });
        if (!(await callerCanManageTimer(req, timer.employeeId))) {
            return res.status(403).json({ error: 'Access denied: Timer belongs to another employee' });
        }

        if (timer.isPaused) return res.json(timer);

        const now = new Date();
        const additionalSecs = Math.floor((now.getTime() - timer.startTime.getTime()) / 1000);

        const updated = await prisma.activeTimer.update({
            where: { id: timerId },
            data: {
                isPaused: true,
                accumulatedTime: timer.accumulatedTime + additionalSecs
            }
        });

        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(timer.projectId, 'TIMER_UPDATED', { employeeId: timer.employeeId, timer: updated });

        res.json({ ...updated, serverTime: new Date() });
    } catch (error) {
        res.status(500).json({ error: 'Failed to pause timer' });
    }
};

export const resumeTimer = async (req: AuthRequest, res: Response) => {
    try {
        const { id: timerId } = req.params;
        const timer = await prisma.activeTimer.findFirst({
            where: { id: timerId, companyId: req.user!.companyId }
        });
        if (!timer) return res.status(404).json({ error: 'Timer not found' });
        if (!(await callerCanManageTimer(req, timer.employeeId))) {
            return res.status(403).json({ error: 'Access denied: Timer belongs to another employee' });
        }

        if (!timer.isPaused) return res.json(timer);

        // Resume bhi per-employee advisory lock ke andar: resume-vs-start race me
        // partial unique index (isPaused = false) violate hi na ho.
        const updated = await prisma.$transaction(async (tx) => {
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${timer.employeeId}))`;

            // Auto-pause others WITH elapsed accumulation (pehle seconds kho jate the)
            const otherRunning = await tx.activeTimer.findMany({
                where: { employeeId: timer.employeeId, isPaused: false, id: { not: timerId } }
            });
            const nowForOthers = new Date();
            for (const other of otherRunning) {
                const additionalSecs = Math.max(0, Math.floor((nowForOthers.getTime() - other.startTime.getTime()) / 1000));
                await tx.activeTimer.update({
                    where: { id: other.id },
                    data: { isPaused: true, accumulatedTime: other.accumulatedTime + additionalSecs }
                });
            }

            return tx.activeTimer.update({
                where: { id: timerId },
                data: {
                    isPaused: false,
                    startTime: new Date()
                }
            });
        });

        NotificationService.emitProjectUpdate(timer.projectId, 'TIMER_UPDATED', { employeeId: timer.employeeId, timer: updated });

        res.json({ ...updated, serverTime: new Date() });
    } catch (error) {
        res.status(500).json({ error: 'Failed to resume timer' });
    }
};

export const stopTimer = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const employeeId = user.employee?.id;
        if (!employeeId) return res.status(400).json({ error: 'Employee profile not found' });

        const { id: timerId } = req.params;
        const activeTimer = await prisma.activeTimer.findFirst({
            where: { id: timerId, companyId: user.companyId },
            include: {
                task: { select: { title: true } },
                project: { select: { name: true, isBillable: true } }
            }
        });

        if (!activeTimer) {
            return res.status(404).json({ error: 'No active timer found' });
        }
        if (activeTimer.employeeId !== employeeId && !(await callerCanManageTimer(req, activeTimer.employeeId))) {
            return res.status(403).json({ error: 'Access denied: Timer belongs to another employee' });
        }

        // Calculate total duration in hours
        const now = new Date();
        let totalSeconds = activeTimer.accumulatedTime;
        if (!activeTimer.isPaused) {
            totalSeconds += Math.floor((now.getTime() - activeTimer.startTime.getTime()) / 1000);
        }

        let durationHours = parseFloat((totalSeconds / 3600).toFixed(2));

        // Safety cap for runaway timers
        let finalEndTime = now;
        if (durationHours > 12) {
            durationHours = 12;
            // Adjust the actual end time in the database to be start time + 12 hours
            // so it doesn't show 17 hours explicitly in the timesheet view.
            finalEndTime = new Date(activeTimer.startTime.getTime() + (12 * 3600 * 1000));
        }

        const formatClock = (d: Date) =>
            d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', hour12: true });
        const formatDurationLabel = (hours: number) => {
            const totalMins = Math.round(hours * 60);
            const h = Math.floor(totalMins / 60);
            const m = totalMins % 60;
            if (h > 0 && m > 0) return `${h}h ${m}m`;
            if (h > 0) return `${h}h`;
            return `${m}m`;
        };
        const taskLabel = activeTimer.task?.title?.trim();
        const projectLabel = activeTimer.project?.name?.trim();
        const workLabel = taskLabel
            ? `Timer: ${taskLabel}`
            : projectLabel
              ? `Timer: ${projectLabel}`
              : 'Timer session';
        const description = `${workLabel} (${formatDurationLabel(durationHours)}, ${formatClock(activeTimer.startTime)} – ${formatClock(finalEndTime)})`;
        const resolvedBillable = activeTimer.project?.isBillable !== false;

        // Create Timesheet entry automatically
        let timesheetEntry = null;
        if (durationHours > 0) {
            timesheetEntry = await prisma.timesheet.create({
                data: {
                    companyId: user.companyId,
                    employeeId,
                    projectId: activeTimer.projectId,
                    taskId: activeTimer.taskId,
                    date: new Date(),
                    startTime: activeTimer.startTime, 
                    endTime: finalEndTime,
                    hours: durationHours,
                    description,
                    isBillable: resolvedBillable,
                    status: 'draft' // Default to draft
                }
            });
        }

        // Delete active timer
        await prisma.activeTimer.delete({
            where: { id: timerId }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(activeTimer.projectId, 'TIMER_UPDATED', { employeeId, timer: null });
        if (activeTimer.taskId) {
            NotificationService.emitProjectUpdate(activeTimer.projectId, 'TASK_UPDATED', { id: activeTimer.taskId, projectId: activeTimer.projectId });
        }

        res.status(200).json({
            ...activeTimer,
            endTime: now,
            durationHours: Number(durationHours),
            loggedEntry: timesheetEntry
        });
    } catch (error) {
        console.error('Stop Timer Error:', error);
        res.status(500).json({ error: 'Failed to stop timer' });
    }
};

// --- Approval Workflow ---

type TimesheetDecision = {
    entries: Array<{ id: string; employeeId: string; projectId: string | null; status: string; taskId: string | null }>;
    actionable: string[];
    denied: string[];
    ignored: string[];
};

/**
 * Approve/reject ke liye per-entry classification.
 * - Ek hi findMany membership checks ke liye (N+1 band).
 * - self-approval denied.
 * - already processed entries ignored (silent partial nahi).
 */
async function classifyTimesheetDecisions(
    req: AuthRequest,
    ids: unknown[],
    hasGlobalPermission: boolean
): Promise<TimesheetDecision> {
    const uniqueIds = [...new Set(ids.map(String))];

    const entries = await prisma.timesheet.findMany({
        where: { id: { in: uniqueIds }, companyId: req.user!.companyId },
        select: { id: true, employeeId: true, projectId: true, status: true, taskId: true }
    });
    const byId = new Map(entries.map(e => [e.id, e]));

    const callerEmployeeId = await resolveCallerEmployeeId(req);

    let managedProjectIds = new Set<string>();
    if (!hasGlobalPermission) {
        const projectIds = [...new Set(entries.map(e => e.projectId).filter((id): id is string => !!id))];
        if (callerEmployeeId && projectIds.length > 0) {
            const memberships = await prisma.projectMember.findMany({
                where: {
                    employeeId: callerEmployeeId,
                    projectId: { in: projectIds },
                    role: { in: ['manager', 'admin'] }
                },
                select: { projectId: true }
            });
            managedProjectIds = new Set(memberships.map(m => m.projectId));
        }
    }

    const actionable: string[] = [];
    const denied: string[] = [];
    const ignored: string[] = [];

    for (const id of uniqueIds) {
        const entry = byId.get(id);
        if (!entry) { denied.push(id); continue; }
        if (entry.status !== 'submitted') { ignored.push(id); continue; }
        if (callerEmployeeId && entry.employeeId === callerEmployeeId) { denied.push(id); continue; }
        if (!hasGlobalPermission && (!entry.projectId || !managedProjectIds.has(entry.projectId))) {
            denied.push(id); continue;
        }
        actionable.push(id);
    }

    return { entries, actionable, denied, ignored };
}

function emitTimesheetEvents(
    entries: TimesheetDecision['entries'],
    ids: string[],
    event: 'TIMESHEET_APPROVED' | 'TIMESHEET_REJECTED',
    status: 'approved' | 'rejected',
    companyId: string
) {
    const projectIds = [...new Set(
        entries.filter(e => ids.includes(e.id) && e.projectId).map(e => e.projectId as string)
    )];
    for (const projectId of projectIds) {
        const projectIdsInBatch = entries
            .filter(e => ids.includes(e.id) && e.projectId === projectId)
            .map(e => e.id);
        NotificationService.emitProjectUpdate(projectId, event, { ids: projectIdsInBatch, status }, companyId);
    }
}

/**
 * P3b QA fix: email HTML me user-supplied values (employee/project names) escape
 * hote hain. email.service ka escapeHtml exported nahi hai, isliye same convention
 * yahan local helper ke roop me.
 */
function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch] as string));
}

/**
 * P3b: timesheet submit hone par project managers/admins ko in-app
 * notification + email. Email fire-and-forget hai; poora helper
 * best-effort hai taaki submission kabhi fail na ho.
 */
async function notifyTimesheetApprovers(
    entries: { id: string; projectId: string | null }[],
    submitter: AuthRequest['user'],
    companyId: string,
): Promise<void> {
    try {
        const projectIds = Array.from(new Set(
            entries.map(entry => entry.projectId).filter((id): id is string => !!id)
        ));
        if (projectIds.length === 0) return;

        const [members, projects] = await Promise.all([
            prisma.projectMember.findMany({
                where: { projectId: { in: projectIds }, role: { in: ['manager', 'admin'] } },
                select: {
                    projectId: true,
                    employee: { select: { userId: true, email: true, firstName: true, lastName: true } },
                },
            }),
            prisma.project.findMany({
                where: { id: { in: projectIds } },
                select: { id: true, name: true },
            }),
        ]);

        const projectName = new Map(projects.map(project => [project.id, project.name]));
        const employee = (submitter as any)?.employee;
        const submitterName = employee
            ? `${employee.firstName || ''} ${employee.lastName || ''}`.trim()
            : 'An employee';

        const seen = new Set<string>();
        const emailTargets = new Map<string, { email: string; name: string; projectNames: Set<string> }>();

        for (const member of members) {
            const userId = member.employee?.userId;
            if (!userId) continue;
            const key = `${userId}:${member.projectId}`;
            if (seen.has(key)) continue;
            seen.add(key);

            const projectLabel = projectName.get(member.projectId) || 'a project';
            await NotificationService.createNotification({
                companyId,
                userId,
                title: 'Timesheet submitted for approval',
                message: `${submitterName || 'An employee'} submitted timesheets for ${projectLabel}.`,
                type: 'info',
                link: `/projects/${member.projectId}/timesheets`,
            });

            if (member.employee?.email) {
                const target = emailTargets.get(userId) || {
                    email: member.employee.email,
                    name: `${member.employee.firstName || ''} ${member.employee.lastName || ''}`.trim(),
                    projectNames: new Set<string>(),
                };
                target.projectNames.add(projectLabel);
                emailTargets.set(userId, target);
            }
        }

        if (emailTargets.size === 0) return;
        const emailMod = await import('../services/email.service');
        const { sendEmail } = emailMod;
        const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
        const companyName = typeof (emailMod as any).getCompanyName === 'function'
            ? await (emailMod as any).getCompanyName(companyId)
            : 'Workspace';
        const cardFn = (emailMod as any).renderEmailDataCard;
        const baseFn = (emailMod as any).getBaseTemplate;
        const approvalUrl = `${frontendUrl}/operations/timesheets/approvals`;

        for (const target of emailTargets.values()) {
            const projectList = Array.from(target.projectNames).join(', ');
            const innerContent = `
                <p style="margin:0 0 12px 0;">Hi <strong>${escapeHtml(target.name) || 'there'}</strong>,</p>
                <p style="margin:0 0 16px 0;"><strong>${escapeHtml(submitterName) || 'A team member'}</strong> submitted timesheets that require your approval.</p>
                ${typeof cardFn === 'function'
                    ? cardFn('Submission Summary', [
                          { label: 'Submitted By', valueHtml: escapeHtml(submitterName || 'Team member') },
                          { label: 'Projects', valueHtml: escapeHtml(projectList) },
                          { label: 'Status', valueHtml: '<span class="badge badge-pending">Pending Approval</span>' },
                      ], '#F0F9FF', '#0369A1')
                    : `<p>Projects: <strong>${escapeHtml(projectList)}</strong></p>`}
            `;
            const html = typeof baseFn === 'function'
                ? baseFn('Timesheet Approval Needed', innerContent, companyName, 'Review Timesheets', approvalUrl, {
                      themeKey: 'task',
                      heroLabel: 'Timesheets',
                      heroSub: submitterName || 'Pending submission',
                  })
                : innerContent;
            sendEmail(
                target.email,
                `Timesheet submitted for approval — ${companyName}`,
                html,
                [], undefined, undefined, undefined, true,
                companyId,
                'projects',
            ).catch(error => console.error('Timesheet approver email failed:', error));
        }
    } catch (error) {
        console.error('Timesheet approver notification failed:', error);
    }
}

export const submitTimesheets = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const { ids } = req.body; // Array of timesheet IDs

        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'No timesheets selected for submission' });
        }

        // Notification ke liye sirf wahi entries jo is submit me draft -> submitted jayengi.
        const submittedEntries = await prisma.timesheet.findMany({
            where: {
                id: { in: ids },
                employeeId: user.employee?.id, // Can only submit own
                status: 'draft', // Can only submit drafts
                companyId: user.companyId
            },
            select: { id: true, projectId: true },
        });

        // Update status to 'submitted'
        const result = await prisma.timesheet.updateMany({
            where: {
                id: { in: ids },
                employeeId: user.employee?.id, // Can only submit own
                status: 'draft', // Can only submit drafts
                companyId: user.companyId
            },
            data: {
                status: 'submitted',
                submittedAt: new Date()
            }
        });

        if (result.count > 0 && submittedEntries.length > 0) {
            await notifyTimesheetApprovers(submittedEntries, user, user.companyId);
        }

        res.json({ message: 'Timesheets submitted successfully', count: result.count });
    } catch (error) {
        res.status(500).json({ error: 'Failed to submit timesheets' });
    }
};

export const approveTimesheets = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const { ids } = req.body;

        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'No timesheets selected' });
        }

        // PM-1: basic permission ka matlab global nahi. Company-wide approval sirf
        // tab jab effective scope `all` ho; warna per-entry project manager/admin check.
        const hasGlobalApprovePermission = !!PermissionService.getPermissionScope(user, 'Timesheet', 'update').all;
        const { entries, actionable, denied, ignored } = await classifyTimesheetDecisions(req, ids, hasGlobalApprovePermission);

        if (actionable.length > 0) {
            await prisma.timesheet.updateMany({
                where: {
                    id: { in: actionable },
                    companyId: user.companyId,
                    status: 'submitted' // guard: approve ke beech status badal na jaye
                },
                data: {
                    status: 'approved',
                    approvedBy: user.id,
                    approvedAt: new Date()
                }
            });
            emitTimesheetEvents(entries, actionable, 'TIMESHEET_APPROVED', 'approved', user.companyId);
        }

        res.json({ approved: actionable, denied, ignored });
    } catch (error) {
        res.status(500).json({ error: 'Failed to approve timesheets' });
    }
};

export const rejectTimesheets = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        const { ids, reason } = req.body;

        if (!reason) return res.status(400).json({ error: 'Rejection reason is required' });
        if (!Array.isArray(ids) || ids.length === 0) {
            return res.status(400).json({ error: 'No timesheets selected' });
        }

        // PM-1: basic permission ka matlab global nahi (approve ke same reason).
        const hasGlobalRejectPermission = !!PermissionService.getPermissionScope(user, 'Timesheet', 'update').all;
        const { entries, actionable, denied, ignored } = await classifyTimesheetDecisions(req, ids, hasGlobalRejectPermission);

        if (actionable.length > 0) {
            await prisma.timesheet.updateMany({
                where: {
                    id: { in: actionable },
                    companyId: user.companyId,
                    status: 'submitted' // guard: reject ke beech status badal na jaye
                },
                data: {
                    status: 'rejected',
                    rejectionReason: reason,
                    approvedBy: user.id, // Track who rejected
                    approvedAt: new Date()
                }
            });
            emitTimesheetEvents(entries, actionable, 'TIMESHEET_REJECTED', 'rejected', user.companyId);
        }

        res.json({ rejected: actionable, denied, ignored });
    } catch (error) {
        res.status(500).json({ error: 'Failed to reject timesheets' });
    }
};
