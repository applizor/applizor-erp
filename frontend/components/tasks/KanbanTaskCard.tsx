'use client';

import React, { useRef } from 'react';
import {
    Draggable,
    DraggableProvided,
    DraggableStateSnapshot,
    DraggableRubric,
} from '@hello-pangea/dnd';
import {
    MoreVertical, MessageSquare,
    Users, Clock, Timer, Calendar, ListTree
} from 'lucide-react';
import { format, isValid, parseISO } from 'date-fns';
import { KanbanMoveSelect, KanbanMoveOption } from '@/components/ui/KanbanMoveSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import {
    InlineAssigneeMenu,
    InlineTypeMenu,
    TaskTypeIcon,
    extractTaskAssignees,
    type TaskRowAssignee,
    type TaskRowClientAssignee,
    type TaskRowClientMemberOption,
    type TaskRowMemberOption,
} from '@/components/tasks/TaskRowControls';

export interface KanbanClientAssignee {
    clientTeamMemberId: string;
    clientTeamMember?: { id: string; name: string; email?: string };
}

export interface KanbanTask {
    id: string;
    projectId?: string | null;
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
    assignees?: { user?: { id: string; firstName: string; lastName: string } | null }[];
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
            return 'bg-[#fdecec] text-[#be123c] border-transparent';
        case 'high':
            return 'bg-[#fff2e5] text-[#c2410c] border-transparent';
        case 'medium':
            return 'bg-[#fef7e6] text-[#a16207] border-transparent';
        case 'low':
            return 'bg-[#e8f2ff] text-[#1d4ed8] border-transparent';
        default:
            return 'bg-[#eef2f6] text-[#475569] border-transparent';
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
        'kanban-card bg-white/[0.90] p-3.5 rounded-xl border shadow-[0_1px_0_rgba(255,255,255,0.95)_inset,0_6px_18px_-10px_rgba(15,23,42,0.12),0_1px_2px_rgba(15,23,42,0.04)] group select-none',
        task.hasUnansweredComment
            ? 'border-amber-300 ring-2 ring-amber-400/20'
            : 'border-white',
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
    onComments?: (task: KanbanTask) => void;
    onTypeChange?: (taskId: string, nextType: string) => void;
    moveOptions?: KanbanMoveOption[];
    onMove?: (taskId: string, status: string) => void;
    members?: TaskRowMemberOption[];
    loadMembers?: () => Promise<TaskRowMemberOption[]>;
    clientMembers?: TaskRowClientMemberOption[];
    loadClientMembers?: () => Promise<TaskRowClientMemberOption[]>;
    canAssign?: boolean;
    onAssigneeChange?: (taskId: string, nextIds: string[], nextAssignees: TaskRowAssignee[]) => void;
    onClientAssigneeChange?: (
        taskId: string,
        nextClientIds: string[],
        nextClientAssignees: TaskRowClientAssignee[]
    ) => void;
    isClone?: boolean;
    isNew?: boolean;
}

