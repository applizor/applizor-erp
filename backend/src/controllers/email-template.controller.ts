import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import {
    EMAIL_TEMPLATE_DEFAULTS,
    EMAIL_TEMPLATE_TYPES,
    getTemplateTypeKeys,
    getTemplateTypeMeta,
} from '../services/email-template.registry';
import { getBaseTemplate, getCompanyName, renderEmailTemplate } from '../services/email.service';

/**
 * Settings-scoped email template API (D11-B3).
 * Contract: docs/superpowers/specs/2026-12-18-email-template-editor.md §4.
 * Tenant always comes from req.user.companyId (never body/query); RBAC is
 * enforced on the routes (Company.read / Company.update).
 */

const MAX_NAME_LENGTH = 120;
const MAX_SUBJECT_LENGTH = 255;
const MAX_BODY_LENGTH = 100000;
const MAX_PREVIEW_VARIABLES = 50;
const MAX_PREVIEW_VARIABLE_VALUE = 2000;

const typeErrorMessage = () => `type must be one of: ${getTemplateTypeKeys().join(', ')}`;

const companyIdOf = (req: AuthRequest): string | undefined => req.user?.companyId;

const validateName = (value: unknown): string | null => {
    if (typeof value !== 'string' || !value.trim()) return 'name is required';
    if (value.trim().length > MAX_NAME_LENGTH) return `name must be at most ${MAX_NAME_LENGTH} characters`;
    return null;
};

const validateSubject = (value: unknown): string | null => {
    if (typeof value !== 'string' || value.length === 0) return 'subject is required';
    if (value.length > MAX_SUBJECT_LENGTH) return `subject must be at most ${MAX_SUBJECT_LENGTH} characters`;
    if (/[\r\n]/.test(value)) return 'subject must be a single line';
    return null;
};

const validateBody = (value: unknown): string | null => {
    if (typeof value !== 'string' || value.length === 0) return 'body is required';
    if (value.length > MAX_BODY_LENGTH) return `body must be at most ${MAX_BODY_LENGTH} characters`;
    return null;
};

const validateCreatePayload = (payload: any): string | null => {
    const nameError = validateName(payload.name);
    if (nameError) return nameError;
    const subjectError = validateSubject(payload.subject);
    if (subjectError) return subjectError;
    const bodyError = validateBody(payload.body);
    if (bodyError) return bodyError;
    if (typeof payload.type !== 'string' || !getTemplateTypeMeta(payload.type)) return typeErrorMessage();
    if (payload.isActive !== undefined && typeof payload.isActive !== 'boolean') return 'isActive must be a boolean';
    return null;
};

const EDITABLE_FIELDS = ['name', 'subject', 'body', 'isActive'] as const;

const validateUpdatePayload = (payload: any): string | null => {
    if (EDITABLE_FIELDS.every((field) => payload[field] === undefined)) {
        return 'At least one field is required';
    }
    if (payload.name !== undefined) {
        const nameError = validateName(payload.name);
        if (nameError) return nameError;
    }
    if (payload.subject !== undefined) {
        const subjectError = validateSubject(payload.subject);
        if (subjectError) return subjectError;
    }
    if (payload.body !== undefined) {
        const bodyError = validateBody(payload.body);
        if (bodyError) return bodyError;
    }
    if (payload.isActive !== undefined && typeof payload.isActive !== 'boolean') return 'isActive must be a boolean';
    return null;
};

const stringParam = (value: unknown): string | undefined =>
    typeof value === 'string' && value.length > 0 ? value : undefined;

const intParam = (value: unknown, fallback: number): number => {
    const raw = stringParam(value);
    if (!raw) return fallback;
    const parsed = parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : fallback;
};

// ─── Handlers ───────────────────────────────────────────────────────────────

