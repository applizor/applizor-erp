import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';

/**
 * P3a item 4: SavedView CRUD.
 * - Company-scoped: har query companyId ke andar.
 * - List: apne views + company ke shared views.
 * - Edit/delete: sirf owner.
 */

const MAX_NAME_LENGTH = 100;
const MAX_ENTITY_LENGTH = 50;

function isPlainObject(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseName(raw: unknown): string | null {
    if (typeof raw !== 'string') return null;
    const name = raw.trim();
    if (!name || name.length > MAX_NAME_LENGTH) return null;
    return name;
}

function parseEntity(raw: unknown): string | null {
    if (raw === undefined) return 'tasks';
    if (typeof raw !== 'string') return null;
    const entity = raw.trim();
    if (!entity || entity.length > MAX_ENTITY_LENGTH) return null;
    return entity;
}

export const getSavedViews = async (req: AuthRequest, res: Response) => {
    try {
        const views = await prisma.savedView.findMany({
            where: {
                companyId: req.user!.companyId,
                OR: [{ userId: req.user!.id }, { isShared: true }],
            },
            orderBy: { updatedAt: 'desc' },
        });
        res.json(views);
    } catch (error) {
        console.error('Get Saved Views Error:', error);
        res.status(500).json({ error: 'Failed to fetch saved views' });
    }
};

export const createSavedView = async (req: AuthRequest, res: Response) => {
    try {
        const name = parseName(req.body?.name);
        if (!name) return res.status(400).json({ error: `Invalid name (1-${MAX_NAME_LENGTH} chars)` });

        const entity = parseEntity(req.body?.entity);
        if (!entity) return res.status(400).json({ error: 'Invalid entity' });

        if (!isPlainObject(req.body?.filters)) {
            return res.status(400).json({ error: 'Invalid filters: object required' });
        }
        const isShared = req.body?.isShared;
        if (isShared !== undefined && typeof isShared !== 'boolean') {
            return res.status(400).json({ error: 'Invalid isShared' });
        }

        const view = await prisma.savedView.create({
            data: {
                companyId: req.user!.companyId,
                userId: req.user!.id,
                entity,
                name,
                filters: req.body.filters,
                isShared: isShared === true,
            },
        });
        res.status(201).json(view);
    } catch (error) {
        console.error('Create Saved View Error:', error);
        res.status(500).json({ error: 'Failed to create saved view' });
    }
};

export const updateSavedView = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const existing = await prisma.savedView.findFirst({
            where: { id, companyId: req.user!.companyId },
        });
        if (!existing) return res.status(404).json({ error: 'Saved view not found' });
        if (existing.userId !== req.user!.id) {
            return res.status(403).json({ error: 'Only the owner can modify this saved view' });
        }

        const data: any = {};
        if (req.body?.name !== undefined) {
            const name = parseName(req.body.name);
            if (!name) return res.status(400).json({ error: `Invalid name (1-${MAX_NAME_LENGTH} chars)` });
            data.name = name;
        }
        if (req.body?.entity !== undefined) {
            const entity = parseEntity(req.body.entity);
            if (!entity) return res.status(400).json({ error: 'Invalid entity' });
            data.entity = entity;
        }
        if (req.body?.filters !== undefined) {
            if (!isPlainObject(req.body.filters)) {
                return res.status(400).json({ error: 'Invalid filters: object required' });
            }
            data.filters = req.body.filters;
        }
        if (req.body?.isShared !== undefined) {
            if (typeof req.body.isShared !== 'boolean') {
                return res.status(400).json({ error: 'Invalid isShared' });
            }
            data.isShared = req.body.isShared;
        }

        const updated = await prisma.savedView.update({ where: { id }, data });
        res.json(updated);
    } catch (error) {
        console.error('Update Saved View Error:', error);
        res.status(500).json({ error: 'Failed to update saved view' });
    }
};

export const deleteSavedView = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const existing = await prisma.savedView.findFirst({
            where: { id, companyId: req.user!.companyId },
        });
        if (!existing) return res.status(404).json({ error: 'Saved view not found' });
        if (existing.userId !== req.user!.id) {
            return res.status(403).json({ error: 'Only the owner can delete this saved view' });
        }

        await prisma.savedView.delete({ where: { id } });
        res.json({ message: 'Saved view deleted' });
    } catch (error) {
        console.error('Delete Saved View Error:', error);
        res.status(500).json({ error: 'Failed to delete saved view' });
    }
};
