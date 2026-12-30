import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { isTaskVisibleToPortal } from '../utils/task-visibility';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const stripHtml = (raw?: string | null, maxLen = 160): string => {
    if (!raw) return '';
    return String(raw)
        .replace(/<[^>]+>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, maxLen);
};

const humanizeLabel = (value?: string | null): string => {
    const clean = (value || '').trim();
    if (!clean) return '';
    return clean
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
};

/**
 * GET /api/public/link-preview/task?taskId=<uuid>&projectId=<uuid?>
 * Privacy-safe OpenGraph metadata payload for Teams/Slack/WhatsApp link unfurlers.
 * Never returns emails, comments, financials, attachments, or internal-only tokens.
 */
export const getPublicTaskPreview = async (req: Request, res: Response) => {
    try {
        const taskId = typeof req.query.taskId === 'string' ? req.query.taskId.trim() : '';
        const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
        const portalMode = req.query.portal === '1' || req.query.portal === 'true';

        if (!UUID_REGEX.test(taskId)) {
            return res.status(404).json({ error: 'Task not found' });
        }
        if (projectId && !UUID_REGEX.test(projectId)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        const task = await prisma.task.findFirst({
            where: {
                id: taskId,
                ...(projectId ? { projectId } : {}),
            },
            select: {
                id: true,
                title: true,
                status: true,
                priority: true,
                type: true,
                dueDate: true,
                storyPoints: true,
                description: true,
                visibility: true,
                createdClientId: true,
                project: {
                    select: {
                        id: true,
                        name: true,
                    },
                },
            },
        });

        if (!task) {
            return res.status(404).json({ error: 'Task not found' });
        }

        if (portalMode && !isTaskVisibleToPortal(task)) {
            return res.status(404).json({ error: 'Task not found' });
        }

        let statusLabel = humanizeLabel(task.status);
        if (task.project?.id) {
            const workflowStatus = await prisma.projectStatus.findFirst({
                where: { projectId: task.project.id, key: task.status },
                select: { name: true, portalVisible: true },
            }).catch(() => null);
            if (portalMode && workflowStatus && !workflowStatus.portalVisible) {
                return res.status(404).json({ error: 'Task not found' });
            }
            if (workflowStatus?.name) {
                statusLabel = workflowStatus.name;
            }
        }

        res.set('Cache-Control', 'public, max-age=60');
        return res.json({
            id: task.id,
            title: task.title,
            status: task.status,
            statusLabel,
            priority: task.priority,
            type: task.type,
            dueDate: task.dueDate ? task.dueDate.toISOString().slice(0, 10) : null,
            storyPoints: portalMode ? null : (task.storyPoints ?? null),
            excerpt: stripHtml(task.description, 160),
            projectId: task.project?.id || null,
            projectName: task.project?.name || 'Task Board',
        });
    } catch (error) {
        console.error('[LinkPreview] task preview error:', error);
        return res.status(500).json({ error: 'Failed to load link preview' });
    }
};

/**
 * GET /api/public/link-preview/project?projectId=<uuid>
 * Minimal non-PII project metadata for link unfurling on project boards.
 */
export const getPublicProjectPreview = async (req: Request, res: Response) => {
    try {
        const projectId = typeof req.query.projectId === 'string' ? req.query.projectId.trim() : '';
        if (!UUID_REGEX.test(projectId)) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const project = await prisma.project.findUnique({
            where: { id: projectId },
            select: {
                id: true,
                name: true,
                status: true,
                description: true,
            },
        });

        if (!project) {
            return res.status(404).json({ error: 'Project not found' });
        }

        res.set('Cache-Control', 'public, max-age=60');
        return res.json({
            id: project.id,
            name: project.name,
            status: project.status,
            excerpt: stripHtml(project.description, 160),
        });
    } catch (error) {
        console.error('[LinkPreview] project preview error:', error);
        return res.status(500).json({ error: 'Failed to load link preview' });
    }
};
