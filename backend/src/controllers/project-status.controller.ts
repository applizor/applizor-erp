import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { NotificationService } from '../services/notification.service';
import { recordProjectActivity } from '../services/project-activity.service';
import { callerCanModifyProject, getProjectInCompany } from './project.controller';
import {
    isValidStatusCategory,
    PROJECT_STATUS_CATEGORIES,
    slugifyStatusKey,
} from '../utils/project-status';

/**
 * Per-project task workflows (ProjectStatus).
 *
 * - Project read: statuses list.
 * - Project update + callerCanModifyProject: create / reorder / update / delete.
 * - Status key project ke andar unique hai (409).
 * - In-use status delete nahi ho sakta; kam se kam ek `done` category status rehta hai.
 */

const MAX_STATUS_NAME = 80;
const MAX_STATUS_KEY = 50;
const COLOR_PATTERN = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

type Parsed<T> = { value?: T; error?: string };

function parseName(raw: unknown, required: boolean): Parsed<string> {
    if (raw === undefined) {
        return required ? { error: 'Name is required' } : {};
    }
    if (typeof raw !== 'string' || raw.trim() === '') return { error: 'Name is required' };
    const value = raw.trim();
    if (value.length > MAX_STATUS_NAME) return { error: `Name too long (max ${MAX_STATUS_NAME} characters)` };
    return { value };
}

function parseCategory(raw: unknown, required: boolean): Parsed<string> {
    if (raw === undefined) {
        return required
            ? { error: `Category is required. Allowed: ${PROJECT_STATUS_CATEGORIES.join(', ')}` }
            : {};
    }
    if (!isValidStatusCategory(raw)) {
        return { error: `Invalid category. Allowed: ${PROJECT_STATUS_CATEGORIES.join(', ')}` };
    }
    return { value: raw };
}

function parseColor(raw: unknown): Parsed<string> {
    if (raw === undefined) return {};
    if (typeof raw !== 'string' || !COLOR_PATTERN.test(raw.trim())) {
        return { error: 'Invalid color. Use a hex color like #64748b' };
    }
    return { value: raw.trim() };
}

function parseOrder(raw: unknown): Parsed<number> {
    if (raw === undefined) return {};
    const value = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isInteger(value) || value < 0) {
        return { error: 'Invalid order. Must be a non-negative integer' };
    }
    return { value };
}

function parsePortalVisible(raw: unknown): Parsed<boolean> {
    if (raw === undefined) return {};
    if (typeof raw !== 'boolean') return { error: 'Invalid portalVisible. Must be a boolean' };
    return { value: raw };
}

/** Status row + project load karke caller company/permission verify karta hai. */
async function loadStatusForCaller(req: AuthRequest, res: Response) {
    const { statusId } = req.params;
    const status = await prisma.projectStatus.findUnique({
        where: { id: statusId },
        include: { project: { select: { id: true, companyId: true } } },
    });
    if (!status || status.project.companyId !== req.user!.companyId) {
        res.status(404).json({ error: 'Status not found' });
        return null;
    }
    if (!(await callerCanModifyProject(req, status.projectId, 'update'))) {
        res.status(403).json({ error: 'Insufficient permissions' });
        return null;
    }
    return status;
}

