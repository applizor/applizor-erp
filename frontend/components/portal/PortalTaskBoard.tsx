'use client';

import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
    DragDropContext,
    Draggable,
    DraggableProvided,
    DraggableRubric,
    DraggableStateSnapshot,
    DropResult,
} from '@hello-pangea/dnd';
import {
    CheckCircle2,
    Clock,
    Eye,
    FileText,
    GripVertical,
    MessageSquare,
    Paperclip,
    RotateCcw,
    Users,
    XCircle,
} from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { getPortalActor } from '@/lib/portal-access';
import { useUserTaskOrder } from '@/hooks/useUserTaskOrder';
import {
    applyUserTaskOrder,
    computeReorderedTaskRanks,
    computeTopColumnRank,
    normalizeOrderScopeKey,
    type TaskOrderViewMode,
    type UserTaskOrderState,
} from '@/lib/task-user-order';
import { StrictModeDroppable } from '@/components/ui/StrictModeDroppable';
import { KanbanMoveSelect } from '@/components/ui/KanbanMoveSelect';
import { KanbanBoardScroller } from '@/components/tasks/KanbanBoardScroller';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { EmptyState } from '@/components/ui/EmptyState';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import {
    priorityBadgeClass,
    columnDroppableClass,
    formatTaskDateTime,
    formatTaskDateFull,
    KanbanCountBadge,
} from '@/components/tasks/KanbanTaskCard';
import { PortalBoardCommentsDialog } from '@/components/portal/PortalBoardCommentsDialog';

export interface PortalProjectStatus {
    id: string;
    key: string;
    label: string;
    name?: string;
    color?: string;
    category: string;
    order?: number;
    portalVisible?: boolean;
}

interface PortalTaskBoardProps {
    projectId?: string;
    tasks: any[];
    statuses?: PortalProjectStatus[];
    projectMembers?: any[];
    projectClientMembers?: any[];
    onTaskClick: (task: any) => void;
    canManage?: boolean;
    allowUserReorder?: boolean;
    viewMode?: 'board' | 'table';
    isReviewQueue?: boolean;
    onTaskUpdated?: () => void;
    emptyTitle?: string;
    emptyDescription?: string;
}

const DEFAULT_COLUMNS: PortalProjectStatus[] = [
    { id: 'default-todo', key: 'todo', label: 'To Do', color: '#64748b', category: 'todo', order: 0, portalVisible: true },
    { id: 'default-in-progress', key: 'in-progress', label: 'In Progress', color: '#2563eb', category: 'in_progress', order: 1, portalVisible: true },
    { id: 'default-review', key: 'review', label: 'Ready for Review', color: '#7c3aed', category: 'review', order: 2, portalVisible: true },
    { id: 'default-done', key: 'done', label: 'Completed', color: '#059669', category: 'done', order: 3, portalVisible: true },
];

const getInitials = (name?: string | null): string => {
    if (!name) return '?';
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    return parts.slice(0, 2).map((p) => p[0]).join('').toUpperCase();
};

const humanizeStatusKey = (key?: string): string =>
    (key || 'unknown')
        .replace(/[_-]+/g, ' ')
        .trim()
        .replace(/\b\w/g, (c) => c.toUpperCase());

const resolveTaskColumnKey = (taskStatus: string, columns: PortalProjectStatus[]): string => {
    const exact = columns.find((col) => col.key === taskStatus);
    if (exact) return exact.key;

    const normalized = (taskStatus || '').toLowerCase();
    if (['backlog', 'icebox'].includes(normalized)) {
        return (
            columns.find((c) => c.category === 'backlog')?.key ||
            columns.find((c) => c.category === 'todo')?.key ||
            columns[0]?.key ||
            'todo'
        );
    }
    if (['todo', 'open', 'new'].includes(normalized)) {
        return (
            columns.find((c) => c.category === 'todo')?.key ||
            columns.find((c) => c.category === 'backlog')?.key ||
            columns[0]?.key ||
            'todo'
        );
    }
    if (['blocked', 'on-hold', 'on_hold', 'hold'].includes(normalized)) {
        return (
            columns.find((c) => c.category === 'blocked')?.key ||
            columns.find((c) => c.category === 'in_progress')?.key ||
            columns[0]?.key ||
            'in-progress'
        );
    }
    if (['in-progress', 'in_progress', 'doing', 'active'].includes(normalized)) {
        return columns.find((c) => c.category === 'in_progress')?.key || columns[0]?.key || 'in-progress';
    }
    if (['review', 'in-review', 'qa', 'testing', 'uat'].includes(normalized)) {
        return columns.find((c) => c.category === 'review')?.key || columns[0]?.key || 'review';
    }
    if (['cancelled', 'canceled'].includes(normalized)) {
        return (
            columns.find((c) => c.category === 'cancelled')?.key ||
            columns.find((c) => c.category === 'done')?.key ||
            columns[columns.length - 1]?.key ||
            'done'
        );
    }
    if (['done', 'completed', 'closed', 'resolved'].includes(normalized)) {
        return columns.find((c) => c.category === 'done')?.key || columns[columns.length - 1]?.key || 'done';
    }
    return columns[0]?.key || taskStatus || 'todo';
};

