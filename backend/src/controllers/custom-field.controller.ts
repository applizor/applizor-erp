import { Response } from 'express';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import {
    CUSTOM_FIELD_TYPES,
    isValidCustomFieldType,
    normalizeCustomFieldOptions,
    slugifyCustomFieldKey,
    CustomFieldType,
} from '../services/custom-field.service';

/**
 * PM P3 item 27: custom field definitions CRUD (`/api/custom-fields`).
 * Permissions route-level hain: read = Company.read, writes = Company.update.
 * Entity abhi sirf 'task' hai.
 */

const ENTITY = 'task';

function parseOrder(raw: unknown): { value?: number; error?: string } {
    if (raw === undefined) return {};
    const num = typeof raw === 'number' ? raw : Number(raw);
    if (!Number.isInteger(num) || num < 0) return { error: 'order must be a non-negative integer' };
    return { value: num };
}

export const getCustomFields = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const entity = typeof req.query.entity === 'string' && req.query.entity ? req.query.entity : ENTITY;
        const includeInactive = req.query.includeInactive === 'true';

        const definitions = await prisma.customFieldDefinition.findMany({
            where: { companyId, entity, ...(includeInactive ? {} : { isActive: true }) },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        });
        res.json(definitions);
    } catch (error) {
        console.error('Get Custom Fields Error:', error);
        res.status(500).json({ error: 'Failed to fetch custom fields' });
    }
};

export const createCustomField = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { name, type, options, isRequired, order } = req.body;

        if (typeof name !== 'string' || name.trim() === '') {
            return res.status(400).json({ error: 'Name is required' });
        }
        if (!isValidCustomFieldType(type)) {
            return res.status(400).json({ error: `Invalid type. Allowed: ${CUSTOM_FIELD_TYPES.join(', ')}` });
        }
        const normalizedOptions = normalizeCustomFieldOptions(type, options);
        if (normalizedOptions.error) return res.status(400).json({ error: normalizedOptions.error });

        if (isRequired !== undefined && typeof isRequired !== 'boolean') {
            return res.status(400).json({ error: 'isRequired must be a boolean' });
        }
        const parsedOrder = parseOrder(order);
        if (parsedOrder.error) return res.status(400).json({ error: parsedOrder.error });

        const key = slugifyCustomFieldKey(name);
        if (!key) return res.status(400).json({ error: 'Name must contain letters or numbers' });

        const existing = await prisma.customFieldDefinition.findFirst({
            where: { companyId, entity: ENTITY, key },
        });
        if (existing) {
            return res.status(409).json({ error: 'A custom field with this name already exists' });
        }

        try {
            const created = await prisma.customFieldDefinition.create({
                data: {
                    companyId,
                    entity: ENTITY,
                    name: name.trim(),
                    key,
                    type,
                    options: normalizedOptions.value as any,
                    isRequired: isRequired ?? false,
                    order: parsedOrder.value ?? 0,
                },
            });
            res.status(201).json(created);
        } catch (error: any) {
            // Unique race: @@unique([companyId, entity, key])
            if (error?.code === 'P2002') {
                return res.status(409).json({ error: 'A custom field with this name already exists' });
            }
            throw error;
        }
    } catch (error) {
        console.error('Create Custom Field Error:', error);
        res.status(500).json({ error: 'Failed to create custom field' });
    }
};

export const updateCustomField = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { id } = req.params;

        const definition = await prisma.customFieldDefinition.findFirst({ where: { id, companyId } });
        if (!definition) return res.status(404).json({ error: 'Custom field not found' });

        const { name, type, options, isRequired, order } = req.body;
        const data: any = {};

        if (name !== undefined) {
            if (typeof name !== 'string' || name.trim() === '') {
                return res.status(400).json({ error: 'Name must be a non-empty string' });
            }
            data.name = name.trim();
        }

        let nextType: CustomFieldType = definition.type as CustomFieldType;
        if (type !== undefined) {
            if (!isValidCustomFieldType(type)) {
                return res.status(400).json({ error: `Invalid type. Allowed: ${CUSTOM_FIELD_TYPES.join(', ')}` });
            }
            nextType = type;
            data.type = type;
        }

        // Type ya options change ho to resulting type ke against validate karo.
        if (type !== undefined || options !== undefined) {
            const normalizedOptions = normalizeCustomFieldOptions(
                nextType,
                options !== undefined ? options : definition.options
            );
            if (normalizedOptions.error) return res.status(400).json({ error: normalizedOptions.error });
            data.options = normalizedOptions.value as any;
        }

        if (isRequired !== undefined) {
            if (typeof isRequired !== 'boolean') {
                return res.status(400).json({ error: 'isRequired must be a boolean' });
            }
            data.isRequired = isRequired;
        }

        const parsedOrder = parseOrder(order);
        if (parsedOrder.error) return res.status(400).json({ error: parsedOrder.error });
        if (parsedOrder.value !== undefined) data.order = parsedOrder.value;

        const updated = await prisma.customFieldDefinition.update({ where: { id }, data });
        res.json(updated);
    } catch (error) {
        console.error('Update Custom Field Error:', error);
        res.status(500).json({ error: 'Failed to update custom field' });
    }
};

export const deleteCustomField = async (req: AuthRequest, res: Response) => {
    try {
        const companyId = req.user!.companyId;
        const { id } = req.params;

        const definition = await prisma.customFieldDefinition.findFirst({ where: { id, companyId } });
        if (!definition) return res.status(404).json({ error: 'Custom field not found' });

        // Values exist -> soft deactivate (data preserve), warna hard delete.
        const valueCount = await prisma.customFieldValue.count({ where: { definitionId: id } });
        if (valueCount > 0) {
            await prisma.customFieldDefinition.update({ where: { id }, data: { isActive: false } });
            return res.json({ deactivated: true, id });
        }

        await prisma.customFieldDefinition.delete({ where: { id } });
        res.json({ deleted: true, id });
    } catch (error) {
        console.error('Delete Custom Field Error:', error);
        res.status(500).json({ error: 'Failed to delete custom field' });
    }
};
