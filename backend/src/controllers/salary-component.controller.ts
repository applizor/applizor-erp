
import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';

const STATUTORY_CODE_PATTERN = /^[a-z0-9_]{1,50}$/;

/**
 * D7-D8: automated payroll adjustment line labels. In names se SalaryComponent
 * create/rename nahi ho sakta, warna payroll breakdown lines collide karti hain.
 */
export const RESERVED_PAYROLL_LABELS = ['Loan EMI', 'Arrears', 'Arrears Recovery', 'Bonus'];
export const RESERVED_PAYROLL_LABEL_ERROR = 'This name is reserved for automated payroll adjustments';

const isReservedPayrollLabel = (name: unknown): boolean =>
    typeof name === 'string' && RESERVED_PAYROLL_LABELS.includes(name.trim());

/** statutoryCode: null/'' = clear, string = lowercase canonical code (pf/esi/pt/tds/custom rule code). */
const parseStatutoryCode = (value: unknown): { value?: string | null; error?: string } => {
    if (value === undefined) return {};
    if (value === null || value === '') return { value: null };
    if (typeof value !== 'string') return { error: 'statutoryCode must be a string' };
    const normalized = value.trim().toLowerCase();
    if (!normalized) return { value: null };
    if (!STATUTORY_CODE_PATTERN.test(normalized)) return { error: 'Invalid statutoryCode' };
    return { value: normalized };
};

export const createComponent = async (req: AuthRequest, res: Response) => {
    try {
        const { name, type, calculationType, defaultValue, isTaxable, statutoryCode } = req.body;
        const parsedStatutoryCode = parseStatutoryCode(statutoryCode);
        if (parsedStatutoryCode.error) return res.status(400).json({ error: parsedStatutoryCode.error });
        if (isReservedPayrollLabel(name)) {
            return res.status(400).json({ error: RESERVED_PAYROLL_LABEL_ERROR });
        }

        const component = await prisma.salaryComponent.create({
            data: {
                name,
                type,
                calculationType,
                defaultValue,
                isTaxable,
                statutoryCode: parsedStatutoryCode.value ?? null,
                companyId: req.user!.companyId
            }
        });
        res.status(201).json(component);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create salary component' });
    }
};

export const getComponents = async (req: AuthRequest, res: Response) => {
    try {
        const components = await prisma.salaryComponent.findMany({
            where: { companyId: req.user!.companyId, isActive: true },
            orderBy: { createdAt: 'desc' }
        });
        res.json(components);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch components' });
    }
};

export const updateComponent = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const existing = await prisma.salaryComponent.findFirst({
            where: { id, companyId: req.user!.companyId }
        });
        if (!existing) return res.status(404).json({ error: 'Component not found' });
        // D7-D8: automated payroll labels reserved hain (rename par bhi).
        if ('name' in req.body && isReservedPayrollLabel(req.body.name)) {
            return res.status(400).json({ error: RESERVED_PAYROLL_LABEL_ERROR });
        }
        // Field whitelist — companyId jaise fields body se kabhi nahi badalte
        const allowed = ['name', 'type', 'calculationType', 'defaultValue', 'isTaxable', 'ledgerAccountId'];
        const data: any = {};
        for (const field of allowed) {
            if (field in req.body) data[field] = req.body[field];
        }
        if ('statutoryCode' in req.body) {
            const parsedStatutoryCode = parseStatutoryCode(req.body.statutoryCode);
            if (parsedStatutoryCode.error) return res.status(400).json({ error: parsedStatutoryCode.error });
            data.statutoryCode = parsedStatutoryCode.value;
        }
        const component = await prisma.salaryComponent.update({
            where: { id },
            data
        });
        res.json(component);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update component' });
    }
};

export const deleteComponent = async (req: AuthRequest, res: Response) => {
    try {
        const existing = await prisma.salaryComponent.findFirst({
            where: { id: req.params.id, companyId: req.user!.companyId }
        });
        if (!existing) return res.status(404).json({ error: 'Component not found' });
        await prisma.salaryComponent.update({
            where: { id: req.params.id },
            data: { isActive: false }
        });
        res.json({ message: 'Component deleted' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete component' });
    }
};
