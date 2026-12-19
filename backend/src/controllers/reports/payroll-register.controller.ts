// D10-T7: payroll register CSV export controller.
// Contract: docs/superpowers/specs/2026-12-18-reports-expansion.md §3.4 (+ §3.0 conventions).

import { Response } from 'express';
import prisma from '../../prisma/client';
import { AuthRequest } from '../../middleware/auth';
import { PermissionService } from '../../services/permission.service';
import {
    getPayrollRegister,
    PAYROLL_REGISTER_STATUSES,
    PayrollRegisterStatus,
} from '../../services/payroll-register.service';
import { sendCsv } from '../../utils/report';

/** `all`/empty/absent department = koi filter nahi. */
const parseDepartmentFilter = (value: unknown): string | null => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed === '' || trimmed === 'all' ? null : trimmed;
};

export const exportPayrollRegister = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { month, year, departmentId, status } = req.query;

        if (month === undefined || month === '' || year === undefined || year === '') {
            return res.status(400).json({ error: 'month and year are required' });
        }

        const monthNum = Number(month);
        const yearNum = Number(year);
        if (
            !Number.isInteger(monthNum) || monthNum < 1 || monthNum > 12 ||
            !Number.isInteger(yearNum) || yearNum < 2000 || yearNum > 2100
        ) {
            return res.status(400).json({ error: 'Invalid month or year' });
        }

        const statusParam = typeof status === 'string' && status !== '' ? status : 'all';
        if (!PAYROLL_REGISTER_STATUSES.includes(statusParam as PayrollRegisterStatus)) {
            return res.status(400).json({ error: 'status must be one of draft, processed, paid, all' });
        }

        const scope = PermissionService.getPermissionScope(req.user, 'Payroll', 'read');
        if (!scope.all && !scope.owned && !scope.added) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Owned scope ke liye caller ka employee record; all-scope par lookup ki zaroorat nahi.
        const currentEmployee = !scope.all && scope.owned
            ? await prisma.employee.findUnique({ where: { userId }, select: { id: true } })
            : null;

        const { headers, rows } = await getPayrollRegister({
            companyId: req.user!.companyId,
            month: monthNum,
            year: yearNum,
            departmentId: parseDepartmentFilter(departmentId),
            status: statusParam as PayrollRegisterStatus,
            scope,
            currentEmployeeId: currentEmployee?.id ?? null,
            currentUserId: userId,
        });

        const monthKey = String(monthNum).padStart(2, '0');
        return sendCsv(res, {
            filename: `payroll-register_${yearNum}-${monthKey}.csv`,
            headers,
            rows,
        });
    } catch (error) {
        console.error('Payroll register export error:', error);
        return res.status(500).json({ error: 'Failed to generate payroll register report' });
    }
};
