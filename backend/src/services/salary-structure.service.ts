import { Prisma } from '@prisma/client';
import prisma from '../prisma/client';

/**
 * Shared employee salary-structure upsert (D7-T06).
 *
 * Ye helper dono existing structure endpoints ka common core hai:
 * - POST /api/payroll/structure/:employeeId  (payroll.controller.upsertEmployeeSalaryStructure)
 * - PUT  /api/salary-structure/:employeeId   (salary-structure.controller.updateEmployeeStructure)
 *
 * Behavior (frozen, spec §4.2 step 4): structure header upsert, components
 * replace (delete + create), aur `Employee.salary = ctc` sync. `effectiveDate`
 * diya jaye to set hota hai; update par na dene se existing value preserve hoti
 * hai (create par default `now`).
 */

export interface SalaryStructureComponentInput {
    componentId?: string;
    /** Legacy alias jo frontend kuch jagah bhejta hai. */
    salaryComponentId?: string;
    monthlyAmount?: Prisma.Decimal | number | string;
    /** Legacy alias for monthlyAmount. */
    amount?: Prisma.Decimal | number | string;
}

export interface UpsertSalaryStructureInput {
    employeeId: string;
    ctc: Prisma.Decimal | number | string;
    netSalary: Prisma.Decimal | number | string;
    templateId?: string | null;
    effectiveDate?: Date | string | null;
    components?: SalaryStructureComponentInput[] | null;
    /**
     * Optional explicit value for `Employee.salary`. When the key is omitted the
     * helper writes `ctc`. When present it is forwarded as-is (the legacy PUT
     * endpoint passed raw `ctc`, so undefined stays a no-op and null clears).
     */
    employeeSalary?: Prisma.Decimal | number | string | null;
}

/** Extended client ka extension-aware transaction client type. */
type SalaryStructureTx = Parameters<Parameters<typeof prisma.$transaction>[0]>[0];

export async function upsertSalaryStructure(
    input: UpsertSalaryStructureInput,
    tx?: SalaryStructureTx
) {
    const { employeeId, ctc, netSalary, templateId, effectiveDate, components } = input;

    // Date normalize ek hi jagah: string/Date dono accept, falsy = undefined.
    const normalizedEffectiveDate = effectiveDate ? new Date(effectiveDate) : undefined;

    const applyStructure = async (client: SalaryStructureTx) => {
        // 1. Upsert structure header.
        const structure = await client.employeeSalaryStructure.upsert({
            where: { employeeId },
            update: {
                ctc,
                netSalary,
                templateId: templateId || null,
                effectiveDate: normalizedEffectiveDate,
            },
            create: {
                employeeId,
                ctc,
                netSalary,
                templateId: templateId || null,
                effectiveDate: normalizedEffectiveDate ?? new Date(),
            },
        });

        // 2. Replace component mappings (same semantics as both legacy paths).
        await client.employeeSalaryComponent.deleteMany({
            where: { structureId: structure.id },
        });

        if (components && components.length > 0) {
            await client.employeeSalaryComponent.createMany({
                data: components.map((c) => ({
                    structureId: structure.id,
                    // Field mismatch fix: componentId ya legacy salaryComponentId.
                    componentId: (c.componentId || c.salaryComponentId) as string,
                    // Field mismatch fix: monthlyAmount ya legacy amount.
                    monthlyAmount: (c.monthlyAmount !== undefined
                        ? c.monthlyAmount
                        : c.amount) as Prisma.Decimal | number | string,
                })),
            });
        }

        // 3. Employee par salary quick-access field sync.
        //    Default = ctc; an explicitly provided key is forwarded as-is.
        const employeeSalary = 'employeeSalary' in input ? input.employeeSalary : ctc;
        await client.employee.update({
            where: { id: employeeId },
            data: { salary: employeeSalary },
        });

        return structure;
    };

    // Caller ka transaction ho to usi me chalao (revision jaisi composite
    // operations atomic rahein); warna apna transaction kholo.
    return tx ? applyStructure(tx) : prisma.$transaction(applyStructure);
}
