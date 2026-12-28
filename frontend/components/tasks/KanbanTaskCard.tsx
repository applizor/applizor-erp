'use client';

import React, { useRef } from 'react';
import {
    Draggable,
    DraggableProvided,
    DraggableStateSnapshot,
    DraggableRubric,
} from '@hello-pangea/dnd';
import {
    MoreVertical, MessageSquare, Bug, Bookmark, Layout, CheckSquare,
    Users, Clock, Timer, Calendar, ListTree
} from 'lucide-react';
import { format, isValid, parseISO } from 'date-fns';
import { KanbanMoveSelect, KanbanMoveOption } from '@/components/ui/KanbanMoveSelect';
import { EmptyState } from '@/components/ui/EmptyState';

export interface KanbanClientAssignee {
    clientTeamMemberId: string;
    clientTeamMember?: { id: string; name: string; email?: string };
}

export interface KanbanTask {
    id: string;
    title: string;
    status: string;
    type: string;
    priority: string;
    visibility?: 'internal' | 'client';
    storyPoints?: number;
    updatedAt?: string;
    dueDate?: string | null;
    createdAt?: string;
    project?: { id: string; name: string };
    assignee?: { id: string; firstName: string; lastName: string };
    clientAssignees?: KanbanClientAssignee[];
    hasUnansweredComment?: boolean;
    _count?: { comments: number; documents: number; subtasks: number };
}

function parseTaskDate(value?: string | null): Date | null {
    if (!value) return null;
    const d = typeof value === 'string' && value.includes('T') ? parseISO(value) : new Date(value);
    return isValid(d) ? d : null;
}

/** Avatar initials for a client assignee name (e.g. "Riya Sharma" → "RS"). */
function clientInitials(name: string): string {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    return parts.slice(0, 2).map((part) => part[0]).join('').toUpperCase();
}

/** Compact card datetime, e.g. `5 Aug, 2:30 PM` */
export function formatTaskDateTime(value?: string | null): string {
    const d = parseTaskDate(value);
    if (!d) return '';
    return format(d, 'd MMM, h:mm a');
}

export function formatTaskDateFull(value?: string | null): string {
    const d = parseTaskDate(value);
    if (!d) return '';
    return format(d, 'PPpp');
}

export function formatTaskDueDate(value?: string | null): string {
    const d = parseTaskDate(value);
    if (!d) return '';
    return format(d, 'd MMM');
}

export function priorityBadgeClass(priority: string): string {
    switch ((priority || '').toLowerCase()) {
        case 'urgent':
            return 'bg-rose-50 text-rose-600 border-rose-100';
        case 'high':
            return 'bg-orange-50 text-orange-600 border-orange-100';
        case 'medium':
            return 'bg-amber-50 text-amber-700 border-amber-100';
        case 'low':
            return 'bg-sky-50 text-sky-600 border-sky-100';
        default:
            return 'bg-slate-50 text-slate-500 border-slate-100';
    }
}

function taskCardShellClass(
    task: KanbanTask,
    snapshot: Pick<DraggableStateSnapshot, 'isDragging' | 'isDropAnimating'>,
    isDragDisabled: boolean,
    isClone = false
): string {
    const lifting = snapshot.isDragging || snapshot.isDropAnimating || isClone;
    return [
        'kanban-card bg-white p-3.5 rounded-lg border shadow-sm group select-none',
        task.hasUnansweredComment
            ? 'border-amber-400 ring-2 ring-amber-400/20 animate-pulse-subtle'
            : 'border-slate-200',
        isClone ? 'kanban-card-clone' : '',
        snapshot.isDragging ? 'is-dragging' : '',
        snapshot.isDropAnimating ? 'is-drop-animating' : '',
        lifting
            ? 'z-[100] cursor-grabbing'
            : isDragDisabled
                ? 'cursor-pointer'
                : 'cursor-grab',
    ]
        .filter(Boolean)
        .join(' ');
}

interface KanbanTaskCardBodyProps {
    task: KanbanTask;
    isSelected: boolean;
    isMenuOpen: boolean;
    showProjectTag?: boolean;
    onSelect?: (taskId: string) => void;
    onMenuToggle?: (e: React.MouseEvent, taskId: string) => void;
    onQuickLog?: (task: KanbanTask) => void;
    moveOptions?: KanbanMoveOption[];
    onMove?: (taskId: string, status: string) => void;
    isClone?: boolean;
}

