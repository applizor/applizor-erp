'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { DragDropContext, Droppable, Draggable, DropResult, DroppableProvided, DroppableStateSnapshot, DraggableProvided, DraggableStateSnapshot } from '@hello-pangea/dnd';
import { LayoutDashboard, Filter, Plus, Search, FileText, Users } from 'lucide-react';
import api from '@/lib/api';
import ScheduleInterviewModal from '@/components/recruitment/ScheduleInterviewModal';
import GenerateOfferModal from '@/components/recruitment/GenerateOfferModal';
import { KanbanMoveSelect } from '@/components/ui/KanbanMoveSelect';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { KanbanColumnSkeleton } from '@/components/skeletons/KanbanColumnSkeleton';

interface Candidate {
    id: string;
    firstName: string;
    lastName: string;
    jobOpeningId?: string;
    jobOpening?: {
        id?: string;
        title: string;
    };
    status: string;
    currentStage?: string;
}

interface KanbanData {
    [key: string]: Candidate[];
}

import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';

const STAGES = ['Applied', 'Screening', 'Interview', 'Offer', 'Hired', 'Rejected'];

const STAGE_BADGE_MAP: Record<string, string> = {
    Applied: 'ent-badge-neutral',
    Screening: 'ent-badge-info',
    Interview: 'ent-badge-warning',
    Offer: 'ent-badge-lavender',
    Hired: 'ent-badge-success',
    Rejected: 'ent-badge-danger',
};

// StrictMode Droppable Fix
const StrictModeDroppable = ({ children, ...props }: any) => {
    const [enabled, setEnabled] = useState(false);
    useEffect(() => {
        const animation = requestAnimationFrame(() => setEnabled(true));
        return () => {
            cancelAnimationFrame(animation);
            setEnabled(false);
        };
    }, []);
    if (!enabled) {
        return null;
    }
    return <Droppable {...props}>{children}</Droppable>;
};

