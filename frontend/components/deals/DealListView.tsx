'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import axios from 'axios';
import {
    ArrowDown,
    ArrowUp,
    ArrowUpDown,
    Plus,
    RotateCcw,
    Search,
    Target,
} from 'lucide-react';
import api from '@/lib/api';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import { formatCurrency, formatDate } from '@/lib/format';
import {
    Deal,
    DealListParams,
    DealListResponse,
    DealSortField,
    DealSortOrder,
    dealsApi,
} from '@/lib/api/deals';
import { DEAL_STAGES, DealStage } from '@/lib/deal-stages';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { DealFormDialog } from './DealFormDialog';
import type { DealFormSubmitPayload } from './DealFormDialog';

/**
 * D8-F4: deals list view (spec §5.3) - filter bar, dense desktop table,
 * mobile card list, sortable headers and the shared `Pagination` wired to the
 * `{ deals, pagination }` envelope (§3.0).
 *
 * Filters live in the page so the board/list toggle keeps them; this view owns
 * only the applied page/sort state and the debounced search input. Row actions
 * reuse F2's `DealFormDialog` for edit and `useConfirm` + `DELETE /deals/:id`
 * for delete (a 409 keeps the row and toasts the server message).
 */

export interface DealFilters {
    search: string;
    stage: DealStage | 'all';
    ownerId: string;
    clientId: string;
}

export const DEFAULT_DEAL_FILTERS: DealFilters = {
    search: '',
    stage: 'all',
    ownerId: '',
    clientId: '',
};

interface DealListViewProps {
    /** Filter state owned by the page (kept across the board/list toggle). */
    filters: DealFilters;
    onFiltersChange: (filters: DealFilters) => void;
    /** Bump to reload (e.g. a deal was created from the page header). */
    refreshKey?: number;
    /** Opens the page-owned New Deal dialog. */
    onNewDeal?: () => void;
    /** Called after a mutation so the page can refresh the metrics strip. */
    onDataChanged?: () => void;
}

interface RelationOption {
    id: string;
    name: string;
}

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

const ACTION_BASE =
    'inline-flex min-h-[24px] items-center justify-center rounded-md border px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1';
const ACTION_NEUTRAL = `${ACTION_BASE} border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900`;
const ACTION_EDIT = `${ACTION_BASE} border-amber-200 bg-amber-50/50 text-amber-700 hover:border-amber-300 hover:text-amber-800`;
const ACTION_DELETE = `${ACTION_BASE} border-rose-200 bg-rose-50/50 text-rose-700 hover:border-rose-300 hover:text-rose-800`;

/** Server `{ error }` message when present, else a fallback (spec §3.9). */
const serverErrorMessage = (err: unknown, fallback: string): string => {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        if (data?.error) return data.error;
    }
    return fallback;
};