export function KanbanTaskCardBody({
    task,
    isSelected,
    isMenuOpen,
    showProjectTag = false,
    onSelect,
    onMenuToggle,
    onQuickLog,
    moveOptions,
    onMove,
    isClone = false,
}: KanbanTaskCardBodyProps) {
    return (
        <>
            {showProjectTag && task.project && (
                <div className="text-[8px] font-black text-slate-400 uppercase tracking-widest mb-1.5 truncate">
                    {task.project.name}
                </div>
            )}

            <div className="flex justify-between items-start mb-2.5">
                <div className="flex gap-1.5 flex-wrap items-center">
                    {!isClone && (
                        <input
                            type="checkbox"
                            checked={isSelected}
                            aria-label={`Select ${task.title}`}
                            onChange={(e) => {
                                e.stopPropagation();
                                onSelect?.(task.id);
                            }}
                            onClick={(e) => e.stopPropagation()}
                            className="mr-1.5 cursor-pointer"
                        />
                    )}
                    <span
                        className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border ${priorityBadgeClass(task.priority)}`}
                    >
                        {task.priority}
                    </span>
                    {task.visibility === 'client' && (
                        <span className="text-[11px] font-medium px-1.5 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">
                            Client
                        </span>
                    )}
                    {task.hasUnansweredComment && (
                        <span className="text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border bg-amber-500 text-white border-amber-600 animate-pulse">
                            Client Message
                        </span>
                    )}
                </div>

                {!isClone && (
                    <button
                        type="button"
                        onClick={(e) => onMenuToggle?.(e, task.id)}
                        aria-haspopup="menu"
                        aria-expanded={isMenuOpen}
                        aria-label={`Actions for ${task.title}`}
                        className={`p-1 rounded transition-colors ${
                            isMenuOpen
                                ? 'bg-slate-100 text-slate-900'
                                : 'text-slate-300 opacity-0 group-hover:opacity-100 focus:opacity-100 hover:text-slate-600'
                        }`}
                    >
                        <MoreVertical size={14} aria-hidden="true" />
                    </button>
                )}
            </div>

            <h4 className="text-xs font-bold text-slate-800 mb-2 leading-relaxed line-clamp-2">
                {task.title}
            </h4>

            {/* Keyboard alternative to drag-and-drop: move this card to another column */}
            {!isClone && onMove && moveOptions && moveOptions.length > 0 && (
                <div className="mb-1.5">
                    <KanbanMoveSelect
                        label={`Move "${task.title}" to another stage`}
                        value={task.status}
                        options={moveOptions}
                        onChange={(status) => onMove(task.id, status)}
                    />
                </div>
            )}

            <div className="flex items-center justify-between mt-3 border-t border-slate-50 pt-2.5 gap-2">
                <div className="flex items-center gap-2 min-w-0">
                    <div title={task.type} className="shrink-0">
                        {task.type === 'bug' ? (
                            <Bug size={14} className="text-rose-500" />
                        ) : task.type === 'story' ? (
                            <Bookmark size={14} className="text-emerald-500" />
                        ) : task.type === 'epic' ? (
                            <Layout size={14} className="text-purple-600" />
                        ) : (
                            <CheckSquare size={14} className="text-blue-500" />
                        )}
                    </div>
                    {task.storyPoints ? (
                        <span className="w-5 h-5 rounded-full bg-slate-100 text-slate-600 flex items-center justify-center text-[9px] font-black shrink-0">
                            {task.storyPoints}
                        </span>
                    ) : null}
                    {task.updatedAt && (
                        <div
                            className="flex items-center gap-1 text-[9px] font-semibold text-slate-400 truncate"
                            title={`Updated ${formatTaskDateFull(task.updatedAt)}`}
                        >
                            <Clock size={11} className="shrink-0" />
                            <span className="truncate">{formatTaskDateTime(task.updatedAt)}</span>
                        </div>
                    )}
                </div>

                <div className="flex items-center gap-2.5 shrink-0">
                    {task.dueDate && (
                        <div
                            className="flex items-center gap-1 text-[9px] font-semibold text-slate-400"
                            title={`Due ${formatTaskDateFull(task.dueDate)}`}
                        >
                            <Calendar size={11} />
                            <span>{formatTaskDueDate(task.dueDate)}</span>
                        </div>
                    )}
                    {(task._count?.subtasks || 0) > 0 && (
                        <div className="flex items-center gap-1 text-[10px] text-slate-400" title="Subtasks">
                            <ListTree size={12} /> {task._count?.subtasks}
                        </div>
                    )}
                    {(task._count?.comments || 0) > 0 && (
                        <div className="flex items-center gap-1 text-[10px] text-slate-400">
                            <MessageSquare size={12} /> {task._count?.comments}
                        </div>
                    )}

                    <div className="flex -space-x-2">
                        {task.assignee && (
                            <div
                                title={`${task.assignee.firstName} ${task.assignee.lastName}`}
                                className="w-6 h-6 rounded-md bg-indigo-600 text-white flex items-center justify-center text-[9px] font-black border-2 border-white uppercase shadow-sm"
                            >
                                {task.assignee.firstName[0]}
                            </div>
                        )}
                        {task.clientAssignees?.map((ca) => {
                            const name = ca.clientTeamMember?.name || 'Client member';
                            return (
                                <div
                                    key={ca.clientTeamMemberId}
                                    title={`Client: ${name}`}
                                    className="w-6 h-6 rounded-md bg-teal-600 text-white flex items-center justify-center text-[9px] font-black border-2 border-white uppercase shadow-sm"
                                >
                                    {clientInitials(name)}
                                </div>
                            );
                        })}
                        {!task.assignee && (task.clientAssignees?.length || 0) === 0 && (
                            <div className="w-6 h-6 rounded-md bg-slate-100 text-slate-300 flex items-center justify-center border-2 border-white shadow-sm">
                                <Users size={12} />
                            </div>
                        )}
                    </div>

                    {!isClone && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onQuickLog?.(task);
                            }}
                            title="Log time"
                            aria-label={`Log time for ${task.title}`}
                            className="w-6 h-6 rounded-md hover:bg-slate-100 text-slate-400 flex items-center justify-center transition-colors"
                        >
                            <Timer size={12} aria-hidden="true" />
                        </button>
                    )}
                </div>
            </div>
        </>
    );
}

interface KanbanTaskCardProps {
    task: KanbanTask;
    index: number;
    isSelected: boolean;
    isMenuOpen: boolean;
    isDragDisabled?: boolean;
    showProjectTag?: boolean;
    onSelect: (taskId: string) => void;
    onOpen: (taskId: string) => void;
    onMenuToggle: (e: React.MouseEvent, taskId: string) => void;
    onQuickLog: (task: KanbanTask) => void;
    moveOptions?: KanbanMoveOption[];
    onMove?: (taskId: string, status: string) => void;
}

/**
 * In-list draggable card. Visual drag preview is rendered via Droppable `renderClone`
 * (portaled to document.body) so sidebar/layout offsets cannot shove the card sideways.
 */
export const KanbanTaskCard = React.memo(function KanbanTaskCard({
    task,
    index,
    isSelected,
    isMenuOpen,
    isDragDisabled = false,
    showProjectTag = false,
    onSelect,
    onOpen,
    onMenuToggle,
    onQuickLog,
    moveOptions,
    onMove,
}: KanbanTaskCardProps) {
    const dragMovedRef = useRef(false);

    return (
        <Draggable draggableId={task.id} index={index} isDragDisabled={isDragDisabled}>
            {(provided: DraggableProvided, snapshot: DraggableStateSnapshot) => {
                if (snapshot.isDragging) dragMovedRef.current = true;

                return (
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
                            onOpen(task.id);
                        }}
                        className={taskCardShellClass(task, snapshot, isDragDisabled)}
                    >
                        <KanbanTaskCardBody
                            task={task}
                            isSelected={isSelected}
                            isMenuOpen={isMenuOpen}
                            showProjectTag={showProjectTag}
                            onSelect={onSelect}
                            onMenuToggle={onMenuToggle}
                            onQuickLog={onQuickLog}
                            moveOptions={moveOptions}
                            onMove={onMove}
                        />
                    </div>
                );
            }}
        </Draggable>
    );
});

/** Portaled drag preview — keeps the card glued to the cursor (no right-jump). */
export function createKanbanTaskCloneRenderer(
    findTask: (draggableId: string) => KanbanTask | undefined,
    options?: { showProjectTag?: boolean | (() => boolean) }
) {
    return function KanbanTaskCloneRenderer(
        provided: DraggableProvided,
        snapshot: DraggableStateSnapshot,
        rubric: DraggableRubric
    ) {
        const task = findTask(rubric.draggableId);
        if (!task) return null;
        const showProjectTag = typeof options?.showProjectTag === 'function'
            ? options.showProjectTag()
            : !!options?.showProjectTag;

        return (
            <div
                ref={provided.innerRef}
                {...provided.draggableProps}
                {...provided.dragHandleProps}
                style={{
                    ...provided.draggableProps.style,
                    boxShadow: snapshot.isDropAnimating
                        ? '0 8px 20px -8px rgba(15, 23, 42, 0.18)'
                        : '0 18px 40px -12px rgba(15, 23, 42, 0.28), 0 0 0 2px rgba(59, 130, 246, 0.22)',
                }}
                className={taskCardShellClass(task, snapshot, false, true)}
            >
                <KanbanTaskCardBody
                    task={task}
                    isSelected={false}
                    isMenuOpen={false}
                    showProjectTag={showProjectTag}
                    isClone
                />
            </div>
        );
    };
}

export function KanbanColumnEmpty({ isDraggingOver }: { isDraggingOver: boolean }) {
    return (
        <EmptyState
            title={isDraggingOver ? 'Drop here' : 'Drop tasks here'}
            className={`!py-8 !px-4 ${isDraggingOver ? '!border-primary-300' : ''}`}
        />
    );
}

export function KanbanCountBadge({ count }: { count: number }) {
    return (
        <span className="kanban-count is-live bg-slate-100 text-slate-500 text-[10px] px-1.5 py-0.5 rounded font-black">
            {count}
        </span>
    );
}

export function columnDroppableClass(isDraggingOver: boolean): string {
    return [
        'kanban-column-list flex-1 p-3 space-y-2.5 overflow-y-auto custom-scrollbar',
        isDraggingOver ? 'is-drag-over' : '',
    ]
        .filter(Boolean)
        .join(' ');
}
