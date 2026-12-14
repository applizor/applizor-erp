
import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';

export const createComponent = async (req: AuthRequest, res: Response) => {
    try {
        const { name, type, calculationType, defaultValue, isTaxable } = req.body;
        const component = await prisma.salaryComponent.create({
            data: {
                name,
                type,
                calculationType,
                defaultValue,
                isTaxable,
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
        // Field whitelist — companyId jaise fields body se kabhi nahi badalte
        const allowed = ['name', 'type', 'calculationType', 'defaultValue', 'isTaxable', 'ledgerAccountId'];
        const data: any = {};
        for (const field of allowed) {
            if (field in req.body) data[field] = req.body[field];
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