export default function PortalTaskBoard({
    projectId,
    tasks,
    statuses,
    projectMembers = [],
    projectClientMembers = [],
    onTaskClick,
    canManage = true,
    allowUserReorder = true,
    viewMode = 'board',
    isReviewQueue = false,
    onTaskUpdated,
    emptyTitle = 'No tasks match your filters',
    emptyDescription = 'Try clearing your search or status filter, or create a new request.',
}: PortalTaskBoardProps) {
    const toast = useToast();
    const [boardTasks, setBoardTasks] = useState<any[]>(tasks || []);
    const [updatingTaskId, setUpdatingTaskId] = useState<string | null>(null);
    const [rejectModalTask, setRejectModalTask] = useState<any | null>(null);
    const [rejectionReason, setRejectionReason] = useState('');
    const [submittingReview, setSubmittingReview] = useState(false);
    const [commentsTask, setCommentsTask] = useState<any | null>(null);

    useEffect(() => {
        setBoardTasks(tasks || []);
    }, [tasks]);

    const portalActorKey = useMemo(() => {
        const actor = getPortalActor();
        if (!actor) return 'anon';
        if (actor.actorType === 'client_member' && actor.memberId) return `client_member:${actor.memberId}`;
        if (actor.clientId) return `client:${actor.clientId}`;
        return 'anon';
    }, []);

    const effectiveProjectId = projectId || boardTasks[0]?.projectId || boardTasks[0]?.project?.id || '';
    const orderScopeKey = normalizeOrderScopeKey(effectiveProjectId || null);
    const orderSyncEnabled = allowUserReorder && portalActorKey !== 'anon' && orderScopeKey.startsWith('project:');

    const loadPortalOrder = useCallback(
        (scope: string, mode: TaskOrderViewMode) =>
            api.get('/portal/tasks/user-order', { params: { scopeKey: scope, viewMode: mode } }).then((res) => res.data),
        [],
    );
    const savePortalOrder = useCallback(
        (scope: string, mode: TaskOrderViewMode, state: UserTaskOrderState) =>
            api.put('/portal/tasks/user-order', { scopeKey: scope, viewMode: mode, state }).then((res) => res.data),
        [],
    );

    const {
        orderState: boardOrder,
        hasCustomOrder: hasBoardCustomOrder,
        commitOrder: commitBoardOrder,
        resetOrder: resetBoardOrder,
    } = useUserTaskOrder({
        actorKey: portalActorKey,
        scopeKey: orderScopeKey,
        viewMode: 'portal-board',
        enabled: orderSyncEnabled,
        loadRemote: loadPortalOrder,
        saveRemote: savePortalOrder,
    });

    const {
        orderState: tableOrder,
        hasCustomOrder: hasTableCustomOrder,
        commitOrder: commitTableOrder,
        resetOrder: resetTableOrder,
    } = useUserTaskOrder({
        actorKey: portalActorKey,
        scopeKey: orderScopeKey,
        viewMode: 'portal-table',
        enabled: orderSyncEnabled,
        loadRemote: loadPortalOrder,
        saveRemote: savePortalOrder,
    });

    const columns = useMemo<PortalProjectStatus[]>(() => {
        const source = statuses && statuses.length > 0 ? statuses : DEFAULT_COLUMNS;
        return source
            .filter((s) => s.portalVisible !== false)
            .map((s) => ({
                ...s,
                label: s.label || s.name || humanizeStatusKey(s.key),
                color: s.color || '#64748b',
            }))
            .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    }, [statuses]);

    const statusByKey = useMemo(() => {
        const map = new Map<string, PortalProjectStatus>();
        for (const col of columns) {
            map.set(col.key, col);
        }
        return map;
    }, [columns]);

    const moveOptions = useMemo(
        () => columns.map((col) => ({ value: col.key, label: col.label })),
        [columns]
    );

    const groupedByColumn = useMemo(() => {
        const map: Record<string, any[]> = {};
        for (const col of columns) {
            map[col.key] = [];
        }
        for (const task of boardTasks) {
            const targetKey = resolveTaskColumnKey(task.status, columns);
            if (!map[targetKey]) map[targetKey] = [];
            map[targetKey].push(task);
        }
        if (allowUserReorder) {
            for (const key of Object.keys(map)) {
                map[key] = applyUserTaskOrder(map[key], boardOrder, (t) => `${key}:${t.id}`);
            }
        }
        return map;
    }, [boardTasks, columns, allowUserReorder, boardOrder]);

    const orderedTableTasks = useMemo(
        () => (allowUserReorder ? applyUserTaskOrder(boardTasks, tableOrder, (t) => t.id) : boardTasks),
        [boardTasks, allowUserReorder, tableOrder],
    );

    const getTaskStatusMeta = (task: any): PortalProjectStatus => {
        const direct = statusByKey.get(task.status);
        if (direct) return direct;
        const resolvedKey = resolveTaskColumnKey(task.status, columns);
        return (
            statusByKey.get(resolvedKey) || {
                id: task.status || 'unknown',
                key: task.status || 'unknown',
                label: humanizeStatusKey(task.status),
                color: '#64748b',
                category: 'todo',
            }
        );
    };

    const renderAssignees = useCallback((task: any) => {
        const clientList: Array<{ id: string; name: string }> = (task.clientAssignees || [])
            .map((ca: any) => ca.clientTeamMember)
            .filter(Boolean);
        const staffList: Array<{ id: string; firstName: string; lastName?: string }> = (
            task.assignees || []
        )
            .map((a: any) => a.user)
            .filter(Boolean);
        if (staffList.length === 0 && task.assignee) {
            staffList.push(task.assignee);
        }

        if (clientList.length === 0 && staffList.length === 0) {
            return (
                <span
                    title="Unassigned"
                    className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#f2f4f7] text-[#98a2b3] border-2 border-white"
                >
                    <Users size={12} aria-hidden="true" />
                </span>
            );
        }

        return (
            <div className="flex items-center -space-x-1.5 overflow-hidden">
                {clientList.slice(0, 2).map((cm) => (
                    <span
                        key={`c-${cm.id}`}
                        className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-indigo-600 border-2 border-white text-[10px] font-medium text-white uppercase"
                        title={`${cm.name} (Team)`}
                    >
                        {getInitials(cm.name)}
                    </span>
                ))}
                {staffList.slice(0, 2).map((emp) => {
                    const fullName = `${emp.firstName || ''} ${emp.lastName || ''}`.trim();
                    return (
                        <span
                            key={`s-${emp.id}`}
                            className="inline-flex h-6 w-6 items-center justify-center rounded-full bg-[#111827] border-2 border-white text-[10px] font-medium text-white uppercase"
                            title={fullName}
                        >
                            {getInitials(fullName)}
                        </span>
                    );
                })}
                {clientList.length + staffList.length > 4 && (
                    <span className="inline-flex h-6 px-1.5 items-center justify-center rounded-full bg-slate-100 border border-white text-[10px] font-medium text-slate-600">
                        +{clientList.length + staffList.length - 4}
                    </span>
                )}
            </div>
        );
    }, []);

    const moveTaskToStatus = async (taskId: string, nextStatusKey: string) => {
        if (!canManage) {
            toast.info('You have read-only task access on this project.');
            return;
        }

        const existingTask = boardTasks.find((t) => t.id === taskId);
        if (!existingTask) return;
        const previousTasks = boardTasks;
        const sourceColKey = resolveTaskColumnKey(existingTask.status, columns);
        if (sourceColKey === nextStatusKey) return;

        const prevBoardOrder = boardOrder;
        const nextOrder = computeTopColumnRank(
            groupedByColumn[nextStatusKey] || [],
            `${nextStatusKey}:${taskId}`,
            (t) => `${nextStatusKey}:${t.id}`,
            prevBoardOrder,
            { removeKey: `${sourceColKey}:${taskId}` },
        );
        commitBoardOrder(nextOrder);

        setUpdatingTaskId(taskId);
        setBoardTasks((prev) =>
            prev.map((t) =>
                t.id === taskId
                    ? { ...t, status: nextStatusKey, updatedAt: new Date().toISOString() }
                    : t
            )
        );

        try {
            await api.put(`/portal/tasks/${taskId}`, { status: nextStatusKey });
            const colLabel = statusByKey.get(nextStatusKey)?.label || humanizeStatusKey(nextStatusKey);
            toast.success(`Moved to ${colLabel}`);
            onTaskUpdated?.();
        } catch (err: any) {
            setBoardTasks(previousTasks);
            commitBoardOrder(prevBoardOrder);
            toast.error(err?.response?.data?.error || 'Failed to update task status');
        } finally {
            setUpdatingTaskId(null);
        }
    };

    const onDragEnd = async (result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination || !canManage) return;
        if (
            source.droppableId === destination.droppableId &&
            source.index === destination.index
        ) {
            return;
        }

        const sameColumn = source.droppableId === destination.droppableId;
        const targetColId = destination.droppableId;
        const startCol = Array.from(groupedByColumn[source.droppableId] || []);
        const finishCol = sameColumn ? startCol : Array.from(groupedByColumn[targetColId] || []);

        const [moved] = startCol.splice(source.index, 1);
        if (!moved || moved.id !== draggableId) return;
        finishCol.splice(destination.index, 0, { ...moved, status: targetColId });

        const prevBoardOrder = boardOrder;
        const nextOrder = computeReorderedTaskRanks(
            finishCol,
            destination.index,
            (t) => `${targetColId}:${t.id}`,
            prevBoardOrder,
            sameColumn ? undefined : { removeKey: `${source.droppableId}:${draggableId}` },
        );
        commitBoardOrder(nextOrder);

        if (sameColumn) {
            return;
        }

        const previousTasks = boardTasks;
        setUpdatingTaskId(draggableId);
        setBoardTasks((prev) =>
            prev.map((t) =>
                t.id === draggableId
                    ? { ...t, status: targetColId, updatedAt: new Date().toISOString() }
                    : t
            )
        );

        try {
            await api.put(`/portal/tasks/${draggableId}`, { status: targetColId });
            const colLabel = statusByKey.get(targetColId)?.label || humanizeStatusKey(targetColId);
            toast.success(`Moved to ${colLabel}`);
            onTaskUpdated?.();
        } catch (err: any) {
            setBoardTasks(previousTasks);
            commitBoardOrder(prevBoardOrder);
            toast.error(err?.response?.data?.error || 'Failed to update task status');
        } finally {
            setUpdatingTaskId(null);
        }
    };

    const onTableDragEnd = useCallback(
        (result: DropResult) => {
            const { source, destination, draggableId } = result;
            if (!destination || source.index === destination.index || !allowUserReorder) return;
            const nextSlice = Array.from(orderedTableTasks);
            const [moved] = nextSlice.splice(source.index, 1);
            if (!moved || moved.id !== draggableId) return;
            nextSlice.splice(destination.index, 0, moved);
            commitTableOrder((prev) =>
                computeReorderedTaskRanks(nextSlice, destination.index, (t) => t.id, prev),
            );
        },
        [orderedTableTasks, allowUserReorder, commitTableOrder],
    );

    const handleApprove = async (task: any, e: React.MouseEvent) => {
        e.stopPropagation();
        if (!canManage || updatingTaskId === task.id) return;
        setUpdatingTaskId(task.id);
        try {
            await api.put(`/portal/tasks/${task.id}/status`, { action: 'approve' });
            toast.success('Task approved');
            onTaskUpdated?.();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to approve task');
        } finally {
            setUpdatingTaskId(null);
        }
    };

    const openRequestChanges = (task: any, e: React.MouseEvent) => {
        e.stopPropagation();
        setRejectModalTask(task);
        setRejectionReason('');
    };

    const handleConfirmReject = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!rejectModalTask || !rejectionReason.trim()) return;
        setSubmittingReview(true);
        try {
            await api.put(`/portal/tasks/${rejectModalTask.id}/status`, {
                action: 'reject',
                reason: rejectionReason.trim(),
            });
            toast.success('Changes requested');
            setRejectModalTask(null);
            setRejectionReason('');
            onTaskUpdated?.();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to request changes');
        } finally {
            setSubmittingReview(false);
        }
    };

    const renderReviewActions = (task: any, meta: PortalProjectStatus, compact = false) => {
        if (!canManage || meta.category !== 'review') return null;
        const isBusy = updatingTaskId === task.id;
        return (
            <div
                className={`flex flex-wrap items-center gap-1.5 ${compact ? '' : 'mt-2.5'}`}
                onClick={(e) => e.stopPropagation()}
            >
                <button
                    type="button"
                    disabled={isBusy}
                    onClick={(e) => handleApprove(task, e)}
                    className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-emerald-700 disabled:opacity-50 transition-colors"
                >
                    <CheckCircle2 size={12} aria-hidden="true" />
                    Approve
                </button>
                <button
                    type="button"
                    disabled={isBusy}
                    onClick={(e) => openRequestChanges(task, e)}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1 text-[11px] font-medium text-rose-700 hover:bg-rose-100 disabled:opacity-50 transition-colors"
                >
                    <RotateCcw size={12} aria-hidden="true" />
                    Request Changes
                </button>
            </div>
        );
    };

    const handleCommentsCountChange = useCallback((taskId: string, nextCount: number) => {
        setBoardTasks((prev) =>
            prev.map((t) =>
                t.id === taskId
                    ? { ...t, _count: { ...(t._count || {}), comments: nextCount } }
                    : t
            )
        );
    }, []);

    const commentsDialog = (
        <PortalBoardCommentsDialog
            task={commentsTask}
            projectId={effectiveProjectId}
            statusMeta={commentsTask ? getTaskStatusMeta(commentsTask) : null}
            projectMembers={projectMembers}
            projectClientMembers={projectClientMembers}
            onClose={() => setCommentsTask(null)}
            onOpenTask={(t) => {
                setCommentsTask(null);
                onTaskClick(t);
            }}
            onCountChange={handleCommentsCountChange}
            onCommentPosted={onTaskUpdated}
        />
    );

    const renderCommentButton = (task: any) => (
        <button
            type="button"
            onClick={(e) => {
                e.stopPropagation();
                setCommentsTask(task);
            }}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
            onKeyDown={(e) => {
                if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
            }}
            title="View and add comments"
            aria-label={`Comments for ${task.title}${task._count?.comments > 0 ? `, ${task._count.comments}` : ''}`}
            className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 -mx-1 text-[11px] text-[#667085] hover:bg-slate-100 hover:text-slate-900 transition-colors shrink-0 tabular-nums"
        >
            <MessageSquare size={12} aria-hidden="true" />
            {task._count?.comments > 0 && <span>{task._count.comments}</span>}
        </button>
    );

    // Shared rejection modal (available across board, queue, and table views)
    const rejectionDialog = (
        <Dialog
            isOpen={Boolean(rejectModalTask)}
            onClose={() => !submittingReview && setRejectModalTask(null)}
            title="Request Changes"
            subtitle={rejectModalTask?.title}
            maxWidth="sm"
        >
            <form onSubmit={handleConfirmReject} className="space-y-4">
                <div className="ent-form-group">
                    <label htmlFor="portal-reject-reason" className="ent-label">
                        What needs to be changed? *
                    </label>
                    <textarea
                        id="portal-reject-reason"
                        className="ent-input min-h-[100px] py-2"
                        placeholder="Describe clearly what needs to be fixed or updated..."
                        value={rejectionReason}
                        onChange={(e) => setRejectionReason(e.target.value)}
                        required
                        autoFocus
                    />
                </div>
                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t border-slate-100">
                    <Button
                        type="button"
                        variant="secondary"
                        onClick={() => setRejectModalTask(null)}
                        disabled={submittingReview}
                    >
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        isLoading={submittingReview}
                        disabled={submittingReview || !rejectionReason.trim()}
                    >
                        Submit Feedback
                    </Button>
                </div>
            </form>
        </Dialog>
    );

    const boardTasksById = useMemo(() => {
        const map = new Map<string, any>();
        for (const t of boardTasks) map.set(t.id, t);
        return map;
    }, [boardTasks]);

    const renderPortalTaskClone = useCallback(
        (provided: DraggableProvided, snapshot: DraggableStateSnapshot, rubric: DraggableRubric) => {
            const task = boardTasksById.get(rubric.draggableId);
            if (!task) return null;
            return (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    style={{
                        ...provided.draggableProps.style,
                        zIndex: 5000,
                        boxShadow: snapshot.isDropAnimating
                            ? '0 8px 20px -8px rgba(15, 23, 42, 0.18)'
                            : '0 18px 40px -12px rgba(15, 23, 42, 0.28), 0 0 0 2px rgba(59, 130, 246, 0.24)',
                    }}
                    className={`kanban-card kanban-card-clone p-3.5 rounded-xl bg-white/[0.90] border border-primary-400 select-none group ${
                        snapshot.isDropAnimating ? 'is-drop-animating' : 'is-dragging'
                    }`}
                >
                    <div className="flex items-center justify-between gap-2 mb-2">
                        <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                            <span
                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${priorityBadgeClass(task.priority)}`}
                            >
                                {task.priority || 'medium'}
                            </span>
                            {task.type && (
                                <span className="px-2 py-0.5 rounded-md text-[11px] font-medium capitalize bg-slate-100 text-slate-600">
                                    {task.type}
                                </span>
                            )}
                        </div>
                    </div>
                    <h4 className="text-[13px] font-medium text-[#101828] leading-snug mb-2 line-clamp-2">
                        {task.title}
                    </h4>
                    <div className="mt-3 pt-2.5 border-t border-slate-50 flex items-center justify-between gap-2 text-[11px] text-[#667085]">
                        <div className="flex items-center gap-2 min-w-0">
                            {(task.updatedAt || task.createdAt) && (
                                <span className="inline-flex items-center gap-1 truncate tabular-nums">
                                    <Clock size={11} className="shrink-0" />
                                    {formatTaskDateTime(task.updatedAt || task.createdAt)}
                                </span>
                            )}
                        </div>
                        <div className="shrink-0">{renderAssignees(task)}</div>
                    </div>
                </div>
            );
        },
        [boardTasksById, renderAssignees]
    );

    const renderPortalTableRowClone = useCallback(
        (provided: DraggableProvided, snapshot: DraggableStateSnapshot, rubric: DraggableRubric) => {
            const task = boardTasksById.get(rubric.draggableId);
            if (!task) return null;
            const statusMeta = getTaskStatusMeta(task);
            return (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    style={{
                        ...provided.draggableProps.style,
                        zIndex: 5000,
                    }}
                    className={`kanban-card kanban-card-clone flex items-center justify-between gap-3 rounded-xl border border-primary-300 bg-white/95 px-3.5 py-2.5 shadow-xl select-none ${
                        snapshot.isDropAnimating ? 'is-drop-animating' : 'is-dragging'
                    }`}
                >
                    <div className="flex items-center gap-2 min-w-0">
                        <GripVertical size={14} className="text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                            #{task.id?.slice(0, 6).toUpperCase()}
                        </span>
                        <span className="truncate text-[13px] font-medium text-slate-900">
                            {task.title}
                        </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <span
                            className={`px-2 py-0.5 rounded-md text-[10.5px] font-medium capitalize border ${priorityBadgeClass(task.priority)}`}
                        >
                            {task.priority || 'medium'}
                        </span>
                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-700">
                            <span className="h-2 w-2 rounded-full shrink-0" style={{ backgroundColor: statusMeta.color }} />
                            {statusMeta.label}
                        </span>
                    </div>
                </div>
            );
        },
        [boardTasksById, statusByKey, columns]
    );

    if (boardTasks.length === 0 && (viewMode === 'table' || isReviewQueue)) {
        return (
            <>
                <div className="ent-card p-6">
                    <EmptyState
                        icon={CheckCircle2}
                        title={emptyTitle}
                        description={emptyDescription}
                    />
                </div>
                {rejectionDialog}
            </>
        );
    }

    // -----------------------------------------------------------------------
    // 1) TABLE + MOBILE CARD VIEW
    // -----------------------------------------------------------------------
    if (viewMode === 'table') {
        return (
            <>
                {allowUserReorder && hasTableCustomOrder && (
                    <div className="flex justify-end mb-2">
                        <button
                            type="button"
                            onClick={() => {
                                resetTableOrder();
                                toast.success('Reset to default order');
                            }}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                        >
                            <RotateCcw size={12} aria-hidden="true" />
                            Reset my order
                        </button>
                    </div>
                )}
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <DragDropContext onDragEnd={onTableDragEnd}>
                            <table className="ent-table w-full">
                                <caption className="sr-only">Project tasks</caption>
                                <thead>
                                    <tr>
                                        {allowUserReorder && <th scope="col" className="w-9" aria-label="Reorder" />}
                                        <th scope="col" className="text-left">Task</th>
                                        <th scope="col" className="text-left">Status</th>
                                        <th scope="col" className="text-left">Priority</th>
                                        <th scope="col" className="text-left">Type</th>
                                        <th scope="col" className="text-left">Assignees</th>
                                        <th scope="col" className="text-left">Updated</th>
                                        <th scope="col" className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <StrictModeDroppable
                                    droppableId="portal-table-rows"
                                    isDropDisabled={!allowUserReorder}
                                    renderClone={renderPortalTableRowClone}
                                >
                                    {(droppableProvided) => (
                                        <tbody
                                            ref={droppableProvided.innerRef}
                                            {...droppableProvided.droppableProps}
                                        >
                                            {orderedTableTasks.map((task, idx) => {
                                                const statusMeta = getTaskStatusMeta(task);
                                                const resolvedStatusKey = resolveTaskColumnKey(task.status, columns);
                                                return (
                                                    <Draggable
                                                        key={task.id}
                                                        draggableId={task.id}
                                                        index={idx}
                                                        isDragDisabled={!allowUserReorder}
                                                    >
                                                        {(rowProvided, rowSnapshot) => (
                                                            <tr
                                                                ref={rowProvided.innerRef}
                                                                {...rowProvided.draggableProps}
                                                                style={{
                                                                    ...rowProvided.draggableProps.style,
                                                                    ...(rowSnapshot.isDragging ? { opacity: 0.35 } : undefined),
                                                                }}
                                                                onClick={() => onTaskClick(task)}
                                                                className="cursor-pointer hover:bg-slate-50/80 transition-colors"
                                                            >
                                                                {allowUserReorder && (
                                                                    <td className="w-9" onClick={(e) => e.stopPropagation()}>
                                                                        <button
                                                                            type="button"
                                                                            {...rowProvided.dragHandleProps}
                                                                            aria-label={`Reorder ${task.title} (personal view)`}
                                                                            title="Drag or press Space + arrows to reorder row (personal view)"
                                                                            onClick={(e) => e.stopPropagation()}
                                                                            className="touch-none cursor-grab active:cursor-grabbing rounded p-1 text-slate-300 hover:text-slate-600 focus-visible:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 shrink-0"
                                                                        >
                                                                            <GripVertical size={14} aria-hidden="true" />
                                                                        </button>
                                                                    </td>
                                                                )}
                                                                <td className="max-w-[340px]">
                                                                    <div className="flex items-start gap-2 min-w-0">
                                                                        <span className="font-mono text-[11px] text-slate-400 shrink-0 pt-0.5">
                                                                            #{task.id?.slice(0, 6).toUpperCase()}
                                                                        </span>
                                                                        <div className="min-w-0">
                                                                            <p className="text-[13px] font-medium text-slate-900 line-clamp-2">
                                                                                {task.title}
                                                                            </p>
                                                                            <div className="mt-1 flex items-center gap-3 text-[11px] text-slate-400">
                                                                                {renderCommentButton(task)}
                                                                                {task._count?.documents > 0 && (
                                                                                    <span className="inline-flex items-center gap-1">
                                                                                        <Paperclip size={11} />
                                                                                        {task._count.documents}
                                                                                    </span>
                                                                                )}
                                                                            </div>
                                                                        </div>
                                                                    </div>
                                                                </td>
                                                                <td onClick={(e) => e.stopPropagation()}>
                                                                    {canManage ? (
                                                                        <KanbanMoveSelect
                                                                            label={`Change status for ${task.title}`}
                                                                            value={resolvedStatusKey}
                                                                            options={moveOptions}
                                                                            onChange={(nextKey) => moveTaskToStatus(task.id, nextKey)}
                                                                            disabled={updatingTaskId === task.id}
                                                                        />
                                                                    ) : (
                                                                        <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                                                                            <span
                                                                                className="h-2 w-2 rounded-full shrink-0"
                                                                                style={{ backgroundColor: statusMeta.color }}
                                                                            />
                                                                            {statusMeta.label}
                                                                        </span>
                                                                    )}
                                                                </td>
                                                                <td>
                                                                    <span
                                                                        className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${priorityBadgeClass(task.priority)}`}
                                                                    >
                                                                        {task.priority || 'medium'}
                                                                    </span>
                                                                </td>
                                                                <td>
                                                                    <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium capitalize bg-slate-100 text-slate-600">
                                                                        {task.type || 'task'}
                                                                    </span>
                                                                </td>
                                                                <td>{renderAssignees(task)}</td>
                                                                <td className="text-[12px] text-slate-500 whitespace-nowrap">
                                                                    {formatTaskDateTime(task.updatedAt || task.createdAt) || '—'}
                                                                </td>
                                                                <td className="text-right" onClick={(e) => e.stopPropagation()}>
                                                                    <div className="inline-flex items-center justify-end gap-1.5">
                                                                        {renderReviewActions(task, statusMeta, true)}
                                                                        <button
                                                                            type="button"
                                                                            onClick={() => onTaskClick(task)}
                                                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 transition-colors"
                                                                            aria-label={`Open ${task.title}`}
                                                                        >
                                                                            <Eye size={12} aria-hidden="true" />
                                                                            Open
                                                                        </button>
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        )}
                                                    </Draggable>
                                                );
                                            })}
                                            {droppableProvided.placeholder}
                                        </tbody>
                                    )}
                                </StrictModeDroppable>
                            </table>
                        </DragDropContext>
                    </div>

                    <MobileCardList label="Project tasks">
                        {orderedTableTasks.map((task) => {
                            const statusMeta = getTaskStatusMeta(task);
                            const resolvedStatusKey = resolveTaskColumnKey(task.status, columns);
                            return (
                                <MobileCard
                                    key={task.id}
                                    className="cursor-pointer hover:bg-slate-50/70 transition-colors"
                                    onClick={() => onTaskClick(task)}
                                >
                                    <MobileCardHeader
                                        primary={
                                            <span className="line-clamp-2 text-[13.5px] font-semibold text-slate-900">
                                                {task.title}
                                            </span>
                                        }
                                        secondary={`#${task.id?.slice(0, 6).toUpperCase()} · ${formatTaskDateTime(task.updatedAt || task.createdAt)}`}
                                        right={
                                            <span
                                                className={`inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${priorityBadgeClass(task.priority)}`}
                                            >
                                                {task.priority || 'medium'}
                                            </span>
                                        }
                                    />
                                    <MobileCardFields>
                                        <MobileCardField
                                            label="Status"
                                            value={
                                                canManage ? (
                                                    <div onClick={(e) => e.stopPropagation()} className="mt-0.5">
                                                        <KanbanMoveSelect
                                                            label={`Change status for ${task.title}`}
                                                            value={resolvedStatusKey}
                                                            options={moveOptions}
                                                            onChange={(nextKey) => moveTaskToStatus(task.id, nextKey)}
                                                            disabled={updatingTaskId === task.id}
                                                        />
                                                    </div>
                                                ) : (
                                                    <span className="inline-flex items-center gap-1.5 text-[12px] font-medium text-slate-700">
                                                        <span
                                                            className="h-2 w-2 rounded-full shrink-0"
                                                            style={{ backgroundColor: statusMeta.color }}
                                                        />
                                                        {statusMeta.label}
                                                    </span>
                                                )
                                            }
                                        />
                                        <MobileCardField
                                            label="Type"
                                            value={<span className="capitalize">{task.type || 'task'}</span>}
                                        />
                                        <MobileCardField
                                            label="Assignees"
                                            value={renderAssignees(task)}
                                        />
                                        <MobileCardField
                                            label="Activity"
                                            value={`${task._count?.comments || 0} comments · ${task._count?.documents || 0} files`}
                                        />
                                    </MobileCardFields>
                                    <MobileCardActions>
                                        {renderReviewActions(task, statusMeta, true)}
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                setCommentsTask(task);
                                            }}
                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                            aria-label={`Comments for ${task.title}${task._count?.comments > 0 ? `, ${task._count.comments}` : ''}`}
                                        >
                                            <MessageSquare size={12} aria-hidden="true" />
                                            Comments{task._count?.comments > 0 ? ` (${task._count.comments})` : ''}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onTaskClick(task);
                                            }}
                                            className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                                        >
                                            <Eye size={12} aria-hidden="true" />
                                            Open
                                        </button>
                                    </MobileCardActions>
                                </MobileCard>
                            );
                        })}
                    </MobileCardList>
                </div>
                {rejectionDialog}
                {commentsDialog}
            </>
        );
    }

    // -----------------------------------------------------------------------
    // 2) READY FOR REVIEW QUEUE CARDS VIEW (when activeTab === 'review')
    // -----------------------------------------------------------------------
    if (isReviewQueue) {
        return (
            <>
                <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {boardTasks.map((task) => {
                        const statusMeta = getTaskStatusMeta(task);
                        return (
                            <div
                                key={task.id}
                                onClick={() => onTaskClick(task)}
                                className="ent-card p-4 cursor-pointer hover:border-primary-300 transition-colors flex flex-col justify-between gap-3"
                            >
                                <div className="space-y-2.5">
                                    <div className="flex items-start justify-between gap-2">
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-slate-50 px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                                                <span
                                                    className="h-2 w-2 rounded-full shrink-0"
                                                    style={{ backgroundColor: statusMeta.color }}
                                                />
                                                {statusMeta.label}
                                            </span>
                                            <span
                                                className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${priorityBadgeClass(task.priority)}`}
                                            >
                                                {task.priority || 'medium'}
                                            </span>
                                        </div>
                                        <span className="font-mono text-[11px] text-slate-400 shrink-0">
                                            #{task.id?.slice(0, 6).toUpperCase()}
                                        </span>
                                    </div>

                                    <h3 className="text-[14px] font-semibold text-slate-900 line-clamp-2">
                                        {task.title}
                                    </h3>

                                    <div className="flex items-center justify-between gap-2 text-[11.5px] text-slate-500">
                                        <span className="inline-flex items-center gap-1">
                                            <Clock size={12} className="text-slate-400" />
                                            {formatTaskDateTime(task.updatedAt || task.createdAt) || 'Recently updated'}
                                        </span>
                                        <div className="flex items-center gap-2.5">
                                            {renderCommentButton(task)}
                                            <span className="inline-flex items-center gap-1">
                                                <Paperclip size={12} className="text-slate-400" />
                                                {task._count?.documents || 0}
                                            </span>
                                        </div>
                                    </div>
                                </div>

                                <div className="space-y-2.5 pt-2.5 border-t border-slate-100">
                                    <div className="flex items-center justify-between gap-2">
                                        {renderAssignees(task)}
                                        <button
                                            type="button"
                                            onClick={(e) => {
                                                e.stopPropagation();
                                                onTaskClick(task);
                                            }}
                                            className="inline-flex items-center gap-1 text-[11.5px] font-medium text-primary-700 hover:text-primary-800"
                                        >
                                            <FileText size={12} />
                                            Inspect & Comments
                                        </button>
                                    </div>
                                    {renderReviewActions(task, statusMeta, true)}
                                </div>
                            </div>
                        );
                    })}
                </div>
                {rejectionDialog}
                {commentsDialog}
            </>
        );
    }

    // -----------------------------------------------------------------------
    // 3) DYNAMIC WORKFLOW KANBAN BOARD VIEW
    // -----------------------------------------------------------------------
    const fitsFourColumns = columns.length <= 4;

    return (
        <>
            {allowUserReorder && hasBoardCustomOrder && (
                <div className="flex justify-end mb-2">
                    <button
                        type="button"
                        onClick={() => {
                            resetBoardOrder();
                            toast.success('Reset to default order');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                    >
                        <RotateCcw size={12} aria-hidden="true" />
                        Reset my order
                    </button>
                </div>
            )}
            <DragDropContext onDragEnd={(result) => { void onDragEnd(result); }}>
                <KanbanBoardScroller
                    watchKey={`${columns.map((c) => c.key).join(',')}-${boardTasks.length}`}
                    className="kanban-board flex items-stretch gap-3.5 overflow-x-auto pb-2 custom-scrollbar"
                >
                    {columns.map((col) => {
                        const colTasks = groupedByColumn[col.key] || [];
                        const cat = col.category;
                        const pastelCol =
                            cat === 'in_progress'
                                ? 'bg-[#e8f2ff]/45'
                                : cat === 'blocked'
                                    ? 'bg-[#fdecec]/45'
                                    : cat === 'review'
                                        ? 'bg-[#f1ebff]/45'
                                        : cat === 'done'
                                            ? 'bg-[#e6f7ee]/45'
                                            : cat === 'cancelled'
                                                ? 'bg-slate-100/75'
                                                : 'bg-white/60';

                        return (
                            <div
                                key={col.key}
                                className={`kanban-column flex flex-col rounded-xl border border-white/90 shadow-sm min-h-[260px] max-h-[65vh] lg:h-[calc(100vh-285px)] lg:min-h-[420px] lg:max-h-[660px] ${pastelCol} ${
                                    fitsFourColumns
                                        ? 'min-w-[245px] w-[82vw] sm:w-[270px] lg:w-auto lg:flex-1 lg:min-w-[215px] shrink-0 lg:shrink'
                                        : 'w-[82vw] sm:w-[275px] md:w-[285px] shrink-0'
                                }`}
                            >
                                <div className="px-3.5 py-2.5 border-b border-slate-200/60 flex items-center justify-between gap-2 bg-white/80 rounded-t-xl shrink-0">
                                    <div className="flex items-center gap-2 min-w-0">
                                        <span
                                            className="h-2.5 w-2.5 rounded-full shrink-0"
                                            style={{ backgroundColor: col.color || '#64748b' }}
                                            aria-hidden="true"
                                        />
                                        <span className="font-semibold text-slate-800 text-[13px] truncate">
                                            {col.label}
                                        </span>
                                    </div>
                                    <KanbanCountBadge count={colTasks.length} />
                                </div>

                                <StrictModeDroppable
                                    droppableId={col.key}
                                    isDropDisabled={!canManage}
                                    renderClone={renderPortalTaskClone}
                                >
                                    {(provided, snapshot) => (
                                        <div
                                            ref={provided.innerRef}
                                            {...provided.droppableProps}
                                            className={columnDroppableClass(snapshot.isDraggingOver)}
                                        >
                                            {colTasks.map((task, idx) => {
                                                const resolvedStatusKey = resolveTaskColumnKey(task.status, columns);
                                                return (
                                                    <Draggable
                                                        key={task.id}
                                                        draggableId={task.id}
                                                        index={idx}
                                                        isDragDisabled={!canManage}
                                                    >
                                                        {(provided, snapshot) => (
                                                            <div
                                                                ref={provided.innerRef}
                                                                {...provided.draggableProps}
                                                                {...provided.dragHandleProps}
                                                                onClick={() => onTaskClick(task)}
                                                                className={`kanban-card p-3.5 rounded-xl bg-white/[0.90] border shadow-[0_1px_0_rgba(255,255,255,0.95)_inset,0_6px_18px_-10px_rgba(15,23,42,0.12),0_1px_2px_rgba(15,23,42,0.04)] group select-none ${
                                                                    canManage ? 'cursor-grab' : 'cursor-pointer'
                                                                } ${
                                                                    snapshot.isDragging
                                                                        ? 'is-dragging border-primary-400 shadow-lg opacity-40'
                                                                        : 'border-white'
                                                                }`}
                                                            >
                                                                <div className="flex items-center justify-between gap-2 mb-2">
                                                                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                                                                        <span
                                                                            className={`px-2 py-0.5 rounded-md text-[11px] font-medium capitalize border ${priorityBadgeClass(task.priority)}`}
                                                                        >
                                                                            {task.priority || 'medium'}
                                                                        </span>
                                                                        {task.type && (
                                                                            <span className="px-2 py-0.5 rounded-md text-[11px] font-medium capitalize bg-slate-100 text-slate-600">
                                                                                {task.type}
                                                                            </span>
                                                                        )}
                                                                    </div>
                                                                </div>

                                                                <h4 className="text-[13px] font-medium text-[#101828] leading-snug mb-2 line-clamp-2">
                                                                    {task.title}
                                                                </h4>

                                                                {canManage && moveOptions.length > 1 && (
                                                                    <div className="mb-1.5" onClick={(e) => e.stopPropagation()}>
                                                                        <KanbanMoveSelect
                                                                            label={`Move "${task.title}" to status`}
                                                                            value={resolvedStatusKey}
                                                                            options={moveOptions}
                                                                            onChange={(nextStatus) =>
                                                                                moveTaskToStatus(task.id, nextStatus)
                                                                            }
                                                                            disabled={updatingTaskId === task.id}
                                                                        />
                                                                    </div>
                                                                )}

                                                                <div className="flex items-center justify-between mt-3 border-t border-slate-50 pt-2.5 gap-2">
                                                                    <div className="flex items-center gap-2 min-w-0 text-[11px] text-[#667085]">
                                                                        {(task.updatedAt || task.createdAt) && (
                                                                            <span
                                                                                className="inline-flex items-center gap-1 truncate tabular-nums"
                                                                                title={formatTaskDateFull(
                                                                                    task.updatedAt || task.createdAt
                                                                                )}
                                                                            >
                                                                                <Clock size={11} className="shrink-0" />
                                                                                {formatTaskDateTime(
                                                                                    task.updatedAt || task.createdAt
                                                                                )}
                                                                            </span>
                                                                        )}
                                                                        {renderCommentButton(task)}
                                                                    </div>
                                                                    <div className="shrink-0">{renderAssignees(task)}</div>
                                                                </div>

                                                                {renderReviewActions(task, col, false)}
                                                            </div>
                                                        )}
                                                    </Draggable>
                                                );
                                            })}
                                            {provided.placeholder}
                                        </div>
                                    )}
                                </StrictModeDroppable>
                            </div>
                        );
                    })}
                </KanbanBoardScroller>
            </DragDropContext>
            {rejectionDialog}
            {commentsDialog}
        </>
    );
}
