'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { DragDropContext, Draggable, Droppable } from '@hello-pangea/dnd';
import type { DropResult } from '@hello-pangea/dnd';
import axios from 'axios';
import { CalendarDays, Plus, Search, Tag, Target, User } from 'lucide-react';
import { Deal, DealKanbanResponse, dealsApi } from '@/lib/api/deals';
import { DEAL_STAGES, DealStage } from '@/lib/deal-stages';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { KanbanColumnSkeleton } from '@/components/skeletons/KanbanColumnSkeleton';
import { KanbanMoveSelect } from '@/components/ui/KanbanMoveSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { formatCurrency, formatDate } from '@/lib/format';
import { DealLostReasonDialog } from './DealLostReasonDialog';

/**
 * D8-F3: kanban board for the deals pipeline (spec §5.2).
 *
 * Five fixed columns (§2.2 order) fed by `GET /deals/kanban`; each column has
 * its own count/value totals and is capped at 200 cards server-side. Moves go
 * through `PUT /deals/:id/stage`:
 * - drag/drop via @hello-pangea/dnd (same dependency as the leads board),
 * - keyboard via the shared `KanbanMoveSelect` on every card,
 * - a move to `lost` first asks for an optional reason (`DealLostReasonDialog`).
 * The board never keeps optimistic state: it reloads after every attempt, and
 * failures toast the server message.
 *
 * C5 states: loading = `KanbanColumnSkeleton`, empty = `EmptyState`,
 * error = `ErrorState` with retry. Drag/drop and the move select are disabled
 * without `Deal.update`; page-level denial is the page's `AccessDenied`.
 */

interface DealBoardProps {
    /** Opens the page-owned New Deal dialog; omitted when the user cannot create. */
    onNewDeal?: () => void;
    /** Bump to reload the board (e.g. after a deal is created). */
    refreshKey?: number;
    /** Debounced search filter shared with the list view (§3.5 query). */
    search?: string;
    /** Owner filter shared with the list view (§3.5 query). */
    ownerId?: string;
    /** Clears the shared filters (shown when a filtered board is empty). */
    onClearFilters?: () => void;
    /** Jump to the list view filtered by a truncated column's stage (§4.8). */
    onOpenStageList?: (stage: DealStage) => void;
    /** Called after a successful stage move so the page can refresh metrics. */
    onChanged?: () => void;
}

const STAGE_OPTIONS = DEAL_STAGES.map((stage) => ({ value: stage.key, label: stage.label }));

const STAGE_LABEL: Record<string, string> = DEAL_STAGES.reduce<Record<string, string>>(
    (acc, stage) => {
        acc[stage.key] = stage.label;
        return acc;
    },
    {}
);

/** Priority dot colors; the label is always exposed via sr-only text/title. */
const PRIORITY_DOT: Record<string, string> = {
    low: 'bg-slate-400',
    medium: 'bg-amber-500',
    high: 'bg-rose-500',
};

const initialsOf = (name?: string | null): string => {
    if (!name) return '';
    return name
        .trim()
        .split(/\s+/)
        .slice(0, 2)
        .map((part) => part.charAt(0).toUpperCase())
        .join('');
};

/** Server `{ error }` message when present, else a fallback (spec §3.9). */
const serverErrorMessage = (err: unknown, fallback: string): string => {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        if (data?.error) return data.error;
    }
    return fallback;
};