/** GET /api/settings/email-templates */
export const listEmailTemplates = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        const page = Math.max(1, intParam(req.query.page, 1));
        const limit = Math.min(100, Math.max(1, intParam(req.query.limit, 25)));
        const search = stringParam(req.query.search);
        const type = stringParam(req.query.type);
        const isActiveParam = stringParam(req.query.isActive);

        const where: any = { companyId };
        if (type) where.type = type;
        if (isActiveParam === 'true') where.isActive = true;
        else if (isActiveParam === 'false') where.isActive = false;
        if (search) {
            where.OR = [
                { name: { contains: search, mode: 'insensitive' } },
                { subject: { contains: search, mode: 'insensitive' } },
                { type: { contains: search, mode: 'insensitive' } },
            ];
        }

        const [templates, total, typeGroups] = await Promise.all([
            prisma.emailTemplate.findMany({
                where,
                orderBy: [{ type: 'asc' }, { updatedAt: 'desc' }],
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.emailTemplate.count({ where }),
            prisma.emailTemplate.groupBy({
                by: ['type'],
                where: { companyId },
                _count: { _all: true },
            }),
        ]);

        const duplicateTypes = new Set(
            typeGroups
                .filter((group) => (group._count?._all ?? 0) > 1)
                .map((group) => group.type)
        );

        res.json({
            templates: templates.map((template) => ({ ...template, duplicateType: duplicateTypes.has(template.type) })),
            pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
        });
    } catch (error) {
        console.error('List email templates error:', error);
        res.status(500).json({ error: 'Failed to fetch templates' });
    }
};

/** GET /api/settings/email-templates/types */
export const getEmailTemplateTypes = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        res.json({ types: EMAIL_TEMPLATE_TYPES });
    } catch (error) {
        console.error('Get email template types error:', error);
        res.status(500).json({ error: 'Failed to fetch template types' });
    }
};

/** GET /api/settings/email-templates/:id */
export const getEmailTemplateById = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        const template = await prisma.emailTemplate.findFirst({
            where: { id: req.params.id, companyId },
        });
        if (!template) return res.status(404).json({ error: 'Template not found' });

        res.json(template);
    } catch (error) {
        console.error('Get email template error:', error);
        res.status(500).json({ error: 'Failed to fetch template' });
    }
};

/** POST /api/settings/email-templates */
export const createEmailTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        const payload = req.body ?? {};
        const validationError = validateCreatePayload(payload);
        if (validationError) return res.status(400).json({ error: validationError });

        const type = payload.type as string;
        const existing = await prisma.emailTemplate.findFirst({ where: { companyId, type } });
        if (existing) {
            return res.status(409).json({ error: `A template for type '${type}' already exists` });
        }

        const template = await prisma.emailTemplate.create({
            data: {
                companyId,
                name: (payload.name as string).trim(),
                subject: payload.subject,
                body: payload.body,
                type,
                isActive: payload.isActive === undefined ? true : payload.isActive,
            },
        });

        res.status(201).json(template);
    } catch (error) {
        console.error('Create email template error:', error);
        res.status(500).json({ error: 'Failed to create template' });
    }
};

/** PUT /api/settings/email-templates/:id */
export const updateEmailTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        const { id } = req.params;
        const payload = req.body ?? {};

        const existing = await prisma.emailTemplate.findFirst({ where: { id, companyId } });
        if (!existing) return res.status(404).json({ error: 'Template not found' });

        if (payload.type !== undefined && payload.type !== existing.type) {
            return res.status(400).json({ error: 'type cannot be changed' });
        }

        const validationError = validateUpdatePayload(payload);
        if (validationError) return res.status(400).json({ error: validationError });

        const data: any = {};
        if (payload.name !== undefined) data.name = (payload.name as string).trim();
        if (payload.subject !== undefined) data.subject = payload.subject;
        if (payload.body !== undefined) data.body = payload.body;
        if (payload.isActive !== undefined) data.isActive = payload.isActive;

        const template = await prisma.emailTemplate.update({ where: { id, companyId }, data });
        res.json(template);
    } catch (error) {
        console.error('Update email template error:', error);
        res.status(500).json({ error: 'Failed to update template' });
    }
};

/** DELETE /api/settings/email-templates/:id */
export const deleteEmailTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        const { id } = req.params;
        const existing = await prisma.emailTemplate.findFirst({ where: { id, companyId } });
        if (!existing) return res.status(404).json({ error: 'Template not found' });

        await prisma.emailTemplate.delete({ where: { id, companyId } });
        res.json({ message: 'Template deleted' });
    } catch (error) {
        console.error('Delete email template error:', error);
        res.status(500).json({ error: 'Failed to delete template' });
    }
};

