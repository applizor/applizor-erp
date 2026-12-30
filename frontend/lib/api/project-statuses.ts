/**
 * Typed project workflow status API wrappers (`ProjectStatus`).
 *
 * Per-project task workflow (custom columns on the task board / drawer).
 * Backend routes (all company-scoped, project permission enforced):
 *   GET    /projects/:id/statuses
 *   POST   /projects/:id/statuses
 *   PUT    /projects/statuses/:statusId
 *   DELETE /projects/statuses/:statusId
 *   PUT    /projects/:id/statuses/reorder   body: { ids: string[] }
 */
import api from '@/lib/api';

export type ProjectStatusCategory =
    | 'backlog'
    | 'todo'
    | 'in_progress'
    | 'blocked'
    | 'review'
    | 'done'
    | 'cancelled';

export interface ProjectStatusRecord {
    id: string;
    projectId: string;
    name: string;
    /** Task status value (unique per project). */
    key: string;
    category: ProjectStatusCategory | string;
    /** Hex color, e.g. `#64748b`. Workflow config data, not a UI token. */
    color: string;
    order: number;
    isDefault: boolean;
    portalVisible: boolean;
    createdAt?: string;
    updatedAt?: string;
}

export interface ProjectStatusInput {
    name: string;
    category: ProjectStatusCategory;
    color?: string;
    /** Optional explicit key; backend slugifies name when omitted. */
    key?: string;
    order?: number;
    portalVisible?: boolean;
}

/** `PUT /projects/statuses/:statusId` body (key is immutable). */
export type ProjectStatusPatch = Partial<Omit<ProjectStatusInput, 'key'>>;

export const PROJECT_STATUS_CATEGORIES: { value: ProjectStatusCategory; label: string }[] = [
    { value: 'backlog', label: 'Backlog' },
    { value: 'todo', label: 'To Do' },
    { value: 'in_progress', label: 'In Progress' },
    { value: 'blocked', label: 'Blocked / On Hold' },
    { value: 'review', label: 'Review' },
    { value: 'done', label: 'Done' },
    { value: 'cancelled', label: 'Cancelled' },
];

/** Status label when no workflow config matches the stored task status. */
export const fallbackStatusLabel = (key: string): string =>
    (key || 'unknown')
        .replace(/[_-]+/g, ' ')
        .trim()
        .replace(/\b\w/g, (char) => char.toUpperCase());

export const projectStatusesApi = {
    list: (projectId: string): Promise<ProjectStatusRecord[]> =>
        api.get(`/projects/${projectId}/statuses`).then((res) => res.data),

    create: (projectId: string, data: ProjectStatusInput): Promise<ProjectStatusRecord> =>
        api.post(`/projects/${projectId}/statuses`, data).then((res) => res.data),

    update: (statusId: string, data: ProjectStatusPatch): Promise<ProjectStatusRecord> =>
        api.put(`/projects/statuses/${statusId}`, data).then((res) => res.data),

    remove: (statusId: string): Promise<void> =>
        api.delete(`/projects/statuses/${statusId}`).then(() => undefined),

    /** `ids` must contain every status of the project exactly once, in the new order. */
    reorder: (projectId: string, ids: string[]): Promise<ProjectStatusRecord[]> =>
        api.put(`/projects/${projectId}/statuses/reorder`, { ids }).then((res) => res.data),
};
