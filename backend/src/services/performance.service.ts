import prisma from '../prisma/client';

export class PerformanceService {
    /**
     * OKR Progress Aggregator
     * Calculates the overall progress of an OKR based on its Key Results.
     */
    static async updateOKRProgress(okrId: string) {
        const okr = await prisma.oKR.findUnique({
            where: { id: okrId },
            include: { keyResults: true }
        });

        if (!okr || okr.keyResults.length === 0) return 0;

        let totalProgress = 0;
        okr.keyResults.forEach((kr: any) => {
            const range = kr.targetValue - kr.startValue;
            if (range === 0) {
                totalProgress += 100;
            } else {
                const progress = ((kr.currentValue - kr.startValue) / range) * 100;
                totalProgress += Math.min(Math.max(progress, 0), 100);
            }
        });

        const overallProgress = totalProgress / okr.keyResults.length;

        await prisma.oKR.update({
            where: { id: okrId },
            data: { progress: overallProgress }
        });

        return overallProgress;
    }

    /**
     * Exact completed years (calendar-aware, 365.25 float nahi).
     * Anniversary exit se pehle ho to wo saal count nahi hota.
     */
    static completedYears(doj: Date, exit: Date): number {
        let years = exit.getFullYear() - doj.getFullYear();
        const anniversary = new Date(doj);
        anniversary.setFullYear(doj.getFullYear() + years);
        if (anniversary.getTime() > exit.getTime()) years -= 1;
        return Math.max(0, years);
    }

    /**
     * FnF Logic (Full & Final Settlement)
     * Calculates the pending dues for an exiting employee.
     */
    static async calculateFnF(employeeId: string, companyId: string) {
        const employee = await prisma.employee.findFirst({
            where: { id: employeeId, companyId },
            include: {
                exitDetail: { select: { lastWorkingDay: true } },
                // Sirf PAID payroll last drawn gross ke liye (draft/processed nahi).
                payrolls: {
                    where: { status: 'paid' },
                    orderBy: [{ year: 'desc' }, { month: 'desc' }],
                    take: 1,
                },
            }
        });
        if (!employee) throw new Error('Employee not found');

        const doj = employee.dateOfJoining ? new Date(employee.dateOfJoining) : new Date();
        // exitDate > ExitDetail.lastWorkingDay > (last resort) aaj.
        const exitDetail: any = (employee as any).exitDetail;
        const exitDate = employee.exitDate
            ? new Date(employee.exitDate)
            : exitDetail?.lastWorkingDay
                ? new Date(exitDetail.lastWorkingDay)
                : new Date();
        const completedYears = PerformanceService.completedYears(doj, exitDate);

        // Last drawn monthly gross (latest PAID payroll, warna employee salary)
        const lastPayroll = employee.payrolls[0];
        const lastGross = lastPayroll ? Number(lastPayroll.grossSalary) : Number(employee.salary) || 0;

        // Gratuity: (Last drawn salary × 15/26 × completed years)
        // Eligible after 5 years of continuous service
        let gratuity = 0;
        if (completedYears >= 5) {
            gratuity = Math.floor(lastGross * (15 / 26) * completedYears);
        }

        // Leave encashment: sirf completed years ke encashable balances.
        // Current (exit) year ki unearned allocation encash nahi hoti.
        const dailyWage = lastGross / 30;
        const leaveBalances = await prisma.employeeLeaveBalance.findMany({
            where: {
                employeeId,
                year: { lt: exitDate.getFullYear() },
                leaveType: { encashable: true }
            }
        });
        const exitYear = exitDate.getFullYear();
        const encashableBalance = leaveBalances.reduce((sum: number, lb: any) => {
            // Defensive: current/exit year ki unearned allocation kabhi count na ho.
            if (Number(lb.year) >= exitYear) return sum;
            const bal = Number(lb.allocated) + Number(lb.carriedOver) - Number(lb.used);
            return sum + Math.max(0, Math.floor(bal));
        }, 0);

        // Max encashment = 30 days (standard policy)
        const encashableLeaves = Math.min(encashableBalance, 30);
        const leaveEncashment = Math.floor(encashableLeaves * dailyWage);

        // Notice period recovery
        // Default notice period is 30 days. Short notice = recovery
        // Actual logic depends on company policy
        const noticePeriodDays = 30;
        const noticeRecovery = 0; // Simplified: calculated during separation approval

        return {
            gratuity,
            leaveEncashment,
            noticeRecovery,
            total: gratuity + leaveEncashment - noticeRecovery,
            tenureYears: completedYears,
            earnedLeaveBalance: encashableBalance
        };
    }
}
