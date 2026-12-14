export interface SeedLeaveBalanceInput {
    employeeId: string;
    /** LeaveType row (id, days, accrualType, probationQuota at minimum) */
    leaveType: any;
    year: number;
    /** Create par is value ko canonical calculation ke bajaye use karo (existing row preserve rehti hai). */
    allocatedOverride?: number;
}

const roundToHalf = (value: number) => Math.round(value * 2) / 2;

/** Accrual type matching har jagah ek jaisa: case-insensitive, 'Monthly Accrual' bhi monthly. */
export const isMonthlyAccrualType = (value?: string | null): boolean =>
    String(value ?? '').toLowerCase().includes('monthly');

/** Leave days 2-decimal rounding (float drift se bachne ke liye). */
export const roundLeaveDays = (value: number) => Math.round(value * 100) / 100;

/**
 * C-12: ek hi canonical leave-balance seeding.
 * - Existing row (employee+type+year) kabhi modify nahi hoti, wahi return hoti hai (idempotent).
 * - Naya row: allocatedOverride > probation quota (probation active ho) > monthly accrual => 0 >
 *   yearly pro-rata from dateOfJoining.
 */
export async function seedLeaveBalance(tx: any, input: SeedLeaveBalanceInput) {
    const { employeeId, leaveType, year, allocatedOverride } = input;

    const existing = await tx.employeeLeaveBalance.findUnique({
        where: {
            employeeId_leaveTypeId_year: { employeeId, leaveTypeId: leaveType.id, year },
        },
    });
    if (existing) return existing;

    const employee = await tx.employee.findUnique({
        where: { id: employeeId },
        select: { dateOfJoining: true, probationEndDate: true },
    });

    const isProbation = !!(employee?.probationEndDate && new Date(employee.probationEndDate) > new Date());
    const annualDays = Number(leaveType.days) || 0;

    let allocated = 0;
    if (allocatedOverride !== undefined && allocatedOverride !== null) {
        allocated = allocatedOverride;
    } else if (isProbation && Number(leaveType.probationQuota) > 0) {
        allocated = Number(leaveType.probationQuota);
    } else if (isMonthlyAccrualType(leaveType.accrualType)) {
        // Monthly types accrue via the accrual cron; seed par kuch invent nahi hota.
        allocated = 0;
    } else if (employee?.dateOfJoining) {
        const joinDate = new Date(employee.dateOfJoining);
        const joinYear = joinDate.getFullYear();

        if (joinYear < year) {
            allocated = annualDays;
        } else if (joinYear === year) {
            const remainingMonths = 12 - joinDate.getMonth();
            allocated = roundToHalf((annualDays / 12) * remainingMonths);
        }
    }

    return tx.employeeLeaveBalance.create({
        data: {
            employeeId,
            leaveTypeId: leaveType.id,
            year,
            allocated,
            used: 0,
            carriedOver: 0,
        },
    });
}

/**
 * HRMS: department/position transfer par leave balances reconcile karta hai.
 * - Naye dept/pos par applicable types ke liye current year seed hota hai.
 * - Stale types (ab applicable nahi) retire: unused row delete, used row ka
 *   allocated/carriedOver zero (encashable value khatm, history bachi rehti hai).
 */
export async function reconcileLeaveBalancesForEmployee(
    tx: any,
    employee: { id: string; departmentId?: string | null; positionId?: string | null },
    year: number
) {
    const leaveTypes = await tx.leaveType.findMany();

    const applicable = leaveTypes.filter((leaveType: any) => {
        const deptMatch = leaveType.departmentIds.length === 0 ||
            (employee.departmentId && leaveType.departmentIds.includes(employee.departmentId));
        const posMatch = leaveType.positionIds.length === 0 ||
            (employee.positionId && leaveType.positionIds.includes(employee.positionId));
        return deptMatch && posMatch;
    });
    const applicableIds = new Set(applicable.map((lt: any) => lt.id));

    const balances = await tx.employeeLeaveBalance.findMany({ where: { employeeId: employee.id } });
    for (const balance of balances) {
        if (applicableIds.has(balance.leaveTypeId)) continue;
        if (Number(balance.used) === 0) {
            await tx.employeeLeaveBalance.delete({ where: { id: balance.id } });
        } else {
            await tx.employeeLeaveBalance.update({
                where: { id: balance.id },
                data: { allocated: 0, carriedOver: 0 },
            });
        }
    }

    for (const leaveType of applicable) {
        await seedLeaveBalance(tx, { employeeId: employee.id, leaveType, year });
    }
}

