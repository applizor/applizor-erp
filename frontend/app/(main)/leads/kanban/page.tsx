'use client';

import { useState, useEffect } from 'react';
import { DragDropContext, Droppable, Draggable } from '@hello-pangea/dnd';
import { LayoutGrid, List as ListIcon, Plus, TrendingUp, BarChart3, Activity } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { PermissionGuard } from '@/components/PermissionGuard';
import Link from 'next/link';
import { useCurrency } from '@/context/CurrencyContext';
import { KanbanColumnSkeleton } from '@/components/skeletons/KanbanColumnSkeleton';
import { useTheme } from '@/context/ThemeContext';
import { KanbanMoveSelect } from '@/components/ui/KanbanMoveSelect';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { formatDate } from '@/lib/format';

const STAGES = [
    { id: 'lead', name: 'New', badgeClass: 'ent-badge-neutral' },
    { id: 'contacted', name: 'Contacted', badgeClass: 'ent-badge-info' },
    { id: 'qualified', name: 'Qualified', badgeClass: 'ent-badge-info' },
    { id: 'proposal', name: 'Proposal', badgeClass: 'ent-badge-warning' },
    { id: 'negotiation', name: 'Negotiation', badgeClass: 'ent-badge-lavender' },
    { id: 'won', name: 'Won', badgeClass: 'ent-badge-success' },
    { id: 'lost', name: 'Lost', badgeClass: 'ent-badge-danger' }
];

