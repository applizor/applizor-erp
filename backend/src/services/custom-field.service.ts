import prisma from '../prisma/client';

/**
 * PM P3 item 27: custom fields.
 *
 * Definitions company-scoped hain (`entity` default 'task'). Task payload
 * `customFields: { [key]: value }` inhi active definitions se validate hota hai
 * aur values `CustomFieldValue` me upsert hoti hain.
 */

export const CUSTOM_FIELD_TYPES = ['text', 'number', 'date', 'select', 'multiselect', 'checkbox'] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

export function isValidCustomFieldType(value: unknown): value is CustomFieldType {
    return typeof value === 'string' && (CUSTOM_FIELD_TYPES as readonly string[]).includes(value);
}

/** Name -> stable key (`Client Name` -> `client_name`). */
export function slugifyCustomFieldKey(name: string): string {
    return name
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '')
        .slice(0, 64);
}

/** options Json se string[] (invalid rows ignore). */
export function customFieldOptionValues(options: unknown): string[] {
    if (!Array.isArray(options)) return [];
    return options.filter((option): option is string => typeof option === 'string' && option.trim() !== '');
}

/**
 * Type ke hisab se options normalize karta hai:
 * - select/multiselect: non-empty unique string array required
 * - baaki types: options meaningless -> null
 */
export function normalizeCustomFieldOptions(
    type: CustomFieldType,
    options: unknown
): { value?: string[] | null; error?: string } {
    if (type !== 'select' && type !== 'multiselect') return { value: null };
    if (options === undefined || options === null) {
        return { error: `options are required for ${type} custom fields` };
    }
    if (!Array.isArray(options) || options.some((option) => typeof option !== 'string' || option.trim() === '')) {
        return { error: 'options must be an array of non-empty strings' };
    }
    const unique = Array.from(new Set((options as string[]).map((option) => option.trim())));
    if (unique.length === 0) return { error: `options are required for ${type} custom fields` };
    if (unique.length > 200) return { error: 'Too many options (max 200)' };
    return { value: unique };
}

export type ValidatedCustomFieldValue = {
    definitionId: string;
    key: string;
    value?: unknown;
    clear?: boolean;
};

type DefinitionLike = {
    id: string;
    key: string;
    name: string;
    type: string;
    options?: unknown;
    isRequired?: boolean;
};

function validateValueForDefinition(
    definition: DefinitionLike,
    raw: unknown
): { value?: unknown; clear?: boolean; error?: string } {
    if (raw === null || raw === undefined) {
        if (definition.isRequired) return { error: `Custom field "${definition.name}" is required` };
        return { clear: true };
    }

    switch (definition.type) {
        case 'text': {
            if (typeof raw !== 'string') return { error: `Custom field "${definition.name}" must be a string` };
            if (raw.length > 5000) return { error: `Custom field "${definition.name}" is too long` };
            return { value: raw };
        }
        case 'number': {
            const num = typeof raw === 'number'
                ? raw
                : (typeof raw === 'string' && raw.trim() !== '' ? Number(raw) : NaN);
            if (!Number.isFinite(num)) return { error: `Custom field "${definition.name}" must be a finite number` };
            return { value: num };
        }
        case 'date': {
            const date = raw instanceof Date ? raw : (typeof raw === 'string' ? new Date(raw) : null);
            if (!date || Number.isNaN(date.getTime())) {
                return { error: `Custom field "${definition.name}" must be a valid date` };
            }
            return { value: date.toISOString() };
        }
        case 'select': {
            const options = customFieldOptionValues(definition.options);
            if (typeof raw !== 'string' || !options.includes(raw)) {
                return { error: `Custom field "${definition.name}" must be one of: ${options.join(', ')}` };
            }
            return { value: raw };
        }
        case 'multiselect': {
            const options = customFieldOptionValues(definition.options);
            if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string' || !options.includes(item))) {
                return { error: `Custom field "${definition.name}" must be an array of: ${options.join(', ')}` };
            }
            return { value: Array.from(new Set(raw as string[])) };
        }
        case 'checkbox': {
            if (typeof raw !== 'boolean') return { error: `Custom field "${definition.name}" must be a boolean` };
            return { value: raw };
        }
        default:
            return { error: `Unsupported custom field type: ${definition.type}` };
    }
}

