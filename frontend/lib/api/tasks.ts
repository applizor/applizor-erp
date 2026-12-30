/**
 * Typed task API wrappers.
 *
 * Single place for the `/tasks` endpoints used by the task drawer, the shared
 * board and the project task surfaces. Components should not hand-build task
 * URLs; they pass params here and Axios serialises them.
 */
import type { AxiosResponse } from 'axios';
import api from '@/lib/api';

export interface TaskPagination {
    page?: number;
    limit?: number;
    totalPages?: number;
    totalTasks?: number;
}

/**
 * Task row as returned by `GET /tasks` / `GET /tasks/:id`.
 * The backend includes relations per call, so optional fields are expected.
 */
export interface TaskRecord {
    id: string;
    title: string;
    status: string;
    priority: string;
    type: string;
    visibility?: 'internal' | 'client';
    projectId?: string | null;
    description?: string | null;
    dueDate?: string | null;
    startDate?: string | null;
    storyPoints?: number | null;
    sprintId?: string | null;
    epicId?: string | null;
    parentId?: string | null;
    createdClientId?: string | null;
    position?: number;
    updatedAt?: string;
    createdAt?: string;
    project?: { id: string; name: string } | null;
    assignee?: { id: string; firstName: string; lastName: string } | null;
    assignees?: { user?: { id: string; firstName: string; lastName: string } | null }[];
    clientAssignees?: {
        clientTeamMemberId: string;
        clientTeamMember?: { id: string; name: string; email?: string } | null;
    }[];
    epic?: { id: string; title: string } | null;
    creator?: { firstName: string; lastName: string } | null;
    clientCreator?: { name: string } | null;
    hasUnansweredComment?: boolean;
    documents?: {
        id: string;
        name: string;
        filePath: string;
        fileSize: number;
    }[];
    subtasks?: {
        id: string;
        title: string;
        status: string;
        assignee?: { firstName: string } | null;
    }[];
    _count?: { comments?: number; documents?: number; subtasks?: number };
}

export interface TaskListResponse {
    tasks?: TaskRecord[];
    pagination?: TaskPagination;
}

export interface TaskListParams {
    projectId?: string;
    sprintId?: string;
    assigneeId?: string;
    type?: string;
    priority?: string;
    status?: string;
    search?: string;
    page?: number;
    limit?: number;
    compact?: '1' | '0';
    sort?: 'position' | 'updated';
    updatedFrom?: string;
    updatedTo?: string;
    dueFrom?: string;
    dueTo?: string;
}

/**
 * Result of `POST /tasks/import` (multipart `file`).
 * Rows are committed one by one: successful rows are kept even when others fail.
 */
export interface TaskImportResult {
    successCount: number;
    failureCount: number;
    failures: { row: number | string; error: string }[];
}

/** Partial body accepted by `PUT /tasks/:id` (backend validates each field). */
export interface TaskPatch {
    title?: string;
    description?: string | null;
    status?: string;
    priority?: string;
    type?: string;
    visibility?: 'internal' | 'client';
    dueDate?: string | null;
    startDate?: string | null;
    storyPoints?: number;
    assigneeIds?: string[];
    clientAssigneeIds?: string[];
    sprintId?: string | null;
    epicId?: string | null;
    parentId?: string | null;
    milestoneId?: string | null;
    position?: number;
}

export interface TaskCreateInput extends TaskPatch {
    projectId?: string;
}

export interface TaskComment {
    id: string;
    content: string;
    createdAt?: string;
    parentId?: string | null;
    isInternal?: boolean;
    userId?: string | null;
    clientId?: string | null;
    clientMemberId?: string | null;
    user?: { id: string; firstName: string; lastName: string } | null;
    client?: { id: string; name: string } | null;
    clientMember?: { id: string; name: string } | null;
    replies?: TaskComment[];
    [key: string]: unknown;
}

export interface TaskHistoryEntry {
    id: string;
    field: string;
    oldValue?: string | null;
    newValue?: string | null;
    createdAt: string;
    user?: { firstName: string; lastName: string } | null;
    client?: { name: string } | null;
}

export const tasksApi = {
    list: (params: TaskListParams = {}): Promise<TaskListResponse> =>
        api.get('/tasks', { params }).then((res) => res.data),

    counts: (params: Omit<TaskListParams, 'status' | 'page' | 'limit'> = {}): Promise<Record<string, number>> =>
        api.get('/tasks/counts', { params }).then((res) => res.data),

    /** Server CSV export (same scope/filters as the list, capped at 5000 rows). */
    exportCsv: (params: TaskListParams = {}): Promise<AxiosResponse<Blob>> =>
        api.get('/tasks/export', { params, responseType: 'blob' }),

    /** Multipart CSV import; the backend reports per-row failures in the response body. */
    importCsv: (file: File): Promise<AxiosResponse<TaskImportResult>> => {
        const formData = new FormData();
        formData.append('file', file);
        return api.post('/tasks/import', formData);
    },

    get: (taskId: string): Promise<TaskRecord> =>
        api.get(`/tasks/${taskId}`).then((res) => res.data),

    create: (data: TaskCreateInput | FormData): Promise<TaskRecord> =>
        api.post('/tasks', data).then((res) => res.data),

    update: (taskId: string, patch: TaskPatch): Promise<TaskRecord> =>
        api.put(`/tasks/${taskId}`, patch).then((res) => res.data),

    remove: (taskId: string): Promise<void> =>
        api.delete(`/tasks/${taskId}`).then(() => undefined),

    bulkUpdateStatus: (taskIds: string[], status: string): Promise<void> =>
        api.put('/tasks/bulk-update', { taskIds, status }).then(() => undefined),

    comments: (taskId: string): Promise<TaskComment[]> =>
        api.get(`/tasks/${taskId}/comments`).then((res) => res.data),

    addComment: (
        taskId: string,
        data: { content: string; parentId?: string | null; isInternal?: boolean }
    ): Promise<TaskComment> =>
        api.post(`/tasks/${taskId}/comments`, data).then((res) => res.data),

    deleteComment: (taskId: string, commentId: string): Promise<void> =>
        api.delete(`/tasks/${taskId}/comments/${commentId}`).then(() => undefined),

    history: (taskId: string): Promise<TaskHistoryEntry[]> =>
        api.get(`/tasks/${taskId}/history`).then((res) => res.data),

    uploadDocuments: (taskId: string, formData: FormData): Promise<unknown> =>
        api
            .post(`/tasks/${taskId}/documents`, formData, {
                headers: { 'Content-Type': 'multipart/form-data' },
            })
            .then((res) => res.data),

    deleteDocument: (documentId: string): Promise<void> =>
        api.delete(`/documents/${documentId}`).then(() => undefined),

    getUserOrder: (scopeKey: string, viewMode: 'board' | 'list'): Promise<{ state: unknown | null; updatedAt: string | null }> =>
        api.get('/tasks/user-order', { params: { scopeKey, viewMode } }).then((res) => res.data),

    putUserOrder: (scopeKey: string, viewMode: 'board' | 'list', state: { ranks: Record<string, number>; updatedAt: number }): Promise<unknown> =>
        api.put('/tasks/user-order', { scopeKey, viewMode, state }).then((res) => res.data),
};