/** Pending request ka per-year day split (day-walk se) + uska paid ratio ke liye days/lopDays. */
export interface PendingLeaveForLop {
    id: string;
    days: number;
    lopDays: number;
    daysByYear: Record<number, number>;
}

export interface LopYearRow {
    year: number;
    days: number;
    available: number;
    pendingPaidDays: number;
    lopDays: number;
    paidDays: number;
}

/**
 * Approval/apply par LOP ko per-year compute karta hai:
 *   available(year) = allocated + carriedOver - used
 *   pendingPaid(year) = pending requests ka sirf PAID portion (days - lopDays ratio se split)
 *   net = max(0, available - pendingPaid)
 *   lop(year) = max(0, requested(year) - net)
 *
 * Pending LOP ko double-count nahi karta (pending ka lopDays already us request par frozen hai).
 */
export async function computeLopByYear(db: any, params: {
    employeeId: string;
    leaveTypeId: string;
    daysByYear: Record<number, number>;
    pendingRequests?: PendingLeaveForLop[];
}): Promise<{ perYear: LopYearRow[]; totalLopDays: number }> {
    const pending = params.pendingRequests ?? [];
    const perYear: LopYearRow[] = [];
    let totalLop = 0;

    for (const [yearStr, rawDays] of Object.entries(params.daysByYear)) {
        const year = Number(yearStr);
        const days = roundLeaveDays(Number(rawDays) || 0);
        if (days <= 0) continue;

        const balance = await db.employeeLeaveBalance.findFirst({
            where: { employeeId: params.employeeId, leaveTypeId: params.leaveTypeId, year },
        });
        const available = balance
            ? roundLeaveDays(
                (Number(balance.allocated) || 0) +
                (Number(balance.carriedOver) || 0) -
                (Number(balance.used) || 0)
            )
            : 0;

        let pendingPaidDays = 0;
        for (const p of pending) {
            const pDays = Number(p.days) || 0;
            if (pDays <= 0) continue;
            const paidRatio = Math.max(0, Math.min(1, (pDays - (Number(p.lopDays) || 0)) / pDays));
            pendingPaidDays += (p.daysByYear[year] ?? 0) * paidRatio;
        }
        pendingPaidDays = roundLeaveDays(pendingPaidDays);

        const netAvailable = Math.max(0, roundLeaveDays(available - pendingPaidDays));
        const lopDays = Math.max(0, roundLeaveDays(days - netAvailable));
        const paidDays = roundLeaveDays(days - lopDays);

        perYear.push({ year, days, available, pendingPaidDays, lopDays, paidDays });
        totalLop += lopDays;
    }

    return { perYear, totalLopDays: roundLeaveDays(totalLop) };
}

/**
 * Approved leave ko per-year balance rows par charge karta hai.
 * Har touched year ke liye row ensure hoti hai (missing ho to canonical seed) aur paid days increment.
 */