export function DealBoard({
    onNewDeal,
    refreshKey = 0,
    search,
    ownerId,
    onClearFilters,
    onOpenStageList,
    onChanged,
}: DealBoardProps) {
    const toast = useToast();
    const { can } = usePermission();
    const { formatCurrency: formatCompanyCurrency } = useCurrency();
    const canUpdate = can('Deal', 'update');

    const [board, setBoard] = useState<DealKanbanResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [pendingLost, setPendingLost] = useState<Deal | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const trimmedSearch = search?.trim();
            setBoard(
                await dealsApi.kanban({
                    ...(ownerId ? { ownerId } : {}),
                    ...(trimmedSearch ? { search: trimmedSearch } : {}),
                })
            );
        } catch (err: unknown) {
            setError(serverErrorMessage(err, 'Failed to load deals'));
        } finally {
            setLoading(false);
        }
    }, [ownerId, search]);

    useEffect(() => {
        void load();
    }, [load, refreshKey]);

    const findDeal = (id: string): Deal | undefined => {
        if (!board) return undefined;
        for (const stage of DEAL_STAGES) {
            const found = board.columns[stage.key]?.deals.find((deal) => deal.id === id);
            if (found) return found;
        }
        return undefined;
    };

    const commitMove = async (deal: Deal, stage: DealStage) => {
        try {
            await dealsApi.moveStage(deal.id, { stage });
            toast.success(`"${deal.name}" moved to ${STAGE_LABEL[stage]}`);
            onChanged?.();
        } catch (err: unknown) {
            toast.error(serverErrorMessage(err, 'Failed to update deal stage'));
        } finally {
            // Resync on success and failure: the board keeps no optimistic state.
            await load();
        }
    };

    const requestMove = (deal: Deal, stage: string) => {
        const target = stage as DealStage;
        if (!canUpdate || deal.stage === target) return;
        if (target === 'lost') {
            setPendingLost(deal);
            return;
        }
        void commitMove(deal, target);
    };

    const handleDragEnd = (result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination || !canUpdate) return;
        if (source.droppableId === destination.droppableId) return;
        const deal = findDeal(draggableId);
        if (deal) requestMove(deal, destination.droppableId);
    };

    const confirmLost = async (lostReason: string | null) => {
        if (!pendingLost) return;
        const deal = pendingLost;
        try {
            await dealsApi.moveStage(deal.id, {
                stage: 'lost',
                ...(lostReason ? { lostReason } : {}),
            });
            toast.success(`"${deal.name}" moved to Lost`);
            setPendingLost(null);
            onChanged?.();
            await load();
        } catch (err: unknown) {
            // Keep the dialog open so it can show the server message inline.
            await load();
            throw err;
        }
    };

    if (loading && !board) return <KanbanColumnSkeleton />;

    if (error) {
        return <ErrorState title="Couldn't load deals" message={error} onRetry={load} />;
    }

    if (!board) {
        return <ErrorState title="Couldn't load deals" onRetry={load} />;
    }

    const totalDeals = DEAL_STAGES.reduce(
        (sum, stage) => sum + (board.columns[stage.key]?.count ?? 0),
        0
    );

    const hasActiveFilters = Boolean(search?.trim() || ownerId);

    if (totalDeals === 0) {
        return (
            <EmptyState
                icon={hasActiveFilters ? Search : Target}
                title={hasActiveFilters ? 'No deals match these filters' : 'No deals yet'}
                description={
                    hasActiveFilters
                        ? 'Adjust or clear the filters to see more deals.'
                        : 'Create a deal to start tracking an opportunity, or convert a qualified lead into one.'
                }
                action={
                    hasActiveFilters ? (
                        onClearFilters ? (
                            <button
                                type="button"
                                onClick={onClearFilters}
                                className="ent-button-secondary"
                            >
                                Clear filters
                            </button>
                        ) : undefined
                    ) : (
                        <>
                            {onNewDeal && (
                                <button
                                    type="button"
                                    onClick={onNewDeal}
                                    className="ent-button-primary inline-flex items-center gap-1.5"
                                >
                                    <Plus size={14} aria-hidden="true" />
                                    New Deal
                                </button>
                            )}
                            <Link
                                href="/leads"
                                className="rounded text-[10px] font-black uppercase tracking-widest text-primary-600 transition-colors hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                            >
                                Convert a lead
                            </Link>
                        </>
                    )
                }
            />
        );
    }

    return (
        <>
            <DragDropContext onDragEnd={handleDragEnd}>
                <div className="flex gap-6 overflow-x-auto pb-12 px-2 snap-x hide-scrollbar">
                    {DEAL_STAGES.map((stage) => {
                        const column = board.columns[stage.key];
                        const deals = column?.deals ?? [];

                        return (
                            <section
                                key={stage.key}
                                aria-labelledby={`deal-column-${stage.key}`}
                                className="flex min-w-[300px] max-w-[300px] snap-center flex-col"
                            >
                                <div className="mb-3 flex items-center justify-between gap-2 px-1">
                                    <h2
                                        id={`deal-column-${stage.key}`}
                                        className="flex min-w-0 items-center gap-2"
                                    >
                                        <span
                                            className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${stage.chipClass}`}
                                        >
                                            {stage.label}
                                        </span>
                                        <span className="text-[10px] font-black tabular-nums text-slate-400">
                                            {column?.count ?? 0}
                                        </span>
                                    </h2>
                                    <span
                                        className="shrink-0 font-mono text-[10px] font-black tabular-nums text-slate-500"
                                        title={`Total pipeline value in ${stage.label}`}
                                    >
                                        {formatCompanyCurrency(column?.totalValue ?? '0')}
                                    </span>
                                </div>

                                {column?.truncated && (
                                    <p className="mb-2 px-1 text-[9px] font-bold uppercase tracking-widest text-amber-600">
                                        Showing first 200
                                        {onOpenStageList && (
                                            <>
                                                {' · '}
                                                <button
                                                    type="button"
                                                    onClick={() => onOpenStageList(stage.key)}
                                                    className="rounded underline underline-offset-2 transition-colors hover:text-amber-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                                >
                                                    View all in list
                                                </button>
                                            </>
                                        )}
                                    </p>
                                )}

                                <Droppable droppableId={stage.key} isDropDisabled={!canUpdate}>
                                    {(provided, snapshot) => (
                                        <div
                                            ref={provided.innerRef}
                                            {...provided.droppableProps}
                                            className={`flex-1 space-y-3 rounded-md border-2 border-dashed p-3 transition-colors duration-200 ${
                                                snapshot.isDraggingOver
                                                    ? 'border-primary-200 bg-primary-50/50'
                                                    : 'border-transparent bg-slate-50/30'
                                            }`}
                                        >
                                            {deals.map((deal, index) => (
                                                <Draggable
                                                    key={deal.id}
                                                    draggableId={deal.id}
                                                    index={index}
                                                    isDragDisabled={!canUpdate}
                                                >
                                                    {(provided, snapshot) => (
                                                        <div
                                                            ref={provided.innerRef}
                                                            {...provided.draggableProps}
                                                            {...provided.dragHandleProps}
                                                            className={`ent-card relative overflow-hidden p-3 transition-shadow duration-200 ${
                                                                snapshot.isDragging
                                                                    ? 'z-50 shadow-2xl ring-2 ring-primary-500/20'
                                                                    : 'hover:shadow-md'
                                                            }`}
                                                        >
                                                            <div className="space-y-2.5">
                                                                <div className="flex items-start justify-between gap-2">
                                                                    <Link
                                                                        href={`/deals/${deal.id}`}
                                                                        title={deal.name}
                                                                        className="min-w-0 truncate rounded text-[12px] font-black uppercase leading-tight tracking-tight text-slate-900 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                                                    >
                                                                        {deal.name}
                                                                    </Link>
                                                                    <span
                                                                        className="mt-0.5 inline-flex shrink-0 items-center"
                                                                        title={`Priority: ${deal.priority}`}
                                                                    >
                                                                        <span
                                                                            className={`h-2 w-2 rounded-full ${PRIORITY_DOT[deal.priority] ?? PRIORITY_DOT.medium}`}
                                                                            aria-hidden="true"
                                                                        />
                                                                        <span className="sr-only">
                                                                            Priority: {deal.priority}
                                                                        </span>
                                                                    </span>
                                                                </div>

                                                                <p className="truncate text-[9px] font-black uppercase tracking-widest text-slate-400">
                                                                    {deal.client?.name ??
                                                                        deal.lead?.name ??
                                                                        'Standalone deal'}
                                                                </p>

                                                                {/* Keyboard alternative to dragging */}
                                                                <KanbanMoveSelect
                                                                    label={`Move "${deal.name}" to stage`}
                                                                    value={deal.stage}
                                                                    options={STAGE_OPTIONS}
                                                                    onChange={(next) =>
                                                                        requestMove(deal, next)
                                                                    }
                                                                    disabled={!canUpdate}
                                                                />

                                                                <div className="flex items-center justify-between gap-2 border-t border-slate-100 pt-2">
                                                                    <span className="font-mono text-[12px] font-black tabular-nums text-slate-900">
                                                                        {deal.value
                                                                            ? formatCurrency(
                                                                                  deal.value,
                                                                                  deal.currency
                                                                              )
                                                                            : '—'}
                                                                    </span>
                                                                    <span className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                                                                        {deal.probability}%
                                                                    </span>
                                                                </div>

                                                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] font-bold text-slate-400">
                                                                    <span className="inline-flex items-center gap-1">
                                                                        <CalendarDays
                                                                            size={10}
                                                                            aria-hidden="true"
                                                                        />
                                                                        {deal.expectedCloseDate
                                                                            ? formatDate(
                                                                                  deal.expectedCloseDate
                                                                              )
                                                                            : 'No close date'}
                                                                    </span>
                                                                    {deal.owner?.name && (
                                                                        <span
                                                                            className="inline-flex items-center gap-1"
                                                                            title={deal.owner.name}
                                                                        >
                                                                            <User
                                                                                size={10}
                                                                                aria-hidden="true"
                                                                            />
                                                                            {initialsOf(
                                                                                deal.owner.name
                                                                            )}
                                                                        </span>
                                                                    )}
                                                                </div>

                                                                {deal.tags.length > 0 && (
                                                                    <div className="flex flex-wrap items-center gap-1">
                                                                        {deal.tags
                                                                            .slice(0, 3)
                                                                            .map((tag) => (
                                                                                <span
                                                                                    key={tag}
                                                                                    className="inline-flex max-w-full min-w-0 items-center gap-1 rounded border border-slate-200 bg-slate-50 px-1.5 py-0.5 text-[8px] font-black uppercase tracking-widest text-slate-500"
                                                                                >
                                                                                    <Tag
                                                                                        size={8}
                                                                                        aria-hidden="true"
                                                                                        className="shrink-0"
                                                                                    />
                                                                                    <span className="truncate">
                                                                                        {tag}
                                                                                    </span>
                                                                                </span>
                                                                            ))}
                                                                        {deal.tags.length > 3 && (
                                                                            <span
                                                                                className="rounded border border-slate-200 bg-white px-1.5 py-0.5 text-[8px] font-black uppercase tracking-widest text-slate-400"
                                                                                title={deal.tags
                                                                                    .slice(3)
                                                                                    .join(', ')}
                                                                            >
                                                                                +
                                                                                {deal.tags.length -
                                                                                    3}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                </Draggable>
                                            ))}
                                            {provided.placeholder}

                                            {deals.length === 0 && !snapshot.isDraggingOver && (
                                                <p className="py-10 text-center text-[9px] font-black uppercase tracking-widest text-slate-400">
                                                    No deals
                                                </p>
                                            )}
                                        </div>
                                    )}
                                </Droppable>
                            </section>
                        );
                    })}
                </div>
            </DragDropContext>

            <DealLostReasonDialog
                isOpen={pendingLost !== null}
                onClose={() => setPendingLost(null)}
                dealName={pendingLost?.name ?? ''}
                onConfirm={confirmLost}
            />
        </>
    );
}

export default DealBoard;
