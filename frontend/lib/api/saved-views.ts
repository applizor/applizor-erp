/**
 * Saved views API wrappers (`/saved-views`).
 *
 * A saved view stores a named, reusable filter set for one entity (`tasks`).
 * `filters` is an opaque JSON object owned by the consuming surface, so it is
 * typed as `Record<string, unknown>` and validated where it is applied.
 */
import api from '@/lib/api';

/** Row as returned by `GET /saved-views` (own views + company-shared views). */
export interface SavedView {
    id: string;
    companyId: string;
    userId: string;
    entity: string;
    name: string;
    filters: Record<string, unknown>;
    isShared: boolean;
    createdAt: string;
    updatedAt: string;
}

export interface SavedViewInput {
    name: string;
    entity: string;
    filters: Record<string, unknown>;
    isShared?: boolean;
}

export const savedViewsApi = {
    /** Own views + views shared by other users in the company. */
    list: async (): Promise<SavedView[]> => {
        const res = await api.get('/saved-views');
        return res.data;
    },

    create: async (input: SavedViewInput): Promise<SavedView> => {
        const res = await api.post('/saved-views', input);
        return res.data;
    },

    /** Only the owner may delete a view (enforced by the backend). */
    remove: async (id: string): Promise<void> => {
        await api.delete(`/saved-views/${id}`);
    },
};