export default function LeadKanbanPage() {
    const toast = useToast();
    const { formatCurrency } = useCurrency();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [kanban, setKanban] = useState<any>({});
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        loadKanban();
    }, []);

    const loadKanban = async () => {
        try {
            setLoading(true);
            const response = await api.get('/leads/kanban/board');
            setKanban(response.data);
        } catch (error) {
            toast.error('Failed to load lead board');
        } finally {
            setLoading(false);
        }
    };

    const handleDragEnd = async (result: any) => {
        if (!result.destination) return;
        const { source, destination, draggableId } = result;
        if (source.droppableId === destination.droppableId) return;

        try {
            const newStage = destination.droppableId;
            const newStatus = newStage === 'won' ? 'won' : newStage === 'lost' ? 'lost' : undefined;

            await api.put(`/leads/${draggableId}/stage`, {
                stage: newStage,
                status: newStatus
            });

            toast.success('Stage updated');
            loadKanban();
        } catch (error) {
            toast.error('Failed to update stage');
        }
    };

    const handleMoveLead = async (leadId: string, newStage: string) => {
        const newStatus = newStage === 'won' ? 'won' : newStage === 'lost' ? 'lost' : undefined;
        try {
            await api.put(`/leads/${leadId}/stage`, { stage: newStage, status: newStatus });
            toast.success('Stage updated');
            loadKanban();
        } catch (error) {
            toast.error('Failed to update stage');
        }
    };

    const stageOptions = STAGES.map(stage => ({ value: stage.id, label: stage.name }));

    if (loading) return <KanbanColumnSkeleton />;

    return (
        <div className={`space-y-4${isGlass ? ' leads-kanban' : ''}`}>
            <PageHeader
                title="Leads"
                subtitle="Visual pipeline board and stage progression"
                icon={TrendingUp}
                actions={
                    <>
                        <div role="group" aria-label="Leads view" className="ent-seg-tabs">
                            <span
                                data-active="true"
                                className="ent-seg-tab inline-flex items-center gap-1.5 !bg-[#111827] !text-white shadow-[0_4px_10px_-3px_rgba(17,24,39,0.4)]"
                            >
                                <LayoutGrid size={12} aria-hidden="true" />
                                Board
                            </span>
                            <Link
                                href="/leads/list"
                                className="ent-seg-tab inline-flex items-center gap-1.5"
                            >
                                <ListIcon size={12} aria-hidden="true" />
                                List
                            </Link>
                        </div>
                        <PermissionGuard module="Lead" action="create">
                            <Link
                                href="/leads/create"
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={14} aria-hidden="true" />
                                Add lead
                            </Link>
                        </PermissionGuard>
                    </>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Active leads"
                    value={STAGES.reduce((acc, s) => acc + ((kanban[s.id] || []).length), 0)}
                    sublabel={`${STAGES.length} pipeline stages`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Pipeline value"
                    value={formatCurrency(
                        STAGES.reduce(
                            (acc, s) => acc + (kanban[s.id] || []).reduce((sum: number, l: any) => sum + (Number(l.value) || 0), 0),
                            0
                        )
                    )}
                    sublabel="Total estimated potential"
                    highlight
                />
                <MicroBentoCard
                    label="Proposal & negotiation"
                    value={(kanban.proposal?.length || 0) + (kanban.negotiation?.length || 0)}
                    sublabel="Closing stage opportunities"
                />
                <MicroBentoCard
                    label="Won deals"
                    value={kanban.won?.length || 0}
                    sublabel="Converted leads"
                    badge={kanban.won?.length ? 'Converted' : undefined}
                    badgeTone="success"
                />
            </div>

            {/* Board */}
            <DragDropContext onDragEnd={handleDragEnd}>
                <div className="flex gap-5 overflow-x-auto pb-12 px-1 snap-x hide-scrollbar">
                    {STAGES.map(stage => {
                        const leads = kanban[stage.id] || [];
                        const totalValue = leads.reduce((sum: number, l: any) => sum + (Number(l.value) || 0), 0);

                        return (
                            <section key={stage.id} className="flex flex-col min-w-[296px] max-w-[296px] snap-center">
                                <div className="mb-3 px-1 flex items-center justify-between gap-2">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span className={`ent-badge ${stage.badgeClass}`}>
                                            {stage.name}
                                        </span>
                                        <span className="text-[11.5px] font-semibold tabular-nums text-[#64748b]">
                                            {leads.length}
                                        </span>
                                    </div>
                                    <span className="shrink-0 font-mono text-[11.5px] font-semibold tabular-nums text-[#475569]">
                                        {formatCurrency(totalValue)}
                                    </span>
                                </div>

                                <Droppable droppableId={stage.id}>
                                    {(provided, snapshot) => (
                                        <div
                                            ref={provided.innerRef}
                                            {...provided.droppableProps}
                                            className={`flex-1 rounded-xl p-3 min-h-[600px] space-y-3 transition-colors duration-200 border border-dashed ${
                                                snapshot.isDraggingOver
                                                    ? 'bg-white/80 border-slate-900/20'
                                                    : 'bg-white/40 border-transparent'
                                            }`}
                                        >
                                            {leads.map((lead: any, index: number) => (
                                                <Draggable key={lead.id} draggableId={lead.id} index={index}>
                                                    {(provided, snapshot) => (
                                                        <div
                                                            ref={provided.innerRef}
                                                            {...provided.draggableProps}
                                                            {...provided.dragHandleProps}
                                                            className={`ent-card p-3.5 relative overflow-hidden transition-shadow duration-200 ${
                                                                snapshot.isDragging
                                                                    ? 'shadow-2xl ring-2 ring-slate-900/15 z-50'
                                                                    : 'hover:shadow-md'
                                                            }`}
                                                        >
                                                            <div className="space-y-2.5">
                                                                <Link href={`/leads/${lead.id}`} className="block group">
                                                                    <h4 className="font-semibold text-[#0f172a] leading-snug group-hover:text-[#334155] transition-colors text-[13px] truncate">
                                                                        {lead.name}
                                                                    </h4>
                                                                    <p className="text-[11.5px] text-[#64748b] mt-0.5 flex items-center gap-1.5 truncate">
                                                                        <Activity size={11} className="text-[#94a3b8] shrink-0" aria-hidden="true" />
                                                                        {lead.company || 'Individual'}
                                                                    </p>
                                                                </Link>

                                                                <KanbanMoveSelect
                                                                    label={`Move "${lead.name}" to another stage`}
                                                                    value={stage.id}
                                                                    options={stageOptions}
                                                                    onChange={(nextStage) => handleMoveLead(lead.id, nextStage)}
                                                                />

                                                                <div className="flex items-center justify-between pt-2 border-t border-slate-900/[0.06]">
                                                                    <div className="text-[13px] font-semibold font-mono tabular-nums text-[#0f172a]">
                                                                        {formatCurrency(lead.value || 0)}
                                                                    </div>
                                                                    <div className="flex items-center gap-1.5">
                                                                        {lead.temperature && (
                                                                            <span className={`ent-badge capitalize ${
                                                                                lead.temperature === 'hot'
                                                                                    ? 'ent-badge-danger'
                                                                                    : lead.temperature === 'warm'
                                                                                        ? 'ent-badge-warning'
                                                                                        : 'ent-badge-neutral'
                                                                            }`}>
                                                                                {lead.temperature}
                                                                            </span>
                                                                        )}
                                                                        {lead.priority && (
                                                                            <span className={`ent-badge capitalize ${
                                                                                lead.priority === 'high' || lead.priority === 'urgent'
                                                                                    ? 'ent-badge-danger'
                                                                                    : 'ent-badge-info'
                                                                            }`}>
                                                                                {lead.priority}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>

                                                                {lead.nextFollowUpAt && (
                                                                    <div className="ent-badge ent-badge-neutral gap-1.5 w-fit">
                                                                        <BarChart3 size={10} className="text-[#64748b] shrink-0" aria-hidden="true" />
                                                                        <span>Follow-up: {formatDate(lead.nextFollowUpAt)}</span>
                                                                    </div>
                                                                )}
                                                            </div>
                                                        </div>
                                                    )}
                                                </Draggable>
                                            ))}
                                            {provided.placeholder}

                                            {leads.length === 0 && !snapshot.isDraggingOver && (
                                                <div className="h-36 flex flex-col items-center justify-center text-[#94a3b8] mt-8">
                                                    <BarChart3 size={26} className="mb-1.5 opacity-40" aria-hidden="true" />
                                                    <p className="text-[12px]">No leads in this stage</p>
                                                </div>
                                            )}
                                        </div>
                                    )}
                                </Droppable>
                            </section>
                        );
                    })}
                </div>
            </DragDropContext>
        </div>
    );
}
