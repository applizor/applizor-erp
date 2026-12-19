'use client';

import { useState } from 'react';
import { LayoutGrid, List as ListIcon, Plus, Target } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Button } from '@/components/ui/Button';
import { DealBoard } from '@/components/deals/DealBoard';
import { DealListView, DEFAULT_DEAL_FILTERS } from '@/components/deals/DealListView';
import type { DealFilters } from '@/components/deals/DealListView';
import { DealMetricsStrip } from '@/components/deals/DealMetricsStrip';
import { DealFormDialog } from '@/components/deals/DealFormDialog';
import type { DealFormSubmitPayload } from '@/components/deals/DealFormDialog';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { dealsApi } from '@/lib/api/deals';
import type { DealStage } from '@/lib/deal-stages';

/**
 * D8-F4: deals pipeline page (spec §5.1/§5.3) - board/list toggle, filter
 * state shared by both views (so toggling never loses filters), the metrics
 * strip and the New Deal dialog. Filters are owned here; the board consumes
 * the subset its endpoint supports (`search`, `ownerId`) and the list consumes
 * all four. Read access is gated before any data renders.
 */

type DealsView = 'board' | 'list';

export default function DealsPage() {
    const { can } = usePermission();
    const toast = useToast();
    const [view, setView] = useState<DealsView>('board');
    const [filters, setFilters] = useState<DealFilters>({ ...DEFAULT_DEAL_FILTERS });
    const [formOpen, setFormOpen] = useState(false);
    // Bumped after mutations so the mounted view reloads.
    const [dataVersion, setDataVersion] = useState(0);
    const [metricsVersion, setMetricsVersion] = useState(0);

    const canRead = can('Deal', 'read');
    const canCreate = can('Deal', 'create');

    if (!canRead) return <AccessDenied />;

    const openCreate = () => setFormOpen(true);

    const handleCreateDeal = async (payload: DealFormSubmitPayload) => {
        if (payload.mode !== 'create') return;
        const result = await dealsApi.create(payload.values);
        toast.success(result.message);
        setFormOpen(false);
        setDataVersion((version) => version + 1);
        setMetricsVersion((version) => version + 1);
    };

    // Truncated board column → list view filtered by that stage (§4.8).
    const openStageInList = (stage: DealStage) => {
        setFilters((prev) => ({ ...prev, stage }));
        setView('list');
    };

    const toggleClass = (active: boolean) =>
        `inline-flex items-center gap-1.5 rounded-md px-3 py-2 text-[10px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 ${
            active
                ? 'bg-primary-600 text-white shadow-sm'
                : 'text-slate-500 hover:bg-slate-100 hover:text-slate-900'
        }`;

    return (
        <div className="space-y-4">
            <PageHeader
                title="Deals"
                subtitle="Sales pipeline · board and list"
                icon={Target}
                actions={
                    <>
                        <div
                            role="group"
                            aria-label="Deals view"
                            className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-0.5"
                        >
                            <button
                                type="button"
                                aria-pressed={view === 'board'}
                                onClick={() => setView('board')}
                                className={toggleClass(view === 'board')}
                            >
                                <LayoutGrid size={12} aria-hidden="true" />
                                Board
                            </button>
                            <button
                                type="button"
                                aria-pressed={view === 'list'}
                                onClick={() => setView('list')}
                                className={toggleClass(view === 'list')}
                            >
                                <ListIcon size={12} aria-hidden="true" />
                                List
                            </button>
                        </div>
                        {canCreate && (
                            <Button type="button" onClick={openCreate} icon={Plus}>
                                New Deal
                            </Button>
                        )}
                    </>
                }
            />

            <DealMetricsStrip
                ownerId={filters.ownerId || undefined}
                refreshKey={metricsVersion}
            />

            {view === 'board' ? (
                <DealBoard
                    refreshKey={dataVersion}
                    onNewDeal={canCreate ? openCreate : undefined}
                    search={filters.search}
                    ownerId={filters.ownerId}
                    onClearFilters={() => setFilters({ ...DEFAULT_DEAL_FILTERS })}
                    onOpenStageList={openStageInList}
                    onChanged={() => setMetricsVersion((version) => version + 1)}
                />
            ) : (
                <DealListView
                    filters={filters}
                    onFiltersChange={setFilters}
                    refreshKey={dataVersion}
                    onNewDeal={canCreate ? openCreate : undefined}
                    onDataChanged={() => setMetricsVersion((version) => version + 1)}
                />
            )}

            <DealFormDialog
                isOpen={formOpen}
                onClose={() => setFormOpen(false)}
                onSubmit={handleCreateDeal}
            />
        </div>
    );
}
