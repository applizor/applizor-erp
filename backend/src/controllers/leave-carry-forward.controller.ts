
import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import { seedLeaveBalance } from '../services/leave-balance.service';

export const processCarryForward = async (req: AuthRequest, res: Response) => {
    try {
        // C-13: carry-forward ek privileged operation hai
        if (!PermissionService.hasBasicPermission(req.user, 'Leave', 'update')) {
            return res.status(403).json({ error: 'Access denied: No permission to process carry forward.' });
        }

        const { year } = req.body;
        const currentYear = year || new Date().getFullYear();
        const previousYear = currentYear - 1;

        console.log(`Processing carry forward for ${previousYear} -> ${currentYear}`);

        // Poora logic ek transaction me (crash par adha-adhoora carry-forward na bache)
        const results = await prisma.$transaction(async (tx) => {
            // 1. Get all employees for this company
            const employees = await tx.employee.findMany({
                where: { status: 'active', companyId: req.user!.companyId }
            });

            // 2. Get all leave types with carry forward enabled
            const leaveTypes = await tx.leaveType.findMany({
                where: { carryForward: true }
            });

            const results: any[] = [];

            for (const emp of employees) {
                for (const type of leaveTypes) {
                    // C-13: remaining prior-year BALANCE rows se: Σ(allocated + carriedOver − used).
                    // (LeaveRequest aggregate nahi — accruals/carry-over/manual allocations sab included.)
                    const priorBalances = await tx.employeeLeaveBalance.findMany({
                        where: {
                            employeeId: emp.id,
                            leaveTypeId: type.id,
                            year: previousYear
                        }
                    });

                    const remaining = priorBalances.reduce(
                        (sum, b) => sum + (b.allocated + b.carriedOver - b.used),
                        0
                    );

                    // Cap: maxCarryForward > 0 ? min(remaining, cap) : remaining; negative => 0
                    const carryOver = Math.max(0, type.maxCarryForward > 0
                        ? Math.min(remaining, type.maxCarryForward)
                        : remaining);

                    // Current-year row: canonical seeding (existing row preserve, naya row canonical
                    // precedence se: monthly => 0, probation quota, DOJ pro-rata),
                    // phir sirf carriedOver update — allocated kabhi reset nahi hota.
                    const currentBalance = await seedLeaveBalance(tx, {
                        employeeId: emp.id,
                        leaveType: type,
                        year: currentYear
                    });
                    const updatedBalance = await tx.employeeLeaveBalance.update({
                        where: { id: currentBalance.id },
                        data: { carriedOver: carryOver }
                    });

                    results.push({
                        employee: emp.firstName,
                        leaveType: type.name,
                        previousYearUsage: priorBalances.reduce((sum, b) => sum + b.used, 0),
                        carriedOver: carryOver,
                        newTotal: updatedBalance.allocated + carryOver
                    });
                }
            }

            return results;
        });

        res.json({
            message: 'Carry forward processing complete',
            results
        });

    } catch (error: any) {
        console.error('Carry forward error:', error);
        res.status(500).json({ error: 'Failed to process carry forward' });
    }
};