/** POST /api/settings/email-templates/preview */
export const previewEmailTemplate = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        const { type, subject, body, variables } = req.body ?? {};

        if (typeof type !== 'string' || !type) return res.status(400).json({ error: 'type is required' });
        const meta = getTemplateTypeMeta(type);
        if (!meta) return res.status(400).json({ error: `Unknown template type: ${type}` });

        if (subject !== undefined && (typeof subject !== 'string' || subject.length > MAX_SUBJECT_LENGTH)) {
            return res.status(400).json({ error: `subject must be at most ${MAX_SUBJECT_LENGTH} characters` });
        }
        if (body !== undefined && (typeof body !== 'string' || body.length > MAX_BODY_LENGTH)) {
            return res.status(400).json({ error: `body must be at most ${MAX_BODY_LENGTH} characters` });
        }

        const declaredKeys = new Set(meta.variables.map((variable) => variable.key));
        let userVariables: Record<string, string> = {};
        if (variables !== undefined && variables !== null) {
            if (typeof variables !== 'object' || Array.isArray(variables)) {
                return res.status(400).json({ error: 'variables must be an object' });
            }
            const entries = Object.entries(variables as Record<string, unknown>);
            if (entries.length > MAX_PREVIEW_VARIABLES) {
                return res.status(400).json({ error: `variables must have at most ${MAX_PREVIEW_VARIABLES} entries` });
            }
            const unknownKeys = entries.map(([key]) => key).filter((key) => !declaredKeys.has(key)).sort();
            if (unknownKeys.length > 0) {
                return res.status(400).json({
                    error: `Unknown variable(s) for type '${type}': ${unknownKeys.join(', ')}`,
                });
            }
            for (const [key, value] of entries) {
                if (typeof value !== 'string' || value.length > MAX_PREVIEW_VARIABLE_VALUE) {
                    return res.status(400).json({
                        error: `Variable '${key}' must be a string of at most ${MAX_PREVIEW_VARIABLE_VALUE} characters`,
                    });
                }
                userVariables[key] = value;
            }
        }

        const companyName = await getCompanyName(companyId);
        const samples: Record<string, string> = {};
        for (const variable of meta.variables) samples[variable.key] = variable.sample;
        const merged = { ...samples, companyName, ...userVariables };

        const rendered = renderEmailTemplate(type, { subject: subject ?? '', body: body ?? '' }, merged);
        const html = getBaseTemplate(meta.preview.title, rendered.bodyHtml, companyName, undefined, undefined, {
            themeKey: meta.preview.themeKey,
            heroLabel: meta.preview.heroLabel,
        });

        res.json({ subject: rendered.subject, html, unknownPlaceholders: rendered.unknownPlaceholders });
    } catch (error) {
        console.error('Preview email template error:', error);
        res.status(500).json({ error: 'Failed to render preview' });
    }
};

/** POST /api/settings/email-templates/install-presets */
export const installEmailTemplatePresets = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = companyIdOf(req);
        if (!companyId) return res.status(400).json({ error: 'User/Company not found' });

        const overwrite = req.body?.overwrite === true;
        let created = 0;
        let updated = 0;

        for (const preset of EMAIL_TEMPLATE_DEFAULTS) {
            const existing = await prisma.emailTemplate.findFirst({
                where: { companyId, type: preset.type },
                orderBy: { updatedAt: 'desc' },
            });
            if (!existing) {
                await prisma.emailTemplate.create({
                    data: {
                        companyId,
                        name: preset.name,
                        subject: preset.subject,
                        body: preset.body,
                        type: preset.type,
                        isActive: true,
                    },
                });
                created++;
            } else if (overwrite) {
                await prisma.emailTemplate.update({
                    where: { id: existing.id, companyId },
                    data: {
                        name: preset.name,
                        subject: preset.subject,
                        body: preset.body,
                        isActive: true,
                    },
                });
                updated++;
            }
        }

        res.json({ created, updated, total: EMAIL_TEMPLATE_DEFAULTS.length });
    } catch (error) {
        console.error('Install email template presets error:', error);
        res.status(500).json({ error: 'Failed to install presets' });
    }
};
