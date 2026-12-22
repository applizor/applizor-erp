import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { logAction } from '../services/audit.service';
import { upsertSalaryStructure } from '../services/salary-structure.service';

// Get Employee Salary Structure
export const getEmployeeStructure = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        const { employeeId } = req.params;

        // Check permission (HR Manager or Admin)
        const user = await prisma.user.findUnique({ where: { id: userId as string }, include: { roles: { include: { role: true } } } });
        // Assume middleware handles role check, but good to ensure company scope

        const employee = await prisma.employee.findUnique({
            where: { id: employeeId },
            include: {
                salaryStructureDetails: {
                    include: {
                        components: {
                            include: { component: true }
                        }
                    }
                }
            }
        });

        if (!employee) return res.status(404).json({ error: 'Employee not found' });
        if (user?.companyId && employee.companyId !== user.companyId) return res.status(403).json({ error: 'Forbidden' });

        res.json(employee.salaryStructureDetails);
    } catch (error: any) {
        console.error('Get salary structure error:', error);
        res.status(500).json({ error: 'Failed to fetch salary structure' });
    }
};

// Update/Create Employee Salary Structure
export const updateEmployeeStructure = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        const { employeeId } = req.params;
        const { netSalary, ctc, effectiveDate, components, templateId } = req.body;
        // components: { componentId: string, monthlyAmount: number }[]

        const employee = await prisma.employee.findUnique({ where: { id: employeeId } });
        if (!employee) return res.status(404).json({ error: 'Employee not found' });

        // Shared structure upsert (D7-T06). Existing behavior preserved: this
        // endpoint defaults ctc/netSalary to 0 and effectiveDate to now (even on update).
        const structure = await upsertSalaryStructure({
            employeeId,
            ctc: ctc || 0,
            netSalary: netSalary || 0,
            templateId,
            effectiveDate: effectiveDate || new Date(),
            components,
            employeeSalary: ctc,
        });

        await logAction(req, {
            action: 'UPDATE',
            module: 'PAYROLL',
            entityType: 'EmployeeSalaryStructure',
            entityId: structure.id,
            details: `Updated Salary Structure for ${employee.firstName} ${employee.lastName} (CTC: ${ctc})`,
            changes: req.body
        });

        res.json(structure);
    } catch (error: any) {
        console.error('Update salary structure error:', error);
        res.status(500).json({ error: 'Failed to update salary structure' });
    }
};
