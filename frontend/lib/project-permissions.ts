/**
 * Single source of truth for project-role permissions.
 *
 * Why this file exists: the project settings matrix editor, the
 * `useProjectPermissions` hook and the actual gating on project pages used to
 * keep three separate default matrices. They drifted (e.g. the settings editor
 * never rendered/saved the `team` module, so saving permissions removed it and
 * the Members tab disappeared for members). Everything project-permission
 * related must now import from here.
 *
 * Shape stored on `project.settings.permissions`:
 *   { [role]: { [module]: { [action]: boolean } } }
 */

export type ProjectRole = 'manager' | 'lead' | 'member' | 'viewer';

export type ProjectPermissionModule =
    | 'tasks'
    | 'milestones'
    | 'team'
    | 'files'
    | 'wiki'
    | 'financials'
    | 'settings'
    | 'automation'
    | 'api';

export type ProjectPermissionAction = 'view' | 'create' | 'edit' | 'delete';

export type ProjectPermissionMatrix = Partial<
    Record<ProjectRole, Partial<Record<ProjectPermissionModule, Partial<Record<ProjectPermissionAction, boolean>>>>>
>;

export interface ProjectRoleDefinition {
    id: ProjectRole;
    label: string;
}

export const PROJECT_ROLES: readonly ProjectRoleDefinition[] = [
    { id: 'manager', label: 'Manager' },
    { id: 'lead', label: 'Lead' },
    { id: 'member', label: 'Member' },
    { id: 'viewer', label: 'Viewer' },
];

export interface ProjectPermissionModuleDefinition {
    id: ProjectPermissionModule;
    label: string;
    description: string;
    actions: readonly ProjectPermissionAction[];
}

/** Modules shown in the settings matrix (and understood by every gate). */
export const PROJECT_PERMISSION_MODULES: readonly ProjectPermissionModuleDefinition[] = [
    {
        id: 'tasks',
        label: 'Tasks & Issues',
        description: 'Create, edit, move and delete tasks, sprints and backlog items',
        actions: ['view', 'create', 'edit', 'delete'],
    },
    {
        id: 'milestones',
        label: 'Milestones',
        description: 'Timeline and critical path items',
        actions: ['view', 'create', 'edit', 'delete'],
    },
    {
        id: 'team',
        label: 'Team',
        description: 'Project members, roles and client portal access',
        actions: ['view', 'edit'],
    },
    {
        id: 'files',
        label: 'Files',
        description: 'Upload and remove project documents',
        actions: ['view', 'create', 'delete'],
    },
    {
        id: 'wiki',
        label: 'Wiki',
        description: 'Project notes and documentation',
        actions: ['view', 'create', 'edit', 'delete'],
    },
    {
        id: 'financials',
        label: 'Financials',
        description: 'Budget, revenue and expenses',
        actions: ['view'],
    },
    {
        id: 'settings',
        label: 'Project Settings',
        description: 'Project details and configuration',
        actions: ['view', 'edit'],
    },
    {
        id: 'automation',
        label: 'Automation',
        description: 'Notification and workflow rules',
        actions: ['view', 'edit'],
    },
    {
        id: 'api',
        label: 'API Workspace',
        description: 'View API collections, docs, environments and manage access',
        actions: ['view', 'create', 'edit', 'delete'],
    },
];

/**
 * Baseline matrix. A project without saved permissions gets exactly this.
 * Saving merges into it, so a module a role is not allowed to touch is stored
 * as explicit `false` instead of being absent (absence used to mean "deny",
 * which made the Members tab vanish after a settings save).
 */