export default function KanbanBoardPage() {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [columns, setColumns] = useState<KanbanData>({});
    const [loading, setLoading] = useState(true);
    const [jobFilter, setJobFilter] = useState('');
    const [searchQuery, setSearchQuery] = useState('');
    const [showSearch, setShowSearch] = useState(false);
    const { socket } = useSocket();

    useEffect(() => {
        loadBoard();
    }, []);

    useEffect(() => {
        if (!socket) return;

        const handleMove = (data: any) => {
            setColumns(prev => {
                const newCols = { ...prev };
                let movedCandidate: Candidate | undefined;

                Object.keys(newCols).forEach(stage => {
                    const idx = newCols[stage].findIndex(c => c.id === data.candidateId);
                    if (idx !== -1) {
                        movedCandidate = newCols[stage][idx];
                        if (data.candidate) {
                            movedCandidate = { ...movedCandidate, ...data.candidate };
                        }
                        newCols[stage] = newCols[stage].filter(c => c.id !== data.candidateId);
                    }
                });

                if (data.candidate || movedCandidate) {
                    const targetStage = data.stage;
                    const candidateToAdd = data.candidate || { ...movedCandidate, currentStage: targetStage, status: data.status };

                    if (!newCols[targetStage]) newCols[targetStage] = [];
                    if (!newCols[targetStage].find(c => c.id === data.candidateId)) {
                        newCols[targetStage] = [candidateToAdd as Candidate, ...newCols[targetStage]];
                    }
                }

                return newCols;
            });
        };

        socket.on('recruitment:candidate-moved', handleMove);

        return () => {
            socket.off('recruitment:candidate-moved', handleMove);
        };
    }, [socket]);

    const loadBoard = async () => {
        try {
            setLoading(true);
            const response = await api.get('/recruitment/kanban');
            setColumns(response.data);
        } catch (error) {
            console.error('Failed to load kanban:', error);
        } finally {
            setLoading(false);
        }
    };

    const jobOptions = useMemo(() => {
        const map = new Map<string, string>();
        Object.values(columns).flat().forEach((c) => {
            const id = c.jobOpeningId || c.jobOpening?.id || '';
            const title = c.jobOpening?.title || '';
            if (id && title) map.set(id, title);
            else if (title) map.set(title, title);
        });
        return Array.from(map.entries()).map(([value, label]) => ({ value, label }));
    }, [columns]);

    const filteredColumns = useMemo(() => {
        const q = searchQuery.trim().toLowerCase();
        const next: KanbanData = {};
        STAGES.forEach((stage) => {
            next[stage] = (columns[stage] || []).filter((c) => {
                if (jobFilter) {
                    const id = c.jobOpeningId || c.jobOpening?.id || '';
                    const title = c.jobOpening?.title || '';
                    if (id !== jobFilter && title !== jobFilter) return false;
                }
                if (q) {
                    const name = `${c.firstName || ''} ${c.lastName || ''}`.toLowerCase();
                    const job = (c.jobOpening?.title || '').toLowerCase();
                    if (!name.includes(q) && !job.includes(q)) return false;
                }
                return true;
            });
        });
        return next;
    }, [columns, jobFilter, searchQuery]);

    const stageOptions = STAGES.map((s) => ({ value: s, label: s }));

    const [showInterviewModal, setShowInterviewModal] = useState(false);
    const [showOfferModal, setShowOfferModal] = useState(false);
    const [activeCandidate, setActiveCandidate] = useState<Candidate | null>(null);
    const [dragResult, setDragResult] = useState<DropResult | null>(null);

    // Keyboard alternative to dragging: move a candidate to another stage via the
    // per-card select. Mirrors onDragEnd, including the Interview/Offer intercepts
    // so the keyboard path never skips the scheduling/offer modals.
    const handleMoveCandidate = async (candidateId: string, newStage: string) => {
        // Look up the candidate and its current stage the same way onDragEnd does.
        let currentStage: string | undefined;
        let candidate: Candidate | undefined;
        for (const stage of STAGES) {
            const found = (columns[stage] || []).find((c) => c.id === candidateId);
            if (found) {
                currentStage = stage;
                candidate = found;
                break;
            }
        }
        if (!candidate || currentStage === newStage) return;

        // INTERCEPT: Action stages open their modals instead of a direct stage PUT.
        if (newStage === 'Interview' && currentStage !== 'Interview') {
            setActiveCandidate(candidate);
            setShowInterviewModal(true);
            return;
        }
        if (newStage === 'Offer' && currentStage !== 'Offer') {
            setActiveCandidate(candidate);
            setShowOfferModal(true);
            return;
        }

        // DEFAULT: update stage for normal moves.
        try {
            await api.put(`/recruitment/candidates/${candidateId}/stage`, {
                stage: newStage,
                status: newStage === 'Hired' ? 'hired' :
                    newStage === 'Rejected' ? 'rejected' : 'active'
            });
            loadBoard();
        } catch (error) {
            console.error('Failed to update stage:', error);
            loadBoard();
        }
    };

    const onDragEnd = async (result: DropResult) => {
        const { source, destination, draggableId } = result;

        if (!destination) return;
        if (source.droppableId === destination.droppableId && source.index === destination.index) return;

        const sourceColumn = columns[source.droppableId] || [];
        const destColumn = columns[destination.droppableId] || [];
        const candidate =
            sourceColumn.find((c) => c.id === draggableId) ||
            sourceColumn[source.index];
        if (!candidate) return;

        // LOGIC: Save Drag Result and Candidate for later use (Revert/Commit)
        setDragResult(result);
        setActiveCandidate(candidate);

        // 1. Optimistic Update (Move UI Immediately)
        const newSource = sourceColumn.filter((c) => c.id !== candidate.id);
        const newDest = Array.from(destColumn.filter((c) => c.id !== candidate.id));
        const insertAt = Math.min(destination.index, newDest.length);
        newDest.splice(insertAt, 0, candidate);

        setColumns({
            ...columns,
            [source.droppableId]: newSource,
            [destination.droppableId]: newDest
        });

        // 2. INTERCEPT: Check for Action Stages
        if (destination.droppableId === 'Interview' && source.droppableId !== 'Interview') {
            setShowInterviewModal(true);
            return; // STOP! Don't call API yet.
        }

        if (destination.droppableId === 'Offer' && source.droppableId !== 'Offer') {
            setShowOfferModal(true);
            return; // STOP! Don't call API yet.
        }

        // 3. DEFAULT: Update Stage for normal moves
        try {
            await api.put(`/recruitment/candidates/${draggableId}/stage`, {
                stage: destination.droppableId,
                status: destination.droppableId === 'Hired' ? 'hired' :
                    destination.droppableId === 'Rejected' ? 'rejected' : 'active'
            });
        } catch (error) {
            console.error('Failed to update stage:', error);
            loadBoard(); // Revert on failure
        }
    };

    const handleModalClose = () => {
        // Revert Drag if modal is closed without success
        setShowInterviewModal(false);
        setShowOfferModal(false);
        setActiveCandidate(null);
        setDragResult(null);
        loadBoard(); // Simply reload to revert to server state
    };

    const handleModalSuccess = () => {
        // Success! The API was called by the Modal.
        // We just need to close modals and reload board to get clean state
        setShowInterviewModal(false);
        setShowOfferModal(false);
        setActiveCandidate(null);
        setDragResult(null);
        // Optional: Keep optimistic state if logic matches, but reloading is safer to sync IDs/Metadata
        loadBoard();
    };

    if (loading) return <KanbanColumnSkeleton />;

    return (
        <div className={`h-full flex flex-col space-y-5${isGlass ? ' recruitment-kanban' : ''}`}>
            <div className="ent-card p-4 flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <LayoutDashboard size={17} aria-hidden="true" />
                    </div>
                    <div>
                        <h2 className="text-[15px] font-semibold text-[#0f172a] leading-snug">Candidate pipeline</h2>
                        <p className="text-[12px] text-[#64748b] mt-0.5">Drag candidates across stages to schedule interviews or send offers</p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto justify-start lg:justify-end">
                    {showSearch && (
                        <div className="relative">
                            <Search size={13.5} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                            <input
                                type="text"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                placeholder="Search candidate..."
                                className="ent-input pl-9 py-1.5 h-9 w-48"
                            />
                        </div>
                    )}
                    <div className="w-48">
                        <CustomSelect
                            options={[
                                { label: 'All job openings', value: '' },
                                ...jobOptions
                            ]}
                            value={jobFilter}
                            onChange={setJobFilter}
                            placeholder="All job openings"
                            ariaLabel="Filter by job opening"
                        />
                    </div>
                    <button
                        type="button"
                        onClick={() => setShowSearch((v) => !v)}
                        className={`w-9 h-9 rounded-lg inline-flex items-center justify-center border transition-colors ${
                            showSearch || searchQuery
                                ? 'bg-[#111827] text-white border-[#111827]'
                                : 'bg-white/90 border-white shadow-[var(--shadow-pill)] text-[#475569] hover:text-[#0f172a] hover:bg-white'
                        }`}
                        title="Search candidates"
                        aria-label="Toggle candidate search"
                    >
                        <Filter size={14} aria-hidden="true" />
                    </button>
                    <Link href="/recruitment/candidates" className="btn-primary gap-1.5 whitespace-nowrap">
                        <Plus size={14} aria-hidden="true" /> Add candidate
                    </Link>
                </div>
            </div>

            <div className="flex-1 overflow-x-auto pb-8">
                <DragDropContext onDragEnd={onDragEnd}>
                    <div className="flex gap-4 min-w-max">
                        {STAGES.map((stage) => {
                            const stageCandidates = filteredColumns[stage] || [];
                            return (
                                <section key={stage} className="flex flex-col w-72 shrink-0">
                                    <div className="mb-3 px-1 flex items-center justify-between gap-2">
                                        <span className={`ent-badge ${STAGE_BADGE_MAP[stage] || 'ent-badge-neutral'}`}>
                                            {stage}
                                        </span>
                                        <span className="text-[11.5px] font-semibold tabular-nums text-[#64748b] bg-white/80 px-2 py-0.5 rounded-[6px] border border-slate-900/[0.06] shadow-sm">
                                            {stageCandidates.length}
                                        </span>
                                    </div>

                                    <StrictModeDroppable droppableId={stage}>
                                        {(provided: DroppableProvided, snapshot: DroppableStateSnapshot) => (
                                            <div
                                                ref={provided.innerRef}
                                                {...provided.droppableProps}
                                                className={`flex-1 rounded-xl p-2.5 min-h-[540px] transition-colors border border-dashed ${
                                                    snapshot.isDraggingOver
                                                        ? 'bg-white/80 border-slate-900/20'
                                                        : 'bg-white/40 border-transparent'
                                                }`}
                                            >
                                                {stageCandidates.map((candidate, index) => {
                                                    const initials = `${candidate.firstName?.[0] || ''}${candidate.lastName?.[0] || ''}`.toUpperCase() || '?';
                                                    return (
                                                        <Draggable
                                                            key={candidate.id}
                                                            draggableId={candidate.id}
                                                            index={index}
                                                        >
                                                            {(provided: DraggableProvided, snapshot: DraggableStateSnapshot) => (
                                                                <div
                                                                    ref={provided.innerRef}
                                                                    {...provided.draggableProps}
                                                                    {...provided.dragHandleProps}
                                                                    className={`ent-card p-3.5 mb-3 group relative overflow-hidden ${
                                                                        snapshot.isDragging
                                                                            ? 'shadow-2xl ring-2 ring-slate-900/15 scale-[1.02] z-50'
                                                                            : 'hover:shadow-md'
                                                                    }`}
                                                                    style={provided.draggableProps.style}
                                                                >
                                                                    <div className="flex items-start justify-between gap-2.5 mb-2.5">
                                                                        <div className="flex items-center gap-2.5 min-w-0">
                                                                            <div className="w-8 h-8 rounded-full bg-[#111827] text-white flex items-center justify-center text-[11px] font-medium shrink-0">
                                                                                {initials}
                                                                            </div>
                                                                            <div className="min-w-0">
                                                                                <Link
                                                                                    href={`/recruitment/candidates/${candidate.id}`}
                                                                                    onClick={(e) => e.stopPropagation()}
                                                                                    className="text-[13px] font-semibold text-[#0f172a] hover:text-[#334155] truncate block transition-colors"
                                                                                >
                                                                                    {candidate.firstName} {candidate.lastName}
                                                                                </Link>
                                                                                <p className="text-[11.5px] text-[#64748b] truncate">
                                                                                    {candidate.jobOpening?.title || 'General pool'}
                                                                                </p>
                                                                            </div>
                                                                        </div>
                                                                        {(candidate.status === 'offer' || candidate.status === 'hired' || candidate.status === 'accepted') && (
                                                                            <button
                                                                                type="button"
                                                                                onClick={async (e) => {
                                                                                    e.stopPropagation();
                                                                                    try {
                                                                                        const res = await api.get(`/recruitment/candidates/${candidate.id}/offer/download`, { responseType: 'blob' });
                                                                                        const url = window.URL.createObjectURL(new Blob([res.data]));
                                                                                        const link = document.createElement('a');
                                                                                        link.href = url;
                                                                                        link.setAttribute('download', `Offer_${candidate.firstName}.pdf`);
                                                                                        document.body.appendChild(link);
                                                                                        link.click();
                                                                                        link.remove();
                                                                                    } catch (err) {
                                                                                        console.error('Download failed', err);
                                                                                    }
                                                                                }}
                                                                                className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] hover:bg-[#dbeafe] flex items-center justify-center shrink-0 transition-colors"
                                                                                title="Download offer letter"
                                                                                aria-label="Download offer letter"
                                                                            >
                                                                                <FileText size={13} aria-hidden="true" />
                                                                            </button>
                                                                        )}
                                                                    </div>

                                                                    <div className="mb-2.5">
                                                                        <KanbanMoveSelect
                                                                            label={`Move ${candidate.firstName} ${candidate.lastName} to another stage`}
                                                                            value={stage}
                                                                            options={stageOptions}
                                                                            onChange={(nextStage) => handleMoveCandidate(candidate.id, nextStage)}
                                                                        />
                                                                    </div>

                                                                    <div className="flex items-center justify-between pt-2.5 border-t border-slate-900/[0.06]">
                                                                        <Link
                                                                            href={`/recruitment/candidates/${candidate.id}`}
                                                                            onClick={(e) => e.stopPropagation()}
                                                                            className="text-[11.5px] font-medium text-[#64748b] hover:text-[#0f172a] transition-colors"
                                                                        >
                                                                            View profile
                                                                        </Link>
                                                                        <span className={`ent-badge capitalize ${
                                                                            candidate.status === 'rejected'
                                                                                ? 'ent-badge-danger'
                                                                                : candidate.status === 'hired' || candidate.status === 'accepted'
                                                                                    ? 'ent-badge-success'
                                                                                    : candidate.status === 'offer'
                                                                                        ? 'ent-badge-lavender'
                                                                                        : 'ent-badge-info'
                                                                        }`}>
                                                                            {candidate.status}
                                                                        </span>
                                                                    </div>
                                                                </div>
                                                            )}
                                                        </Draggable>
                                                    );
                                                })}
                                                {provided.placeholder}

                                                {stageCandidates.length === 0 && !snapshot.isDraggingOver && (
                                                    <div className="h-32 flex flex-col items-center justify-center text-[#94a3b8] mt-6">
                                                        <Users size={22} className="mb-1.5 opacity-40" aria-hidden="true" />
                                                        <p className="text-[12px]">No candidates</p>
                                                    </div>
                                                )}
                                            </div>
                                        )}
                                    </StrictModeDroppable>
                                </section>
                            );
                        })}
                    </div>
                </DragDropContext>
            </div>

            {/* Modals */}
            {activeCandidate && (
                <>
                    <ScheduleInterviewModal
                        isOpen={showInterviewModal}
                        onClose={handleModalClose}
                        onSuccess={handleModalSuccess}
                        candidateId={activeCandidate.id}
                        candidateName={`${activeCandidate.firstName} ${activeCandidate.lastName}`}
                    />
                    <GenerateOfferModal
                        isOpen={showOfferModal}
                        onClose={handleModalClose}
                        onSuccess={handleModalSuccess}
                        candidateId={activeCandidate.id}
                        candidateName={`${activeCandidate.firstName} ${activeCandidate.lastName}`}
                        jobTitle={activeCandidate.jobOpening?.title}
                    />
                </>
            )}
        </div>
    );
}