/** Stage badge: token background + dot + text label (never color-only). */
function StageBadge({ stage }: { stage: string }) {
    const meta = DEAL_STAGES.find((entry) => entry.key === stage);
    return (
        <span
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${
                meta?.chipClass ?? 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {meta?.label ?? stage}
        </span>
    );
}

const nameFrom = (options: RelationOption[], id?: string | null): string | null =>
    id ? options.find((option) => option.id === id)?.name ?? null : null;

export function DealListView({
    filters,
    onFiltersChange,
    refreshKey = 0,
    onNewDeal,
    onDataChanged,
}: DealListViewProps) {
    const { can } = usePermission();
    const toast = useToast();
    const { confirm } = useConfirm();
    const canUpdate = can('Deal', 'update');
    const canDelete = can('Deal', 'delete');

    const [result, setResult] = useState<DealListResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(10);
    const [sortBy, setSortBy] = useState<DealSortField>('createdAt');
    const [sortOrder, setSortOrder] = useState<DealSortOrder>('desc');
    const [reloadKey, setReloadKey] = useState(0);

    const [owners, setOwners] = useState<RelationOption[]>([]);
    const [clients, setClients] = useState<RelationOption[]>([]);
    const [leads, setLeads] = useState<RelationOption[]>([]);
    const [optionsError, setOptionsError] = useState('');

    const [searchInput, setSearchInput] = useState(filters.search);

    const [editOpen, setEditOpen] = useState(false);
    const [editingDeal, setEditingDeal] = useState<Deal | null>(null);

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    // Request params from the page filters + local page/sort state (§3.2).
    const buildParams = useCallback((): DealListParams => {
        const params: DealListParams = { page, limit, sortBy, sortOrder };
        const search = filters.search.trim();
        if (search) params.search = search;
        if (filters.stage !== 'all') params.stage = filters.stage;
        if (filters.ownerId) params.ownerId = filters.ownerId;
        if (filters.clientId) params.clientId = filters.clientId;
        return params;
    }, [page, limit, sortBy, sortOrder, filters]);

    useEffect(() => {
        let cancelled = false;
        const load = async () => {
            setLoading(true);
            setError('');
            try {
                const response = await dealsApi.list(buildParams());
                if (cancelled) return;
                setResult(response);
                // Filters/delete can leave the page past the last result page.
                if (
                    response.deals.length === 0 &&
                    response.pagination.total > 0 &&
                    response.pagination.page > 1
                ) {
                    setPage(response.pagination.totalPages);
                }
            } catch (err: unknown) {
                if (!cancelled) {
                    setError(serverErrorMessage(err, 'Failed to load deals'));
                    setResult(null);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };
        void load();
        return () => {
            cancelled = true;
        };
    }, [buildParams, refreshKey, reloadKey]);

    // Owner/client/lead names: `GET /deals` returns scalars (FK ids) only (§3.2),
    // so names resolve against the company lists already loaded for the filters.
    useEffect(() => {
        let cancelled = false;
        (async () => {
            try {
                const [usersRes, clientsRes, leadsRes] = await Promise.all([
                    api.get('/auth'),
                    api.get('/clients', { params: { limit: 100 } }),
                    api.get('/leads', { params: { limit: 100 } }),
                ]);
                if (cancelled) return;
                const users: Array<{ id: string; name?: string }> = Array.isArray(usersRes.data)
                    ? usersRes.data
                    : [];
                setOwners(users.map((user) => ({ id: user.id, name: user.name || user.id })));
                const clientRows: Array<{ id: string; name: string }> =
                    clientsRes.data?.clients ?? [];
                setClients(clientRows.map((client) => ({ id: client.id, name: client.name })));
                const leadRows: Array<{ id: string; name: string }> = leadsRes.data?.leads ?? [];
                setLeads(leadRows.map((lead) => ({ id: lead.id, name: lead.name })));
            } catch {
                if (!cancelled) setOptionsError('Could not load company users, clients or leads.');
            }
        })();
        return () => {
            cancelled = true;
        };
    }, []);

    // Parent resets (clear, board → list jump) flow back into the input.
    useEffect(() => {
        setSearchInput(filters.search);
    }, [filters.search]);

    // Debounced search: commit 300 ms after typing stops (§5.3).
    useEffect(() => {
        const trimmed = searchInput.trim();
        if (trimmed === filters.search) return;
        const timer = setTimeout(() => {
            onFiltersChange({ ...filters, search: trimmed });
            setPage(1);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchInput, filters, onFiltersChange]);

    const hasActiveFilters =
        Boolean(filters.search) ||
        filters.stage !== 'all' ||
        Boolean(filters.ownerId) ||
        Boolean(filters.clientId);

    const clearFilters = () => {
        onFiltersChange({ ...DEFAULT_DEAL_FILTERS });
        setPage(1);
    };

    const toggleSort = (field: DealSortField) => {
        setPage(1);
        if (sortBy === field) {
            setSortOrder((order) => (order === 'asc' ? 'desc' : 'asc'));
        } else {
            setSortBy(field);
            setSortOrder('asc');
        }
    };

    const sortableHead = (
        field: DealSortField,
        label: string,
        align: 'left' | 'right' = 'left'
    ) => {
        const active = sortBy === field;
        return (
            <th
                scope="col"
                aria-sort={active ? (sortOrder === 'asc' ? 'ascending' : 'descending') : 'none'}
                className={align === 'right' ? 'text-right' : 'text-left'}
            >
                <button
                    type="button"
                    onClick={() => toggleSort(field)}
                    className={`inline-flex items-center gap-1 rounded font-black uppercase tracking-widest transition-colors hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 ${
                        active ? 'text-slate-900' : 'text-slate-500'
                    }`}
                >
                    {label}
                    {active ? (
                        sortOrder === 'asc' ? (
                            <ArrowUp size={10} aria-hidden="true" />
                        ) : (
                            <ArrowDown size={10} aria-hidden="true" />
                        )
                    ) : (
                        <ArrowUpDown size={10} aria-hidden="true" className="opacity-40" />
                    )}
                </button>
            </th>
        );
    };

    const openEdit = (deal: Deal) => {
        setEditingDeal(deal);
        setEditOpen(true);
    };

    const handleEditSubmit = async (payload: DealFormSubmitPayload) => {
        if (payload.mode !== 'edit') return;
        // Rejections bubble to the dialog, which shows the server error inline.
        const response = await dealsApi.update(payload.dealId, payload.values);
        toast.success(response.message);
        setEditOpen(false);
        setEditingDeal(null);
        onDataChanged?.();
        reload();
    };

    const handleDelete = async (deal: Deal) => {
        const confirmed = await confirm({
            title: 'Delete Deal',
            message: `Delete "${deal.name}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!confirmed) return;

        try {
            const response = await dealsApi.delete(deal.id);
            toast.success(response.message);
            onDataChanged?.();
            // Step back a page when the last row on it is gone.
            if (result && result.deals.length === 1 && page > 1) setPage(page - 1);
            else reload();
        } catch (err: unknown) {
            // 409 (linked quotations) keeps the row and the page in place.
            toast.error(serverErrorMessage(err, 'Failed to delete deal'));
        }
    };

    const subtitleOf = (deal: Deal): string =>
        deal.client?.name ??
        nameFrom(clients, deal.clientId) ??
        deal.lead?.name ??
        nameFrom(leads, deal.leadId) ??
        (deal.leadId ? 'Lead-linked' : 'Standalone deal');

    const ownerOf = (deal: Deal): string =>
        deal.owner?.name ??
        nameFrom(owners, deal.ownerId) ??
        (deal.ownerId ? 'Assigned' : 'Unassigned');

    const rowActions = (deal: Deal) => (
        <>
            <Link href={`/deals/${deal.id}`} className={ACTION_NEUTRAL} aria-label={`Open ${deal.name}`}>
                Open
            </Link>
            {canUpdate && (
                <button
                    type="button"
                    onClick={() => openEdit(deal)}
                    className={ACTION_EDIT}
                    aria-label={`Edit ${deal.name}`}
                >
                    Edit
                </button>
            )}
            {canDelete && (
                <button
                    type="button"
                    onClick={() => void handleDelete(deal)}
                    className={ACTION_DELETE}
                    aria-label={`Delete ${deal.name}`}
                >
                    Delete
                </button>
            )}
        </>
    );

    const deals = result?.deals ?? [];
    const showEmpty = !loading && result !== null && deals.length === 0;

    return (
        <div className="space-y-4">
            {/* Filter bar (§5.3): search + stage + owner + client. */}
            <div className="ent-card p-3">
                <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
                    <div className="min-w-0 md:w-40">
                        <label htmlFor="deal-filter-stage" className="ent-label">
                            Stage
                        </label>
                        <select
                            id="deal-filter-stage"
                            className="ent-select"
                            value={filters.stage}
                            onChange={(e) => {
                                onFiltersChange({
                                    ...filters,
                                    stage: e.target.value as DealStage | 'all',
                                });
                                setPage(1);
                            }}
                        >
                            <option value="all">All stages</option>
                            {DEAL_STAGES.map((stage) => (
                                <option key={stage.key} value={stage.key}>
                                    {stage.label}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="min-w-0 md:w-48">
                        <label htmlFor="deal-filter-owner" className="ent-label">
                            Owner
                        </label>
                        <select
                            id="deal-filter-owner"
                            className="ent-select"
                            value={filters.ownerId}
                            onChange={(e) => {
                                onFiltersChange({ ...filters, ownerId: e.target.value });
                                setPage(1);
                            }}
                        >
                            <option value="">All owners</option>
                            {owners.map((owner) => (
                                <option key={owner.id} value={owner.id}>
                                    {owner.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="min-w-0 md:w-48">
                        <label htmlFor="deal-filter-client" className="ent-label">
                            Client
                        </label>
                        <select
                            id="deal-filter-client"
                            className="ent-select"
                            value={filters.clientId}
                            onChange={(e) => {
                                onFiltersChange({ ...filters, clientId: e.target.value });
                                setPage(1);
                            }}
                        >
                            <option value="">All clients</option>
                            {clients.map((client) => (
                                <option key={client.id} value={client.id}>
                                    {client.name}
                                </option>
                            ))}
                        </select>
                    </div>

                    <div className="min-w-0 md:min-w-[200px] md:flex-1">
                        <label htmlFor="deal-filter-search" className="ent-label">
                            Search
                        </label>
                        <div className="relative">
                            <Search
                                size={13}
                                aria-hidden="true"
                                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                            />
                            <input
                                id="deal-filter-search"
                                type="search"
                                maxLength={100}
                                placeholder="Name, client or lead"
                                className="ent-input w-full pl-8"
                                value={searchInput}
                                onChange={(e) => setSearchInput(e.target.value)}
                            />
                        </div>
                    </div>

                    {hasActiveFilters && (
                        <button
                            type="button"
                            onClick={clearFilters}
                            className="ent-button-secondary inline-flex items-center gap-1.5"
                        >
                            <RotateCcw size={13} aria-hidden="true" />
                            Clear
                        </button>
                    )}
                </div>
                {optionsError && (
                    <p role="status" className="mt-2 text-[9px] font-bold text-rose-600">
                        {optionsError}
                    </p>
                )}
            </div>

            {error ? (
                <ErrorState title="Couldn't load deals" message={error} onRetry={reload} />
            ) : showEmpty ? (
                <EmptyState
                    icon={hasActiveFilters ? Search : Target}
                    title={hasActiveFilters ? 'No deals found' : 'No deals yet'}
                    description={
                        hasActiveFilters
                            ? 'No deals match these filters. Adjust or clear them to see more.'
                            : 'Create a deal to start tracking an opportunity, or convert a qualified lead into one.'
                    }
                    action={
                        hasActiveFilters ? (
                            <button type="button" onClick={clearFilters} className="ent-button-secondary">
                                Clear filters
                            </button>
                        ) : onNewDeal ? (
                            <button
                                type="button"
                                onClick={onNewDeal}
                                className="ent-button-primary inline-flex items-center gap-1.5"
                            >
                                <Plus size={14} aria-hidden="true" />
                                New Deal
                            </button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    {/* Desktop dense table (≥ md) */}
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <caption className="sr-only">Deals</caption>
                            <thead>
                                <tr>
                                    <th scope="col" className="text-left">
                                        Deal
                                    </th>
                                    <th scope="col" className="text-left">
                                        Stage
                                    </th>
                                    {sortableHead('value', 'Value', 'right')}
                                    <th scope="col" className="text-right">
                                        Probability
                                    </th>
                                    {sortableHead('expectedCloseDate', 'Expected close')}
                                    <th scope="col" className="text-left">
                                        Owner
                                    </th>
                                    {sortableHead('updatedAt', 'Updated')}
                                    <th scope="col" className="text-right">
                                        <span className="sr-only">Actions</span>
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <TableRowSkeleton columns={8} rows={6} />
                                ) : (
                                    deals.map((deal) => (
                                        <tr key={deal.id}>
                                            <td>
                                                <Link
                                                    href={`/deals/${deal.id}`}
                                                    title={deal.name}
                                                    className="block max-w-[240px] truncate rounded text-[11px] font-bold text-slate-900 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                                >
                                                    {deal.name}
                                                </Link>
                                                <span className="block max-w-[240px] truncate text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                    {subtitleOf(deal)}
                                                </span>
                                            </td>
                                            <td>
                                                <StageBadge stage={deal.stage} />
                                            </td>
                                            <td className="text-right font-mono font-bold tabular-nums">
                                                {deal.value
                                                    ? formatCurrency(deal.value, deal.currency)
                                                    : '—'}
                                            </td>
                                            <td className="text-right tabular-nums">
                                                {deal.probability}%
                                            </td>
                                            <td className="whitespace-nowrap">
                                                {deal.expectedCloseDate
                                                    ? formatDate(deal.expectedCloseDate)
                                                    : '—'}
                                            </td>
                                            <td className="whitespace-nowrap">
                                                {ownerOf(deal)}
                                            </td>
                                            <td className="whitespace-nowrap">
                                                {formatDate(deal.updatedAt)}
                                            </td>
                                            <td>
                                                <div className="flex items-center justify-end gap-1.5">
                                                    {rowActions(deal)}
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile card list (< md): same data, same actions, same gates */}
                    {loading ? (
                        <MobileCardSkeleton label="Loading deals" rows={4} />
                    ) : (
                        <MobileCardList label="Deals">
                            {deals.map((deal) => (
                                <MobileCard key={deal.id}>
                                    <MobileCardHeader
                                        primary={
                                            <Link
                                                href={`/deals/${deal.id}`}
                                                className="rounded hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                            >
                                                {deal.name}
                                            </Link>
                                        }
                                        secondary={`${subtitleOf(deal)} · ${formatDate(deal.updatedAt)}`}
                                        right={<StageBadge stage={deal.stage} />}
                                    />
                                    <MobileCardFields>
                                        <MobileCardField
                                            label="Value"
                                            value={
                                                deal.value
                                                    ? formatCurrency(deal.value, deal.currency)
                                                    : '—'
                                            }
                                            mono
                                            align="right"
                                        />
                                        <MobileCardField
                                            label="Probability"
                                            value={`${deal.probability}%`}
                                            mono
                                            align="right"
                                        />
                                        <MobileCardField
                                            label="Expected close"
                                            value={
                                                deal.expectedCloseDate
                                                    ? formatDate(deal.expectedCloseDate)
                                                    : '—'
                                            }
                                        />
                                        <MobileCardField
                                            label="Owner"
                                            value={ownerOf(deal)}
                                        />
                                    </MobileCardFields>
                                    <MobileCardActions label={`Actions for ${deal.name}`}>
                                        {rowActions(deal)}
                                    </MobileCardActions>
                                </MobileCard>
                            ))}
                        </MobileCardList>
                    )}

                    {result && result.pagination.total > 0 && (
                        <Pagination
                            page={page}
                            pageSize={limit}
                            total={result.pagination.total}
                            onPageChange={setPage}
                            onPageSizeChange={(size) => {
                                setLimit(size);
                                setPage(1);
                            }}
                            pageSizeOptions={PAGE_SIZE_OPTIONS}
                            disabled={loading}
                        />
                    )}
                </div>
            )}

            <DealFormDialog
                isOpen={editOpen}
                onClose={() => {
                    setEditOpen(false);
                    setEditingDeal(null);
                }}
                deal={editingDeal}
                onSubmit={handleEditSubmit}
            />
        </div>
    );
}

export default DealListView;