export const DEFAULT_PROJECT_PERMISSIONS: ProjectPermissionMatrix = {
    manager: {
        tasks: { view: true, create: true, edit: true, delete: true },
        milestones: { view: true, create: true, edit: true, delete: true },
        team: { view: true, edit: true },
        files: { view: true, create: true, delete: true },
        wiki: { view: true, create: true, edit: true, delete: true },
        financials: { view: true },
        settings: { view: true, edit: true },
        automation: { view: true, edit: true },
        api: { view: true, create: true, edit: true, delete: true },
    },
    lead: {
        tasks: { view: true, create: true, edit: true, delete: true },
        milestones: { view: true, create: true, edit: true, delete: true },
        team: { view: true, edit: true },
        files: { view: true, create: true, delete: true },
        wiki: { view: true, create: true, edit: true, delete: true },
        financials: { view: false },
        settings: { view: false, edit: false },
        automation: { view: false, edit: false },
        api: { view: true, create: true, edit: true, delete: false },
    },
    member: {
        tasks: { view: true, create: true, edit: true, delete: false },
        milestones: { view: true, create: false, edit: false, delete: false },
        team: { view: true, edit: false },
        files: { view: true, create: true, delete: false },
        wiki: { view: true, create: true, edit: true, delete: false },
        financials: { view: false },
        settings: { view: false, edit: false },
        automation: { view: false, edit: false },
        api: { view: true, create: false, edit: false, delete: false },
    },
    viewer: {
        tasks: { view: true, create: false, edit: false, delete: false },
        milestones: { view: true, create: false, edit: false, delete: false },
        team: { view: true, edit: false },
        files: { view: true, create: false, delete: false },
        wiki: { view: true, create: false, edit: false, delete: false },
        financials: { view: false },
        settings: { view: false, edit: false },
        automation: { view: false, edit: false },
        api: { view: true, create: false, edit: false, delete: false },
    },
};

const isPlainObject = (value: unknown): value is Record<string, any> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const cloneValue = <T,>(value: T): T => {
    if (Array.isArray(value)) return value.map((item) => cloneValue(item)) as unknown as T;
    if (isPlainObject(value)) {
        const copy: Record<string, any> = {};
        Object.entries(value).forEach(([key, nested]) => {
            copy[key] = cloneValue(nested);
        });
        return copy as T;
    }
    return value;
};

const mergeDeep = (base: unknown, override: unknown): any => {
    if (!isPlainObject(base) || !isPlainObject(override)) {
        return cloneValue(override === undefined ? base : override);
    }
    const result: Record<string, any> = cloneValue(base);
    Object.entries(override).forEach(([key, value]) => {
        result[key] = key in result ? mergeDeep(result[key], value) : cloneValue(value);
    });
    return result;
};

/**
 * Merge whatever is stored on the project over the defaults.
 *
 * - Missing roles/modules/actions fall back to defaults (fixes old projects
 *   that never stored `team`, `files`, `wiki` or `automation`).
 * - Stored values win, including explicit `false`.
 * - Unknown keys stored by older versions are preserved, never dropped.
 */
export const mergeProjectPermissions = (stored?: unknown): ProjectPermissionMatrix =>
    mergeDeep(DEFAULT_PROJECT_PERMISSIONS, stored) as ProjectPermissionMatrix;

const ROLE_ALIASES: Record<string, ProjectRole> = {
    manager: 'manager',
    admin: 'manager',
    owner: 'manager',
    'project manager': 'manager',
    lead: 'lead',
    'team lead': 'lead',
    member: 'member',
    'team member': 'member',
    viewer: 'viewer',
};

/**
 * Roles arrive as strings or relation objects (`{ role: { name } }`,
 * `{ name }`) depending on the endpoint. Normalise to a known ProjectRole;
 * unknown values fall back to the most restrictive role.
 */
export const normalizeProjectRole = (value: unknown): ProjectRole => {
    if (!value) return 'member';
    let name = '';
    if (typeof value === 'string') {
        name = value;
    } else if (isPlainObject(value)) {
        const nested = value.role ?? value.name;
        if (typeof nested === 'string') name = nested;
        else if (isPlainObject(nested) && typeof nested.name === 'string') name = nested.name;
    }
    return ROLE_ALIASES[name.trim().toLowerCase()] ?? 'viewer';
};

/** Core permission check. Deny by default. */
export const canProject = (
    permissions: ProjectPermissionMatrix | null | undefined,
    role: ProjectRole | null | undefined,
    module: ProjectPermissionModule,
    action: ProjectPermissionAction
): boolean => {
    if (!permissions || !role) return false;
    return permissions[role]?.[module]?.[action] === true;
};
