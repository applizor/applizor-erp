import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';

export const getTaxDeclarations = async (req: AuthRequest, res: Response) => {
    try {
        const { employeeId } = req.params;

        const employee = await prisma.employee.findFirst({
            where: { id: employeeId, companyId: req.user!.companyId }
        });
        if (!employee) return res.status(404).json({ error: 'Employee not found' });

        const declarations = await prisma.taxDeclaration.findMany({
            where: { employeeId },
            include: { investments: true }
        });
        res.json(declarations);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch declarations' });
    }
};

export const submitTaxDeclaration = async (req: AuthRequest, res: Response) => {
    try {
        const { employeeId, financialYear, regime, investments } = req.body;

        const employee = await prisma.employee.findFirst({
            where: { id: employeeId, companyId: req.user!.companyId }
        });
        if (!employee) return res.status(404).json({ error: 'Employee not found' });

        // Ensure single declaration per FY
        const declaration = await prisma.taxDeclaration.upsert({
            where: { employeeId_financialYear: { employeeId, financialYear } },
            update: { regime, status: 'submitted' },
            create: { employeeId, financialYear, regime, status: 'submitted' }
        });

        // Clear and rewrite investments (for simplicity in v1)
        await prisma.taxInvestment.deleteMany({ where: { declarationId: declaration.id } });

        await prisma.taxInvestment.createMany({
            data: investments.map((inv: any) => ({
                declarationId: declaration.id,
                section: inv.section,
                componentName: inv.componentName,
                declaredAmount: inv.declaredAmount,
                proofUrl: inv.proofUrl
            }))
        });

        res.json(declaration);
    } catch (error) {
        res.status(500).json({ error: 'Failed to submit declaration' });
    }
};

export const getPendingReviews = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const declarations = await prisma.taxDeclaration.findMany({
            where: {
                status: 'submitted',
                employee: { companyId }
            },
            include: {
                investments: {
                    where: { status: 'pending' }
                },
                employee: {
                    select: {
                        id: true,
                        firstName: true,
                        lastName: true,
                        employeeId: true
                    }
                }
            }
        });

        const result = declarations.map(d => ({
            ...d,
            employeeName: `${d.employee.firstName} ${d.employee.lastName}`,
            employeeId: d.employee.employeeId
        }));

        res.json(result);
    } catch (error) {
        console.error('Get pending reviews error:', error);
        res.status(500).json({ error: 'Failed to fetch pending reviews' });
    }
};

export const reviewInvestment = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { approvedAmount, status, rejectionReason } = req.body;

        const investment = await prisma.taxInvestment.findFirst({
            where: {
                id,
                declaration: { employee: { companyId: req.user!.companyId } }
            }
        });
        if (!investment) return res.status(404).json({ error: 'Investment not found' });

        // Poora review flow ek transaction me: declaration row lock se concurrent
        // reviews serialize hote hain, aur total approved sirf aggregate se aata
        // hai (alag-alag reads ke beech race/rounding nahi).
        const updatedInvestment = await prisma.$transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM "TaxDeclaration" WHERE id = ${investment.declarationId} FOR UPDATE`;

            const updated = await tx.taxInvestment.update({
                where: { id },
                data: { approvedAmount, status, rejectionReason }
            });

            // Update ke baad approved total (exceptional decimal math in DB)
            const approvedAgg = await tx.taxInvestment.aggregate({
                where: { declarationId: investment.declarationId, status: 'approved' },
                _sum: { approvedAmount: true }
            });
            const totalApproved = Number(approvedAgg._sum.approvedAmount || 0);

            // Koi investment pending na bache to declaration approved ho jati hai
            // (calculateTDS sirf approved declarations padhta hai).
            const pendingCount = await tx.taxInvestment.count({
                where: { declarationId: investment.declarationId, status: 'pending' }
            });

            await tx.taxDeclaration.update({
                where: { id: investment.declarationId },
                data: {
                    totalAmount: totalApproved,
                    ...(pendingCount === 0 ? { status: 'approved' } : {})
                }
            });

            return updated;
        });

        res.json(updatedInvestment);
    } catch (error) {
        res.status(500).json({ error: 'Failed to review investment' });
    }
};