/**
 * `customFields` payload ko company ke active task definitions se validate karta hai.
 * - unknown/inactive key -> error
 * - per-type validation
 * - required definition ka value na payload me na existingValues me -> error
 * - null (non-required) -> clear
 */
export async function validateCustomFieldValues(params: {
    companyId: string;
    customFields: unknown;
    existingValues?: Record<string, unknown>;
}): Promise<{ values?: ValidatedCustomFieldValue[]; error?: string }> {
    const { companyId, existingValues = {} } = params;
    const customFields = params.customFields === undefined || params.customFields === null ? {} : params.customFields;

    if (typeof customFields !== 'object' || Array.isArray(customFields)) {
        return { error: 'customFields must be an object' };
    }
    const provided = customFields as Record<string, unknown>;

    const definitions = await prisma.customFieldDefinition.findMany({
        where: { companyId, entity: 'task', isActive: true },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
    });
    const byKey = new Map<string, DefinitionLike>(definitions.map((definition) => [definition.key, definition]));

    for (const key of Object.keys(provided)) {
        if (!byKey.has(key)) return { error: `Unknown custom field: ${key}` };
    }

    const values: ValidatedCustomFieldValue[] = [];
    for (const [key, raw] of Object.entries(provided)) {
        const definition = byKey.get(key)!;
        const validated = validateValueForDefinition(definition, raw);
        if (validated.error) return { error: validated.error };
        values.push({ definitionId: definition.id, key, value: validated.value, clear: validated.clear });
    }

    for (const definition of definitions) {
        if (!definition.isRequired) continue;
        const providedValue = Object.prototype.hasOwnProperty.call(provided, definition.key)
            ? provided[definition.key]
            : undefined;
        const hasProvided = providedValue !== undefined && providedValue !== null;
        const existing = existingValues[definition.key];
        const hasExisting = existing !== undefined && existing !== null;
        if (!hasProvided && !hasExisting) {
            return { error: `Custom field "${definition.name}" is required` };
        }
    }

    return { values };
}

/** Task ke existing custom field values key->value map me (required merge check ke liye). */
export async function getTaskCustomFieldValueMap(taskId: string): Promise<Record<string, unknown>> {
    const rows = await prisma.customFieldValue.findMany({
        where: { taskId },
        include: { definition: { select: { key: true } } },
    });
    const map: Record<string, unknown> = {};
    for (const row of rows) {
        if (row.definition?.key) map[row.definition.key] = row.value;
    }
    return map;
}

/** Validated values ko transaction ke andar upsert (ya clear) karta hai. */
export async function upsertTaskCustomFieldValues(
    tx: any,
    taskId: string,
    values: ValidatedCustomFieldValue[]
): Promise<void> {
    for (const entry of values) {
        if (entry.clear) {
            await tx.customFieldValue.deleteMany({
                where: { definitionId: entry.definitionId, taskId },
            });
        } else {
            await tx.customFieldValue.upsert({
                where: { definitionId_taskId: { definitionId: entry.definitionId, taskId } },
                update: { value: entry.value as any },
                create: { definitionId: entry.definitionId, taskId, value: entry.value as any },
            });
        }
    }
}

/** Prisma include rows -> `[{key, name, type, value}]` response shape. */
export function mapCustomFieldValues(rows: any[] = []): Array<{ key: string; name: string; type: string; value: unknown }> {
    return (rows || [])
        .filter((row) => row?.definition)
        .map((row) => ({
            key: row.definition.key,
            name: row.definition.name,
            type: row.definition.type,
            value: row.value,
        }));
}
