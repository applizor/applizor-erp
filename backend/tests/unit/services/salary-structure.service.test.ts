import prisma from '@/prisma/client';
import { upsertSalaryStructure } from '@/services/salary-structure.service';

// D7-T06: structure-upsert helper extraction. Dono legacy endpoints ka common
// core: header upsert, components replace, Employee.salary sync, effectiveDate
// semantics. Behavior refactor se pehle ke jaisa hi rehna chahiye.

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
}));

const mockTx = {
    employeeSalaryStructure: { upsert: jest.fn() },
    employeeSalaryComponent: { deleteMany: jest.fn(), createMany: jest.fn() },
    employee: { update: jest.fn() },
};

const upsertArgs = () => mockTx.employeeSalaryStructure.upsert.mock.calls[0][0];

describe('SalaryStructureService.upsertSalaryStructure (D7-T06)', () => {
    beforeEach(() => {
        (prisma.$transaction as jest.Mock).mockImplementation((cb: any) => cb(mockTx));
        mockTx.employeeSalaryStructure.upsert.mockResolvedValue({ id: 'struct-1', employeeId: 'emp-1' });
        mockTx.employeeSalaryComponent.deleteMany.mockResolvedValue({ count: 0 });
        mockTx.employeeSalaryComponent.createMany.mockResolvedValue({ count: 0 });
        mockTx.employee.update.mockResolvedValue({ id: 'emp-1' });
    });

    it('structure upsert karta hai, components replace karta hai aur Employee.salary sync karta hai', async () => {
        const result = await upsertSalaryStructure({
            employeeId: 'emp-1',
            ctc: 50000,
            netSalary: 45000,
            templateId: 'tpl-1',
            effectiveDate: '2026-04-01',
            components: [{ componentId: 'comp-basic', monthlyAmount: 20000 }],
        });

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockTx.employeeSalaryStructure.upsert).toHaveBeenCalledWith({
            where: { employeeId: 'emp-1' },
            update: {
                ctc: 50000,
                netSalary: 45000,
                templateId: 'tpl-1',
                effectiveDate: new Date('2026-04-01'),
            },
            create: {
                employeeId: 'emp-1',
                ctc: 50000,
                netSalary: 45000,
                templateId: 'tpl-1',
                effectiveDate: new Date('2026-04-01'),
            },
        });
        expect(mockTx.employeeSalaryComponent.deleteMany).toHaveBeenCalledWith({
            where: { structureId: 'struct-1' },
        });
        expect(mockTx.employeeSalaryComponent.createMany).toHaveBeenCalledWith({
            data: [{ structureId: 'struct-1', componentId: 'comp-basic', monthlyAmount: 20000 }],
        });
        expect(mockTx.employee.update).toHaveBeenCalledWith({
            where: { id: 'emp-1' },
            data: { salary: 50000 },
        });
        expect(result).toEqual({ id: 'struct-1', employeeId: 'emp-1' });
    });

    it('pehle purane components delete hote hain, phir naye create (replace semantics)', async () => {
        await upsertSalaryStructure({
            employeeId: 'emp-1',
            ctc: 1000,
            netSalary: 900,
            components: [{ componentId: 'c1', monthlyAmount: 10 }],
        });

        const deleteOrder = mockTx.employeeSalaryComponent.deleteMany.mock.invocationCallOrder[0];
        const createOrder = mockTx.employeeSalaryComponent.createMany.mock.invocationCallOrder[0];
        expect(deleteOrder).toBeLessThan(createOrder);
    });

    it('effectiveDate na ho to update me preserve hota hai aur create me now default', async () => {
        await upsertSalaryStructure({ employeeId: 'emp-1', ctc: 1000, netSalary: 900 });

        const args = upsertArgs();
        expect(args.update.effectiveDate).toBeUndefined();
        expect(args.create.effectiveDate).toBeInstanceOf(Date);
    });

    it('templateId empty string normalize hokar null ban jata hai', async () => {
        await upsertSalaryStructure({ employeeId: 'emp-1', ctc: 1000, netSalary: 900, templateId: '' });

        const args = upsertArgs();
        expect(args.update.templateId).toBeNull();
        expect(args.create.templateId).toBeNull();
    });

    it('legacy aliases salaryComponentId/amount ko componentId/monthlyAmount me map karta hai', async () => {
        await upsertSalaryStructure({
            employeeId: 'emp-1',
            ctc: 1000,
            netSalary: 900,
            components: [{ salaryComponentId: 'comp-legacy', amount: 250 }],
        });

        expect(mockTx.employeeSalaryComponent.createMany).toHaveBeenCalledWith({
            data: [{ structureId: 'struct-1', componentId: 'comp-legacy', monthlyAmount: 250 }],
        });
    });

    it('components absent/empty par sirf delete hota hai, createMany nahi', async () => {
        await upsertSalaryStructure({ employeeId: 'emp-1', ctc: 1000, netSalary: 900 });

        expect(mockTx.employeeSalaryComponent.deleteMany).toHaveBeenCalledTimes(1);
        expect(mockTx.employeeSalaryComponent.createMany).not.toHaveBeenCalled();
    });

    it('employeeSalary explicitly diya jaye to wahi value Employee.salary me jati hai', async () => {
        await upsertSalaryStructure({
            employeeId: 'emp-1',
            ctc: 0,
            netSalary: 0,
            employeeSalary: undefined,
        });

        const data = mockTx.employee.update.mock.calls[0][0].data;
        expect('salary' in data).toBe(true);
        expect(data.salary).toBeUndefined();
    });

    it('employeeSalary key omit ho to Employee.salary = ctc', async () => {
        await upsertSalaryStructure({ employeeId: 'emp-1', ctc: 7500, netSalary: 7000 });

        expect(mockTx.employee.update).toHaveBeenCalledWith({
            where: { id: 'emp-1' },
            data: { salary: 7500 },
        });
    });
});