export async function chargeApprovedLeave(db: any, params: {
    employeeId: string;
    leaveType: any;
    perYear: Array<{ year: number; days: number; paidDays: number }>;
}) {
    for (const row of params.perYear) {
        if ((Number(row.days) || 0) <= 0) continue;

        let balance = await db.employeeLeaveBalance.findFirst({
            where: { employeeId: params.employeeId, leaveTypeId: params.leaveType.id, year: row.year },
        });
        if (!balance) {
            balance = await seedLeaveBalance(db, {
                employeeId: params.employeeId,
                leaveType: params.leaveType,
                year: row.year,
            });
        }

        const paidDays = roundLeaveDays(Number(row.paidDays) || 0);
        if (paidDays > 0) {
            await db.employeeLeaveBalance.update({
                where: { id: balance.id },
                data: { used: { increment: paidDays } },
            });
        }
    }
}

/**
 * Approved leave revert/delete par balance wapas karta hai.
 * Per-year target day-walk split ke proportion se, lekin har row ka decrement uske CURRENT
 * `used` se cap hota hai aur leftover un rows me redistribute hota hai jinke paas capacity hai
 * (`used` kabhi 0 se neeche nahi jata). Cross-year leave me LOP ek saal me concentrated ho to
 * bhi revert exact total restore karta hai, kisi row par leak/negative nahi.
 */
export async function restoreApprovedLeave(db: any, params: {
    employeeId: string;
    leaveTypeId: string;
    daysByYear: Record<number, number>;
    paidDaysTotal: number;
}) {
    const paidTotal = roundLeaveDays(Number(params.paidDaysTotal) || 0);
    if (paidTotal <= 0) return;

    const years = Object.keys(params.daysByYear)
        .map(Number)
        .filter((y) => (params.daysByYear[y] ?? 0) > 0)
        .sort((a, b) => a - b);
    if (years.length === 0) return;

    const totalDays = years.reduce((acc, y) => acc + params.daysByYear[y], 0);

    // Current rows (used ke saath) ek baar fetch
    const balances = new Map<number, { id: string; used: number }>();
    for (const year of years) {
        const balance = await db.employeeLeaveBalance.findFirst({
            where: { employeeId: params.employeeId, leaveTypeId: params.leaveTypeId, year },
        });
        if (balance) {
            balances.set(year, { id: balance.id, used: Math.max(0, Number(balance.used) || 0) });
        }
    }
    if (balances.size === 0) return;

    // 1. Proportional target per year (last year remainder leta hai taaki total exact rahe)
    const targets = new Map<number, number>();
    let assigned = 0;
    years.forEach((year, i) => {
        const target = i === years.length - 1
            ? roundLeaveDays(paidTotal - assigned)
            : roundLeaveDays(paidTotal * (params.daysByYear[year] / totalDays));
        assigned = roundLeaveDays(assigned + target);
        targets.set(year, target);
    });

    // 2. Target ko current used se cap karo; jo apply nahi hua wo leftover
    const planned = new Map<number, number>();
    const remainingUsed = new Map<number, number>();
    let leftover = 0;
    for (const year of years) {
        const target = targets.get(year) ?? 0;
        const row = balances.get(year);
        if (!row) {
            leftover = roundLeaveDays(leftover + target);
            continue;
        }
        const applied = Math.min(target, row.used);
        planned.set(year, applied);
        remainingUsed.set(year, roundLeaveDays(row.used - applied));
        leftover = roundLeaveDays(leftover + (target - applied));
    }

    // 3. Leftover ko un rows me redistribute karo jinke paas capacity bachi hai
    for (const year of years) {
        if (leftover <= 0) break;
        const capacity = remainingUsed.get(year) ?? 0;
        if (capacity <= 0) continue;
        const extra = Math.min(leftover, capacity);
        planned.set(year, roundLeaveDays((planned.get(year) ?? 0) + extra));
        remainingUsed.set(year, roundLeaveDays(capacity - extra));
        leftover = roundLeaveDays(leftover - extra);
    }

    // 4. Apply (per row ek hi decrement)
    for (const year of years) {
        const amount = planned.get(year) ?? 0;
        if (amount <= 0) continue;
        const row = balances.get(year)!;
        await db.employeeLeaveBalance.update({
            where: { id: row.id },
            data: { used: { decrement: amount } },
        });
    }
}
