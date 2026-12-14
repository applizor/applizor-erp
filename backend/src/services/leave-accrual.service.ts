import prisma from '../prisma/client';
import { seedLeaveBalance, isMonthlyAccrualType, roundLeaveDays } from './leave-balance.service';

export class LeaveAccrualService {
    /**
     * Run monthly accrual for all employees and relevant leave types
     * This adds leave days based on the monthly rate (e.g., 1.5 days/month)
     */
    async processMonthlyAccruals() {
        const now = new Date();
        // Shift back 1 day to ensure we get the year/month of the month that just ended
        const d = new Date(now.getTime());
        d.setDate(d.getDate() - 1);

        const year = d.getFullYear();
        const month = d.getMonth() + 1; // 1-indexed month of the completed month

        console.log(`[LeaveAccrual] Starting monthly accrual for ${month}/${year}`);

        // Get all leave types that support monthly accrual (consistent case-insensitive match)
        const allLeaveTypes = await prisma.leaveType.findMany();
        const accrualLeaveTypes = allLeaveTypes.filter((lt) => isMonthlyAccrualType(lt.accrualType));

        const monthStart = new Date(year, month - 1, 1);
        const monthEnd = new Date(year, month, 0);
        const daysInMonth = monthEnd.getDate();

        for (const leaveType of accrualLeaveTypes) {
            console.log(`[LeaveAccrual] Processing leave type: ${leaveType.name} (Rate: ${leaveType.accrualRate})`);

            // Get all active employees
            const employees = await prisma.employee.findMany({
                where: {
                    status: 'active',
                    // Filter by department if specified
                    ...(leaveType.departmentIds.length > 0 ? { departmentId: { in: leaveType.departmentIds } } : {}),
                    // Filter by position if specified
                    ...(leaveType.positionIds.length > 0 ? { positionId: { in: leaveType.positionIds } } : {}),
                }
            });

            for (const employee of employees) {
                try {
                    // Item 5: eligibility max(dateOfJoining, accrualStartMonth) se.
                    // Joining ya accrual start ke baad hi, aur partial month par pro-rata.
                    const joinDate = employee.dateOfJoining ? new Date(employee.dateOfJoining) : null;
                    const accrualStart = new Date(year, Math.max(0, (Number(leaveType.accrualStartMonth) || 1) - 1), 1);
                    const eligibleFrom = joinDate && joinDate > accrualStart ? joinDate : accrualStart;

                    if (eligibleFrom > monthEnd) continue;

                    let fraction = 1;
                    if (eligibleFrom > monthStart) {
                        const eligibleDays = daysInMonth - (eligibleFrom.getDate() - 1);
                        fraction = eligibleDays / daysInMonth;
                    }
                    if (fraction <= 0) continue;

                    // Check if already accrued for this month
                    const existingAccrual = await prisma.leaveAccrual.findUnique({
                        where: {
                            employeeId_leaveTypeId_year_month: {
                                employeeId: employee.id,
                                leaveTypeId: leaveType.id,
                                year,
                                month
                            }
                        }
                    });

                    if (existingAccrual) {
                        continue;
                    }

                    // Calculate total accrued so far this year to check against maxAccrual
                    const stats = await prisma.leaveAccrual.aggregate({
                        where: {
                            employeeId: employee.id,
                            leaveTypeId: leaveType.id,
                            year
                        },
                        _sum: {
                            accruedDays: true
                        }
                    });

                    const accruedSoFar = stats._sum.accruedDays || 0;

                    // If maxAccrual is set ( > 0) and we already reached it, skip
                    if (leaveType.maxAccrual > 0 && accruedSoFar >= leaveType.maxAccrual) {
                        console.log(`[LeaveAccrual] Max accrual reached for ${employee.email} (${accruedSoFar}/${leaveType.maxAccrual})`);
                        continue;
                    }

                    // Partial month pro-rata, phir maxAccrual cap
                    let daysToAccrue = roundLeaveDays(leaveType.accrualRate * fraction);
                    if (leaveType.maxAccrual > 0 && accruedSoFar + daysToAccrue > leaveType.maxAccrual) {
                        daysToAccrue = roundLeaveDays(leaveType.maxAccrual - accruedSoFar);
                    }

                    if (daysToAccrue <= 0) continue;

                    // C-14: accrual row aur balance update ek hi transaction me (crash par dono rollback,
                    // rerun par duplicate nahi kyunki unique(employee,type,year,month) constraint hai).
                    await prisma.$transaction(async (tx) => {
                        await tx.leaveAccrual.create({
                            data: {
                                employeeId: employee.id,
                                leaveTypeId: leaveType.id,
                                year,
                                month,
                                accruedDays: daysToAccrue,
                                totalAccrued: accruedSoFar + daysToAccrue
                            }
                        });

                        // Find-or-create canonical seeding se, phir days add
                        const balance = await seedLeaveBalance(tx, {
                            employeeId: employee.id,
                            leaveType,
                            year,
                        });
                        await tx.employeeLeaveBalance.update({
                            where: { id: balance.id },
                            data: { allocated: { increment: daysToAccrue } }
                        });
                    });

                    console.log(`[LeaveAccrual] Accrued ${daysToAccrue} days for ${employee.email} (${leaveType.name})`);
                } catch (err: any) {
                    // Concurrent run ne pehle hi accrual bana diya -> unique violation, skip
                    if (err?.code === 'P2002') continue;
                    console.error(`[LeaveAccrual] Error for employee ${employee.email}:`, err);
                }
            }
        }

        console.log(`[LeaveAccrual] Monthly accrual finished`);
    }

