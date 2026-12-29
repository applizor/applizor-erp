'use client';

import { MessageSquare, CheckCircle2, Circle, PlayCircle, Clock, Eye, Inbox } from 'lucide-react';
import { DragDropContext, Draggable, DropResult } from '@hello-pangea/dnd';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { StrictModeDroppable } from '@/components/ui/StrictModeDroppable';
import { KanbanMoveSelect } from '@/components/ui/KanbanMoveSelect';
import { priorityBadgeClass, columnDroppableClass, formatTaskDateTime, formatTaskDateFull } from '@/components/tasks/KanbanTaskCard';
import { useTheme } from '@/context/ThemeContext';

export interface PortalProjectStatus {
    id: string;
    key: string;
    label: string;
    color?: string;
    category: string; // todo | in_progress | review | done
    order?: number;
    portalVisible?: boolean;
}

const COLUMNS = [
    { id: 'todo', title: 'To Do', icon: Circle, color: 'text-slate-500', bg: 'bg-slate-50', border: 'border-slate-200' },
    { id: 'in-progress', title: 'In Progress', icon: PlayCircle, color: 'text-blue-600', bg: 'bg-blue-50/50', border: 'border-blue-200' },
    { id: 'review', title: 'In Review', icon: Eye, color: 'text-amber-600', bg: 'bg-amber-50/50', border: 'border-amber-200' },
    { id: 'done', title: 'Completed', icon: CheckCircle2, color: 'text-emerald-600', bg: 'bg-emerald-50/50', border: 'border-emerald-200' },
];

const MOVE_OPTIONS = [
    { value: 'todo', label: 'To Do' },
    { value: 'in-progress', label: 'In Progress' },
    { value: 'done', label: 'Completed' },
];

interface PortalTaskBoardProps {
    tasks: any[];
    statuses?: PortalProjectStatus[];
    onTaskClick: (task: any) => void;
    /** Portal Team role flag (canManageTasks). False hides drag/move controls. */
    canManage?: boolean;
}