export function KanbanTaskCardBody({
    task,
    isSelected,
    isMenuOpen,
    showProjectTag = false,
    onSelect,
    onMenuToggle,
    onQuickLog,
    onComments,
    onTypeChange,
    moveOptions,
    onMove,
    members = [],
    loadMembers,
    clientMembers = [],
    loadClientMembers,
    canAssign = false,
    onAssigneeChange,
    onClientAssigneeChange,
    isClone = false,
    isNew = false,
}: KanbanTaskCardBodyProps) {
    const staffAssignees = extractTaskAssignees(task);
    return (
        <>
            {showProjectTag && task.project && (
                <div className="text-[11px] font-medium text-[#667085] mb-1.5 truncate">
                    {task.project.name}
                </div>
            )}

            <div className="flex justify-between items-start mb-2">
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
                            className="mr-1 rounded border-slate-300 text-primary-600 focus:ring-primary-600 cursor-pointer"
                        />
                    )}
                    <span
                        className={`text-[11px] font-medium px-2 py-0.5 rounded-md border capitalize ${priorityBadgeClass(task.priority)}`}
                    >
                        {task.priority}
                    </span>
                    {task.visibility === 'client' && (
                        <span className="ent-badge ent-badge-success">
                            Client
                        </span>
                    )}
                    {task.hasUnansweredComment && (
                        <span className="ent-badge ent-badge-warning">
                            Client reply needed
                        </span>
                    )}
                    {isNew && !isClone && (
                        <span
                            className="rounded-full bg-emerald-100 px-1.5 py-px text-[9px] font-bold tracking-wide text-emerald-700"
                            title="New task"
                        >
                            NEW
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
                                : 'text-slate-400 hover:text-slate-700 hover:bg-slate-100'
                        }`}
                    >
                        <MoreVertical size={14} aria-hidden="true" />
                    </button>
                )}
            </div>

            <h4 className="text-[13px] font-medium text-[#101828] mb-2 leading-snug line-clamp-2">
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
                    {!isClone && onTypeChange ? (
                        <InlineTypeMenu
                            type={task.type}
                            taskTitle={task.title}
                            compact
                            onChange={(nextType) => onTypeChange(task.id, nextType)}
                        />
                    ) : (
                        <div title={task.type} className="shrink-0">
                            <TaskTypeIcon type={task.type} size={14} />
                        </div>
                    )}
                    {task.storyPoints ? (
                        <span className="w-5 h-5 rounded-full bg-[#f2f4f7] text-[#475467] flex items-center justify-center text-[10.5px] font-medium tabular-nums shrink-0">
                            {task.storyPoints}
                        </span>
                    ) : null}
                    {task.updatedAt && (
                        <div
                            className="flex items-center gap-1 text-[11px] font-normal text-[#667085] truncate tabular-nums"
                            title={`Updated ${formatTaskDateFull(task.updatedAt)}`}
                        >
                            <Clock size={11} className="shrink-0" />
                            <span className="truncate">{formatTaskDateTime(task.updatedAt)}</span>
                        </div>
                    )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                    {task.dueDate && (
                        <div
                            className="flex items-center gap-1 text-[11px] font-normal text-[#667085] tabular-nums"
                            title={`Due ${formatTaskDateFull(task.dueDate)}`}
                        >
                            <Calendar size={11} />
                            <span>{formatTaskDueDate(task.dueDate)}</span>
                        </div>
                    )}
                    {(task._count?.subtasks || 0) > 0 && (
                        <div className="flex items-center gap-1 text-[11px] text-[#667085] tabular-nums" title="Subtasks">
                            <ListTree size={12} /> {task._count?.subtasks}
                        </div>
                    )}
                    {!isClone && onComments ? (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                onComments(task);
                            }}
                            onMouseDown={(e) => e.stopPropagation()}
                            onTouchStart={(e) => e.stopPropagation()}
                            onKeyDown={(e) => {
                                if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
                            }}
                            title="View and add comments"
                            aria-label={`Comments for ${task.title}${(task._count?.comments || 0) > 0 ? `, ${task._count?.comments}` : ''}`}
                            className={`flex items-center gap-1 rounded-md px-1.5 py-0.5 -mx-1 text-[11px] tabular-nums transition-colors ${
                                task.hasUnansweredComment
                                    ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                                    : 'text-[#667085] hover:bg-slate-100 hover:text-slate-900'
                            }`}
                        >
                            <MessageSquare size={12} aria-hidden="true" />
                            {(task._count?.comments || 0) > 0 && (
                                <span>{task._count?.comments}</span>
                            )}
                        </button>
                    ) : (
                        (task._count?.comments || 0) > 0 && (
                            <div className="flex items-center gap-1 text-[11px] text-[#667085] tabular-nums">
                                <MessageSquare size={12} /> {task._count?.comments}
                            </div>
                        )
                    )}

                    <div className="flex items-center -space-x-1.5" onClick={(e) => e.stopPropagation()}>
                        {!isClone && onAssigneeChange ? (
                            <InlineAssigneeMenu
                                assignees={staffAssignees}
                                members={members}
                                loadMembers={loadMembers}
                                clientAssignees={task.clientAssignees}
                                clientMembers={clientMembers}
                                loadClientMembers={loadClientMembers}
                                taskTitle={task.title}
                                compact
                                disabled={!canAssign}
                                onChange={(nextIds, nextAssignees) => onAssigneeChange(task.id, nextIds, nextAssignees)}
                                onClientAssigneesChange={(nextClientIds, nextClientAssignees) =>
                                    onClientAssigneeChange?.(task.id, nextClientIds, nextClientAssignees)
                                }
                            />
                        ) : (
                            <>
                                {staffAssignees.slice(0, 2).map((a) => (
                                    <div
                                        key={a.id}
                                        title={`${a.firstName} ${a.lastName}`.trim()}
                                        className="w-6 h-6 rounded-full bg-[#111827] text-white flex items-center justify-center text-[10px] font-medium border-2 border-white uppercase"
                                    >
                                        {a.firstName?.[0] || '?'}
                                    </div>
                                ))}
                                {staffAssignees.length === 0 && (task.clientAssignees?.length || 0) === 0 && (
                                    <div className="w-6 h-6 rounded-full bg-[#f2f4f7] text-[#98a2b3] flex items-center justify-center border-2 border-white">
                                        <Users size={12} />
                                    </div>
                                )}
                                {task.clientAssignees?.map((ca) => {
                                    const name = ca.clientTeamMember?.name || 'Client member';
                                    return (
                                        <div
                                            key={ca.clientTeamMemberId}
                                            title={`Client: ${name}`}
                                            className="w-6 h-6 rounded-full bg-[#1d4ed8] text-white flex items-center justify-center text-[10px] font-medium border-2 border-white uppercase"
                                        >
                                            {clientInitials(name)}
                                        </div>
                                    );
                                })}
                            </>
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
    onComments?: (task: KanbanTask) => void;
    onTypeChange?: (taskId: string, nextType: string) => void;
    moveOptions?: KanbanMoveOption[];
    onMove?: (taskId: string, status: string) => void;
    members?: TaskRowMemberOption[];
    loadMembers?: () => Promise<TaskRowMemberOption[]>;
    clientMembers?: TaskRowClientMemberOption[];
    loadClientMembers?: () => Promise<TaskRowClientMemberOption[]>;
    canAssign?: boolean;
    onAssigneeChange?: (taskId: string, nextIds: string[], nextAssignees: TaskRowAssignee[]) => void;
    onClientAssigneeChange?: (
        taskId: string,
        nextClientIds: string[],
        nextClientAssignees: TaskRowClientAssignee[]
    ) => void;
    isNew?: boolean;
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
    onComments,
    onTypeChange,
    moveOptions,
    onMove,
    members,
    loadMembers,
    clientMembers,
    loadClientMembers,
    canAssign = false,
    onAssigneeChange,
    onClientAssigneeChange,
    isNew = false,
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
                            isNew={isNew}
                            onSelect={onSelect}
                            onMenuToggle={onMenuToggle}
                            onQuickLog={onQuickLog}
                            onComments={onComments}
                            onTypeChange={onTypeChange}
                            moveOptions={moveOptions}
                            onMove={onMove}
                            members={members}
                            loadMembers={loadMembers}
                            clientMembers={clientMembers}
                            loadClientMembers={loadClientMembers}
                            canAssign={canAssign}
                            onAssigneeChange={onAssigneeChange}
                            onClientAssigneeChange={onClientAssigneeChange}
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
        <span className="kanban-count is-live bg-white/90 text-[#334155] text-[11px] px-2 py-0.5 rounded-md font-semibold tabular-nums shadow-[0_2px_6px_-2px_rgba(15,23,42,0.08)]">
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