    /**
     * Finds employees whose probation has ended and applies confirmation bonuses
     */
    async processProbationConfirmations() {
        const now = new Date();
        const year = now.getFullYear();

        console.log(`[LeaveAccrual] Checking for probation completions...`);

        // Find employees whose probation has ended but not yet processed
        const completedProbations = await prisma.employee.findMany({
            where: {
                status: 'active',
                probationProcessed: false,
                probationEndDate: {
                    lte: now
                }
            }
        });

        console.log(`[LeaveAccrual] Found ${completedProbations.length} employees completing probation.`);

        // Find all leave types that have a confirmation bonus
        const bonusLeaveTypes = await prisma.leaveType.findMany({
            where: {
                confirmationBonus: {
                    gt: 0
                }
            }
        });

        for (const employee of completedProbations) {
            try {
                // C-14: bonuses aur probationProcessed flag ek hi transaction me.
                await prisma.$transaction(async (tx) => {
                    // Flag pehle claim karo (conditional) taaki concurrent rerun double-bonus na de.
                    // Agar baad me bonus fail ho to tx rollback flag bhi wapas kar dega.
                    const claimed = await tx.employee.updateMany({
                        where: { id: employee.id, probationProcessed: false },
                        data: { probationProcessed: true }
                    });
                    if (claimed.count === 0) return;

                    for (const leaveType of bonusLeaveTypes) {
                        // Check if applicable to this employee (dept/pos)
                        const deptMatch = leaveType.departmentIds.length === 0 ||
                            (employee.departmentId && leaveType.departmentIds.includes(employee.departmentId));
                        const posMatch = leaveType.positionIds.length === 0 ||
                            (employee.positionId && leaveType.positionIds.includes(employee.positionId));

                        if (!deptMatch || !posMatch) continue;

                        const bonus = leaveType.confirmationBonus;
                        console.log(`[LeaveAccrual] Applying ${bonus} days bonus (${leaveType.name}) to ${employee.email}`);

                        const balance = await seedLeaveBalance(tx, {
                            employeeId: employee.id,
                            leaveType,
                            year,
                        });
                        await tx.employeeLeaveBalance.update({
                            where: { id: balance.id },
                            data: { allocated: { increment: bonus } }
                        });
                    }
                });

                console.log(`[LeaveAccrual] Confirmation processed for ${employee.email}`);
            } catch (err) {
                console.error(`[LeaveAccrual] Error processing confirmation for ${employee.email}:`, err);
            }
        }
    }
}

export const leaveAccrualService = new LeaveAccrualService();