export default function PortalTaskBoard({
    tasks: initialTasks,
    statuses = [],
    onTaskClick,
    canManage = true,
}: PortalTaskBoardProps) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [tasks, setTasks] = useState<any[]>(initialTasks);
    const toast = useToast();
    const dragMovedRef = useRef(false);

    useEffect(() => {
        setTasks(initialTasks);
    }, [initialTasks]);

    const statusMetaMap = useMemo(() => {
        const map = new Map<string, PortalProjectStatus>();
        for (const s of statuses) map.set(s.key, s);
        return map;
    }, [statuses]);

    // Bucket every task by workflow category so custom status keys are never silently dropped.
    const resolveColumnId = useCallback((statusKey?: string | null): string => {
        if (!statusKey) return 'todo';
        const meta = statusMetaMap.get(statusKey);
        if (meta) {
            if (meta.category === 'todo') return 'todo';
            if (meta.category === 'in_progress') return 'in-progress';
            if (meta.category === 'review') return 'review';
            if (meta.category === 'done') return 'done';
        }
        if (['todo', 'backlog'].includes(statusKey)) return 'todo';
        if (['in-progress'].includes(statusKey)) return 'in-progress';
        if (['review'].includes(statusKey)) return 'review';
        if (['done', 'cancelled'].includes(statusKey)) return 'done';
        return 'other';
    }, [statusMetaMap]);

    const calculatePosition = useCallback((items: any[], index: number) => {
        if (items.length === 0) return 0;
        if (index === 0) return (items[0]?.position ?? 0) - 1024;
        if (index >= items.length) return (items[items.length - 1]?.position ?? 0) + 1024;
        const prev = items[index - 1]?.position ?? 0;
        const next = items[index]?.position ?? 0;
        return (prev + next) / 2;
    }, []);

    const getDestinationTasks = useCallback((taskId: string, colId: string) => {
        return tasks
            .filter(t => t.id !== taskId && resolveColumnId(t.status) === colId)
            .sort((a, b) => (a.position || 0) - (b.position || 0));
    }, [tasks, resolveColumnId]);

    const moveTask = useCallback(async (taskId: string, targetColId: string, targetIndex: number) => {
        if (!['todo', 'in-progress', 'done'].includes(targetColId)) {
            toast.info('Tasks in Review or custom stages are moved from the task detail modal or by the delivery team.');
            return;
        }
        const movedTask = tasks.find(t => t.id === taskId);
        if (!movedTask) return;

        const destinationColTasks = getDestinationTasks(taskId, targetColId);
        const newPosition = calculatePosition(destinationColTasks, targetIndex);
        const updatedTask = { ...movedTask, status: targetColId, position: newPosition };

        setTasks(prev => prev.map(t => (t.id === taskId ? updatedTask : t)));

        try {
            await api.put(`/portal/tasks/${taskId}`, { status: targetColId, position: newPosition });
        } catch (error: any) {
            const code = error?.response?.status;
            toast.error(code === 403
                ? "You don't have permission to move this task"
                : error?.response?.data?.error || 'Failed to update task position');
            setTasks(initialTasks);
        }
    }, [tasks, getDestinationTasks, calculatePosition, toast, initialTasks]);

    const onDragEnd = useCallback(async (result: DropResult) => {
        const { source, destination, draggableId } = result;
        setTimeout(() => { dragMovedRef.current = false; }, 0);
        if (!canManage) return;
        if (!destination) return;
        if (source.droppableId === destination.droppableId && source.index === destination.index) return;
        await moveTask(draggableId, destination.droppableId, destination.index);
    }, [moveTask, canManage]);

    const handleMoveTask = useCallback((taskId: string, nextStatus: string) => {
        const destinationColTasks = getDestinationTasks(taskId, nextStatus);
        moveTask(taskId, nextStatus, destinationColTasks.length);
    }, [getDestinationTasks, moveTask]);

    const groupedTasks = useMemo(() => {
        const groups: Record<string, any[]> = { todo: [], 'in-progress': [], review: [], done: [], other: [] };
        tasks.forEach(task => {
            const colId = resolveColumnId(task.status);
            if (!groups[colId]) groups[colId] = [];
            groups[colId].push(task);
        });
        Object.values(groups).forEach(group => group.sort((a, b) => {
            const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
            const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
            return bTime - aTime;
        }));
        return groups;
    }, [tasks, resolveColumnId]);

    const visibleColumns = useMemo(() => {
        const list = [...COLUMNS];
        if ((groupedTasks.other || []).length > 0) {
            list.push({ id: 'other', title: 'Other Stages', icon: Inbox, color: 'text-slate-600', bg: 'bg-slate-100', border: 'border-slate-200' });
        }
        // Only show Review column when there are review tasks or caller didn't split review out
        return list.filter(col => col.id !== 'review' || (groupedTasks.review || []).length > 0);
    }, [groupedTasks]);

    const renderCardContent = (task: any, columnId: string, isClone = false) => {
        const statusMeta = statusMetaMap.get(task.status);
        const showCustomLabel = statusMeta && !['todo', 'in-progress', 'done'].includes(task.status);
        const moveValue = ['todo', 'in-progress', 'done'].includes(columnId) ? columnId : '';

        return (
            <>
                <div className="flex justify-between items-start mb-2">
                    <div className="flex gap-1.5 flex-wrap">
                        {task.type === 'bug' && (
                            <span className="px-1.5 py-0.5 rounded bg-rose-50 text-rose-700 text-[11px] font-medium border border-rose-200">
                                Bug
                            </span>
                        )}
                        <span className={`px-1.5 py-0.5 rounded text-[11px] font-medium capitalize border ${priorityBadgeClass(task.priority)}`}>
                            {task.priority || 'medium'}
                        </span>
                        {showCustomLabel && (
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-slate-700 text-[11px] font-medium border border-slate-200">
                                {statusMeta.label}
                            </span>
                        )}
                    </div>
                </div>

                <h4 className="text-[13px] font-semibold text-slate-800 leading-snug mb-2.5 line-clamp-2">
                    {task.title}
                </h4>

                {canManage && !isClone && (
                    <div className="mb-2">
                        <KanbanMoveSelect
                            label={`Move "${task.title}" to another stage`}
                            value={moveValue}
                            options={MOVE_OPTIONS}
                            onChange={(nextStatus) => handleMoveTask(task.id, nextStatus)}
                        />
                    </div>
                )}

                <div className="flex items-center justify-between pt-2.5 border-t border-slate-100 mt-2 gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                        <span className="text-[11px] font-mono text-slate-400 shrink-0">
                            #{String(task.id).split('-')[0].toUpperCase()}
                        </span>
                        {task.updatedAt && (
                            <div
                                className="flex items-center gap-1 text-[11px] text-slate-500 truncate"
                                title={`Updated ${formatTaskDateFull(task.updatedAt)}`}
                            >
                                <Clock size={11} className="shrink-0" />
                                <span className="truncate">{formatTaskDateTime(task.updatedAt)}</span>
                            </div>
                        )}
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                        {(task._count?.comments > 0 || task.comments?.length > 0) && (
                            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500">
                                <MessageSquare size={11} />
                                <span>{task._count?.comments || task.comments?.length}</span>
                            </div>
                        )}

                        {task.assignee?.firstName ? (
                            <div
                                className="w-6 h-6 rounded-full bg-primary-100 text-primary-700 border border-primary-200 flex items-center justify-center text-[11px] font-semibold uppercase"
                                title={`Assigned to ${task.assignee.firstName}`}
                            >
                                {task.assignee.firstName[0]}
                            </div>
                        ) : null}
                    </div>
                </div>
            </>
        );
    };

    return (
        <DragDropContext
            onDragStart={() => { dragMovedRef.current = true; }}
            onDragEnd={onDragEnd}
        >
            <div className={`grid grid-cols-1 md:grid-cols-2 ${visibleColumns.length >= 4 ? 'xl:grid-cols-4' : 'lg:grid-cols-3'} gap-4 min-h-[320px]${isGlass ? ' portal-task-board' : ''}`}>
                {visibleColumns.map(col => {
                    const colTasks = groupedTasks[col.id] || [];
                    const isDroppableColumn = ['todo', 'in-progress', 'done'].includes(col.id);
                    return (
                        <div
                            key={col.id}
                            className={`flex flex-col min-h-[260px] ${isGlass ? 'kanban-column glass-panel' : 'bg-white/55 border-slate-900/[0.08]'} rounded-xl border overflow-hidden`}
                        >
                            <div className={`px-4 py-3 border-b flex justify-between items-center bg-white ${col.border}${isGlass ? ' glass-card' : ''}`}>
                                <div className="flex items-center gap-2 min-w-0">
                                    <col.icon size={15} className={`${col.color} shrink-0`} />
                                    <h3 className="text-xs font-semibold text-slate-700 truncate">
                                        {col.title}
                                    </h3>
                                </div>
                                <span className="bg-slate-100 px-2 py-0.5 rounded-[6px] text-[11px] font-semibold text-slate-600 tabular-nums">
                                    {colTasks.length}
                                </span>
                            </div>

                            <StrictModeDroppable
                                droppableId={col.id}
                                isDropDisabled={!canManage || !isDroppableColumn}
                                renderClone={(provided, _snapshot, rubric) => {
                                    const task = groupedTasks[rubric.source.droppableId]?.[rubric.source.index];
                                    if (!task) return null;
                                    return (
                                        <div
                                            ref={provided.innerRef}
                                            {...provided.draggableProps}
                                            {...provided.dragHandleProps}
                                            className={[
                                                'group bg-white p-3.5 rounded-lg border border-slate-200 shadow-xl ring-2 ring-primary-500/25 z-50 opacity-95 cursor-grabbing select-none',
                                                isGlass ? 'kanban-card is-dragging' : '',
                                            ].join(' ')}
                                        >
                                            {renderCardContent(task, rubric.source.droppableId, true)}
                                        </div>
                                    );
                                }}
                            >
                                {(provided, snapshot) => (
                                    <div
                                        ref={provided.innerRef}
                                        {...provided.droppableProps}
                                        className={columnDroppableClass(snapshot.isDraggingOver)}
                                    >
                                        {colTasks.length === 0 && (
                                            <div className="flex flex-col items-center justify-center text-center p-6 opacity-70">
                                                <div className={`w-10 h-10 rounded-full ${col.bg} flex items-center justify-center mb-2`}>
                                                    <col.icon size={18} className={col.color} />
                                                </div>
                                                <p className="text-xs text-slate-400 font-medium">
                                                    {snapshot.isDraggingOver ? 'Drop here' : 'No tasks'}
                                                </p>
                                            </div>
                                        )}

                                        {colTasks.map((task, index) => (
                                            <Draggable
                                                key={task.id}
                                                draggableId={task.id}
                                                index={index}
                                                isDragDisabled={!canManage || !isDroppableColumn}
                                            >
                                                {(provided, snapshot) => (
                                                    <div
                                                        ref={provided.innerRef}
                                                        {...provided.draggableProps}
                                                        {...provided.dragHandleProps}
                                                        style={provided.draggableProps.style}
                                                        onClick={() => {
                                                            if (dragMovedRef.current) {
                                                                dragMovedRef.current = false;
                                                                return;
                                                            }
                                                            onTaskClick(task);
                                                        }}
                                                        className={[
                                                            'group bg-white p-3.5 rounded-lg border shadow-sm select-none transition-all',
                                                            snapshot.isDragging
                                                                ? 'shadow-xl ring-2 ring-primary-500/25 z-50 opacity-95 cursor-grabbing'
                                                                : 'border-slate-200 cursor-pointer hover:shadow-md hover:border-primary-300',
                                                            isGlass ? 'kanban-card' : '',
                                                        ].join(' ')}
                                                    >
                                                        {renderCardContent(task, col.id)}
                                                    </div>
                                                )}
                                            </Draggable>
                                        ))}
                                        {provided.placeholder}
                                    </div>
                                )}
                            </StrictModeDroppable>
                        </div>
                    );
                })}
            </div>
        </DragDropContext>
    );
}