/** GET /api/projects/:id/statuses */
export const getProjectStatuses = async (req: AuthRequest, res: Response) => {
    try {
        const project = await getProjectInCompany(req.params.id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const statuses = await prisma.projectStatus.findMany({
            where: { projectId: project.id },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        });
        res.json(statuses);
    } catch (error) {
        console.error('Get Project Statuses Error:', error);
        res.status(500).json({ error: 'Failed to fetch project statuses' });
    }
};

/** POST /api/projects/:id/statuses */
export const createProjectStatus = async (req: AuthRequest, res: Response) => {
    try {
        const project = await getProjectInCompany(req.params.id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        if (!(await callerCanModifyProject(req, project.id, 'update'))) {
            return res.status(403).json({ error: 'Insufficient permissions' });
        }

        const { name, key, category, color, order, portalVisible } = req.body ?? {};

        const parsedName = parseName(name, true);
        if (parsedName.error) return res.status(400).json({ error: parsedName.error });

        const parsedCategory = parseCategory(category, true);
        if (parsedCategory.error) return res.status(400).json({ error: parsedCategory.error });

        const parsedColor = parseColor(color);
        if (parsedColor.error) return res.status(400).json({ error: parsedColor.error });

        const parsedOrder = parseOrder(order);
        if (parsedOrder.error) return res.status(400).json({ error: parsedOrder.error });

        const parsedVisible = parsePortalVisible(portalVisible);
        if (parsedVisible.error) return res.status(400).json({ error: parsedVisible.error });

        const keySource = typeof key === 'string' && key.trim() !== '' ? key : parsedName.value!;
        const statusKey = slugifyStatusKey(keySource).slice(0, MAX_STATUS_KEY);
        if (!statusKey) return res.status(400).json({ error: 'Invalid key' });

        const existing = await prisma.projectStatus.findFirst({
            where: { projectId: project.id, key: statusKey },
            select: { id: true },
        });
        if (existing) return res.status(409).json({ error: 'Status key already exists' });

        let resolvedOrder = parsedOrder.value;
        if (resolvedOrder === undefined) {
            const last = await prisma.projectStatus.findFirst({
                where: { projectId: project.id },
                orderBy: { order: 'desc' },
                select: { order: true },
            });
            resolvedOrder = (last?.order ?? -1) + 1;
        }

        const status = await prisma.projectStatus.create({
            data: {
                projectId: project.id,
                name: parsedName.value!,
                key: statusKey,
                category: parsedCategory.value!,
                color: parsedColor.value ?? '#64748b',
                order: resolvedOrder,
                portalVisible: parsedVisible.value ?? true,
            },
        });

        recordProjectActivity(project.id, {
            userId: req.user!.id,
            type: 'status_created',
            message: `Workflow status "${status.name}" created`,
            metadata: { statusId: status.id, key: status.key, category: status.category },
        });
        NotificationService.emitProjectUpdate(
            project.id,
            'PROJECT_STATUSES_UPDATED',
            { projectId: project.id },
            req.user!.companyId
        );

        res.status(201).json(status);
    } catch (error: any) {
        if (error?.code === 'P2002') return res.status(409).json({ error: 'Status key already exists' });
        console.error('Create Project Status Error:', error);
        res.status(500).json({ error: 'Failed to create project status' });
    }
};

/** PUT /api/projects/statuses/:statusId */
export const updateProjectStatus = async (req: AuthRequest, res: Response) => {
    try {
        const status = await loadStatusForCaller(req, res);
        if (!status) return;

        const { name, category, color, order, portalVisible } = req.body ?? {};

        const parsedName = parseName(name, false);
        if (parsedName.error) return res.status(400).json({ error: parsedName.error });

        const parsedCategory = parseCategory(category, false);
        if (parsedCategory.error) return res.status(400).json({ error: parsedCategory.error });

        const parsedColor = parseColor(color);
        if (parsedColor.error) return res.status(400).json({ error: parsedColor.error });

        const parsedOrder = parseOrder(order);
        if (parsedOrder.error) return res.status(400).json({ error: parsedOrder.error });

        const parsedVisible = parsePortalVisible(portalVisible);
        if (parsedVisible.error) return res.status(400).json({ error: parsedVisible.error });

        // isDefault status ka category badalna default resolution tod dega.
        if (status.isDefault && parsedCategory.value !== undefined && parsedCategory.value !== status.category) {
            return res.status(400).json({ error: 'Default status category cannot be changed' });
        }

        // Count + update ek Serializable transaction me (concurrent deletes se race nahi).
        const result = await prisma.$transaction(async (tx): Promise<{ error?: string; updated?: any }> => {
            // Last done status protect (DELETE wala hi rule category change par bhi).
            if (parsedCategory.value !== undefined && status.category === 'done' && parsedCategory.value !== 'done') {
                const otherDone = await tx.projectStatus.count({
                    where: { projectId: status.projectId, category: 'done', id: { not: status.id } },
                });
                if (otherDone === 0) return { error: 'At least one done status is required' };
            }

            const updated = await tx.projectStatus.update({
                where: { id: status.id },
                data: {
                    name: parsedName.value,
                    category: parsedCategory.value,
                    color: parsedColor.value,
                    order: parsedOrder.value,
                    portalVisible: parsedVisible.value,
                },
            });
            return { updated };
        }, { isolationLevel: 'Serializable' });

        if (result.error) return res.status(400).json({ error: result.error });

        recordProjectActivity(status.projectId, {
            userId: req.user!.id,
            type: 'status_updated',
            message: `Workflow status "${result.updated.name}" updated`,
            metadata: { statusId: status.id, key: status.key },
        });
        NotificationService.emitProjectUpdate(
            status.projectId,
            'PROJECT_STATUSES_UPDATED',
            { projectId: status.projectId },
            req.user!.companyId
        );

        res.json(result.updated);
    } catch (error) {
        console.error('Update Project Status Error:', error);
        res.status(500).json({ error: 'Failed to update project status' });
    }
};

/** DELETE /api/projects/statuses/:statusId */
export const deleteProjectStatus = async (req: AuthRequest, res: Response) => {
    try {
        const status = await loadStatusForCaller(req, res);
        if (!status) return;

        if (status.isDefault) {
            return res.status(400).json({ error: 'Default status cannot be deleted' });
        }

        // Count + delete ek Serializable transaction me (concurrent delete se race nahi).
        const result = await prisma.$transaction(async (tx): Promise<{ error?: string }> => {
            const inUse = await tx.task.count({
                where: { projectId: status.projectId, status: status.key },
            });
            if (inUse > 0) {
                return { error: `Status is in use by ${inUse} tasks` };
            }

            if (status.category === 'done') {
                const otherDone = await tx.projectStatus.count({
                    where: { projectId: status.projectId, category: 'done', id: { not: status.id } },
                });
                if (otherDone === 0) return { error: 'At least one done status is required' };
            }

            await tx.projectStatus.delete({ where: { id: status.id } });
            return {};
        }, { isolationLevel: 'Serializable' });

        if (result.error) return res.status(400).json({ error: result.error });

        recordProjectActivity(status.projectId, {
            userId: req.user!.id,
            type: 'status_deleted',
            message: `Workflow status "${status.name}" deleted`,
            metadata: { statusId: status.id, key: status.key },
        });
        NotificationService.emitProjectUpdate(
            status.projectId,
            'PROJECT_STATUSES_UPDATED',
            { projectId: status.projectId },
            req.user!.companyId
        );

        res.json({ message: 'Status deleted' });
    } catch (error) {
        console.error('Delete Project Status Error:', error);
        res.status(500).json({ error: 'Failed to delete project status' });
    }
};

/** PUT /api/projects/:id/statuses/reorder */
export const reorderProjectStatuses = async (req: AuthRequest, res: Response) => {
    try {
        const project = await getProjectInCompany(req.params.id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        if (!(await callerCanModifyProject(req, project.id, 'update'))) {
            return res.status(403).json({ error: 'Insufficient permissions' });
        }

        const { ids } = req.body ?? {};
        if (!Array.isArray(ids) || ids.length === 0 || ids.some((id: unknown) => typeof id !== 'string' || id.trim() === '')) {
            return res.status(400).json({ error: 'ids must be a non-empty array of status ids' });
        }
        if (new Set(ids).size !== ids.length) {
            return res.status(400).json({ error: 'ids must be unique' });
        }

        const statuses = await prisma.projectStatus.findMany({
            where: { projectId: project.id },
            select: { id: true },
        });
        const ownIds = new Set(statuses.map((row) => row.id));
        if ((ids as string[]).some((id) => !ownIds.has(id))) {
            return res.status(400).json({ error: 'Invalid status ids' });
        }

        await prisma.$transaction(
            (ids as string[]).map((id, index) =>
                prisma.projectStatus.update({ where: { id }, data: { order: index } })
            )
        );

        const ordered = await prisma.projectStatus.findMany({
            where: { projectId: project.id },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        });

        recordProjectActivity(project.id, {
            userId: req.user!.id,
            type: 'statuses_reordered',
            message: 'Workflow statuses reordered',
            metadata: { ids },
        });
        NotificationService.emitProjectUpdate(
            project.id,
            'PROJECT_STATUSES_UPDATED',
            { projectId: project.id },
            req.user!.companyId
        );

        res.json(ordered);
    } catch (error) {
        console.error('Reorder Project Statuses Error:', error);
        res.status(500).json({ error: 'Failed to reorder project statuses' });
    }
};
