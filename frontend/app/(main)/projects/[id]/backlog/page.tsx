'use client';

import React, { useState, useEffect, useCallback } from 'react';
import { useParams } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import {
    Plus, ChevronDown,
    Calendar, Target, Play, CheckCircle2,
    Bug, Bookmark, Layout, CheckSquare, Layers, Trash2, ListTree, Settings, Info,
} from 'lucide-react';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import SprintEditModal from '@/components/projects/SprintEditModal';
import { useProjectEvents } from '@/hooks/useProjectEvents';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { projectStatusesApi } from '@/lib/api/project-statuses';
import {
    InlineAssigneeMenu,
    InlinePriorityMenu,
    InlineQuickComment,
    InlineStatusMenu,
    LEGACY_TASK_STATUS_OPTIONS,
    extractTaskAssignees,
    formatShortTaskKey,
    type TaskRowAssignee,
    type TaskRowMemberOption,
    type TaskRowStatusOption,
} from '@/components/tasks/TaskRowControls';

import dynamic from 'next/dynamic';
import { formatDate } from '@/lib/format';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const TaskDrawer = dynamic(() => import('@/components/tasks/TaskDrawer'), {
  ssr: false,
  loading: () => (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/20">
      <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-primary-600" role="status" aria-label="Loading" />
    </div>
  ),
});

interface Task {
    id: string;
    title: string;
    type: string;
    priority: string;
    status: string;
    storyPoints: number;
    position?: number;
    sprintId: string | null;
    epic?: { title: string };
    assignee?: { id?: string; firstName: string; lastName: string };
    assignees?: { user?: { id: string; firstName?: string; lastName?: string } | null }[];
    hasUnansweredComment?: boolean;
    _count?: { subtasks: number; comments: number; documents: number };
}

interface Sprint {
    id: string;
    name: string;
    goal: string | null;
    status: string; // future, active, completed
    startDate: string | null;
    endDate: string | null;
    tasks: Task[];
}

export default function BacklogPage() {
    const { id: projectId } = useParams();
    const [project, setProject] = useState<any>(null);
    const [sprints, setSprints] = useState<Sprint[]>([]);
    const [backlogTasks, setBacklogTasks] = useState<Task[]>([]);
    const [taskTotal, setTaskTotal] = useState(0);
    const [loading, setLoading] = useState(true);
    const [selectedTask, setSelectedTask] = useState<string | null>(null);
    const [drawerFocusComments, setDrawerFocusComments] = useState(false);
    const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
    const [creatingIn, setCreatingIn] = useState<string | null>(null);
    const [newTaskTitle, setNewTaskTitle] = useState('');
    const [isSprintModalOpen, setIsSprintModalOpen] = useState(false);
    const [selectedSprint, setSelectedSprint] = useState<Sprint | null>(null);
    const [members, setMembers] = useState<TaskRowMemberOption[]>([]);
    const [statusOptions, setStatusOptions] = useState<TaskRowStatusOption[]>(LEGACY_TASK_STATUS_OPTIONS);
    const [defaultStatusKey, setDefaultStatusKey] = useState<string>('todo');
    const toast = useToast();
    const { can } = useProjectPermissions(project);
    const canCreateTasks = can('tasks', 'create');
    const canEditTasks = can('tasks', 'edit');
    const canDeleteTasks = can('tasks', 'delete');

    const loadStatuses = useCallback(async () => {
        if (!projectId) return;
        try {
            const list = await projectStatusesApi.list(projectId as string);
            if (!Array.isArray(list) || list.length === 0) return;
            const sorted = [...list].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name));
            setStatusOptions(sorted.map((s) => ({ value: s.key, label: s.name, color: s.color })));
            const def =
                sorted.find((s) => s.isDefault)?.key ||
                sorted.find((s) => s.category === 'todo')?.key ||
                sorted[0]?.key ||
                'todo';
            setDefaultStatusKey(def);
        } catch {
            /* legacy fallback stays */
        }
    }, [projectId]);

    // Project workflow statuses (fallback: legacy 4) with custom hex colors.
    useEffect(() => {
        void loadStatuses();
    }, [loadStatuses]);

    const fetchData = useCallback(async () => {
        if (!projectId) return;

        try {
            setLoading(true);
            // limit=1000 = backend ka maximum (task.controller.ts caps at 1000).
            // Bina limit ke controller default 50 deta hai — tasks chupchap gayab ho jate the.
            const [sprintsRes, tasksRes, projectRes] = await Promise.all([
                api.get(`/projects/${projectId}/sprints`),
                api.get(`/tasks?projectId=${projectId}&limit=1000&page=1`),
                api.get(`/projects/${projectId}`)
            ]);

            const tasksPayload = tasksRes.data;
            const allTasks = Array.isArray(tasksPayload) ? tasksPayload : (tasksPayload?.tasks || []);
            // pagination.totalTasks batata hai server par *kitne* tasks hain (cap ke baad bhi).
            setTaskTotal(Number(tasksPayload?.pagination?.totalTasks ?? allTasks.length) || 0);
            setProject(projectRes.data);
            const projectMembers = Array.isArray(projectRes.data?.members) ? projectRes.data.members : [];
            setMembers(projectMembers
                .filter((m: any) => m?.employee?.userId)
                .map((m: any) => ({ userId: m.employee.userId, firstName: m.employee.firstName, lastName: m.employee.lastName })));

            const sortTasks = (list: Task[]) =>
                [...list].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

            const sprintsData = (Array.isArray(sprintsRes.data) ? sprintsRes.data : []).map((s: any) => ({
                ...s,
                tasks: sortTasks(allTasks.filter((t: any) => t.sprintId === s.id)),
            }));

            setSprints(sprintsData);
            setBacklogTasks(sortTasks(allTasks.filter((t: any) => !t.sprintId)));
        } catch (error: any) {
            console.error('Backlog load error:', error);
            toast.error(error.response?.data?.message || 'Failed to load backlog data');
        } finally {
            setLoading(false);
        }
    }, [projectId, toast]);

    useEffect(() => {
        if (projectId) fetchData();
    }, [projectId, fetchData]);

    useProjectEvents(projectId as string, {
        TASK_CREATED: (data) => {
            if (data.projectId === projectId) fetchData();
        },
        TASK_UPDATED: (data) => {
            if (data.projectId === projectId) fetchData();
        },
        TASK_DELETED: (data) => {
            if (data.projectId === projectId) fetchData();
        },
        SPRINT_CREATED: (data) => {
            if (data.projectId === projectId) fetchData();
        },
        SPRINT_UPDATED: (data) => {
            if (data.projectId === projectId) fetchData();
        },
        SPRINT_DELETED: (data) => {
            if (data.projectId === projectId) fetchData();
        },
        PROJECT_STATUSES_UPDATED: (data) => {
            if (data.projectId === projectId) void loadStatuses();
        },
    });

    const onDragEnd = async (result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination) return;
        if (source.droppableId === destination.droppableId && source.index === destination.index) return;
        if (!can('tasks', 'edit')) {
            toast.error('You do not have permission to move tasks in this project');
            return;
        }

        const getList = (droppableId: string) =>
            droppableId === 'backlog'
                ? backlogTasks
                : (sprints.find((s) => s.id === droppableId)?.tasks || []);

        const sourceList = [...getList(source.droppableId)];
        const destList = source.droppableId === destination.droppableId
            ? sourceList
            : [...getList(destination.droppableId)];

        const [moved] = sourceList.splice(source.index, 1);
        if (!moved) return;

        const newSprintId = destination.droppableId === 'backlog' ? null : destination.droppableId;
        const updatedMoved: Task = { ...moved, sprintId: newSprintId };
        destList.splice(destination.index, 0, updatedMoved);

        // Compute stable numeric position between neighbors (persists same-sprint reorder!).
        const prevPos = destList[destination.index - 1]?.position;
        const nextPos = destList[destination.index + 1]?.position;
        let newPosition: number;
        if (typeof prevPos === 'number' && typeof nextPos === 'number' && prevPos !== nextPos) {
            newPosition = (prevPos + nextPos) / 2;
        } else if (typeof prevPos === 'number') {
            newPosition = prevPos + 1024;
        } else if (typeof nextPos === 'number') {
            newPosition = nextPos - 1024;
        } else {
            newPosition = destination.index * 1024;
        }
        updatedMoved.position = newPosition;

        // Optimistic update without full-page loading flash.
        const prevSprints = sprints;
        const prevBacklog = backlogTasks;
        if (source.droppableId === destination.droppableId) {
            if (source.droppableId === 'backlog') {
                setBacklogTasks(destList);
            } else {
                setSprints((curr) => curr.map((s) => s.id === source.droppableId ? { ...s, tasks: destList } : s));
            }
        } else {
            if (source.droppableId === 'backlog') {
                setBacklogTasks(sourceList);
            } else {
                setSprints((curr) => curr.map((s) => s.id === source.droppableId ? { ...s, tasks: sourceList } : s));
            }
            if (destination.droppableId === 'backlog') {
                setBacklogTasks(destList);
            } else {
                setSprints((curr) => curr.map((s) => s.id === destination.droppableId ? { ...s, tasks: destList } : s));
            }
        }

        try {
            await api.put(`/tasks/${draggableId}`, { sprintId: newSprintId, position: newPosition });
        } catch {
            setSprints(prevSprints);
            setBacklogTasks(prevBacklog);
            toast.error('Failed to move task');
        }
    };

    const createSprint = async () => {
        if (!can('tasks', 'create')) {
            toast.error('You do not have permission to create sprints in this project');
            return;
        }
        try {
            const name = `Sprint ${sprints.length + 1}`;
            await api.post(`/projects/${projectId}/sprints`, { name });
            toast.success('Sprint created');
            fetchData();
        } catch (error) {
            toast.error('Failed to create sprint');
        }
    };

    const deleteSprint = async (sprintId: string) => {
        if (!can('tasks', 'delete')) {
            toast.error('You do not have permission to delete sprints in this project');
            return;
        }
        if (!confirm('Are you sure you want to delete this sprint? Tasks will be moved to backlog.')) return;
        try {
            await api.delete(`/projects/sprints/${sprintId}`);
            toast.success('Sprint deleted');
            fetchData();
        } catch (error) {
            toast.error('Failed to delete sprint');
        }
    };

    const updateSprintStatus = async (sprintId: string, status: string) => {
        if (!can('tasks', 'edit')) {
            toast.error('You do not have permission to change sprint status in this project');
            return;
        }
        try {
            await api.put(`/projects/sprints/${sprintId}`, { status });
            toast.success(`Sprint ${status}`);
            fetchData();
        } catch (error) {
            toast.error('Failed to update sprint status');
        }
    };

    const openTaskDetail = (taskId: string, opts?: { focusComments?: boolean }) => {
        setSelectedTask(taskId);
        setDrawerFocusComments(Boolean(opts?.focusComments));
        setIsTaskModalOpen(true);
    };

    // Optimistic inline row update (no full-page loading flash).
    const updateTaskField = async (
        taskId: string,
        payload: { status?: string; priority?: string; assigneeIds?: string[] },
        optimisticAssignees?: TaskRowAssignee[]
    ) => {
        if (!canEditTasks) {
            toast.error('You do not have permission to edit tasks in this project');
            return;
        }
        const patchTask = (t: Task): Task => {
            if (t.id !== taskId) return t;
            const next: Task = { ...t };
            if (payload.status !== undefined) next.status = payload.status;
            if (payload.priority !== undefined) next.priority = payload.priority;
            if (optimisticAssignees !== undefined) {
                next.assignees = optimisticAssignees.map((a) => ({ user: a }));
                next.assignee = optimisticAssignees[0];
            }
            return next;
        };
        const prevSprints = sprints;
        const prevBacklog = backlogTasks;
        setSprints((curr) => curr.map((s) => ({ ...s, tasks: s.tasks.map(patchTask) })));
        setBacklogTasks((curr) => curr.map(patchTask));
        try {
            await api.put(`/tasks/${taskId}`, payload);
        } catch (error: any) {
            setSprints(prevSprints);
            setBacklogTasks(prevBacklog);
            toast.error(error.response?.data?.message || error.response?.data?.error || 'Failed to update task');
        }
    };

    const bumpCommentCount = (taskId: string) => {
        const bump = (t: Task): Task =>
            t.id === taskId
                ? {
                    ...t,
                    _count: {
                        subtasks: t._count?.subtasks ?? 0,
                        documents: t._count?.documents ?? 0,
                        comments: (t._count?.comments ?? 0) + 1,
                    },
                }
                : t;
        setSprints((curr) => curr.map((s) => ({ ...s, tasks: s.tasks.map(bump) })));
        setBacklogTasks((curr) => curr.map(bump));
    };

    const handleQuickCreate = async (e: React.KeyboardEvent, sprintId: string | null) => {
        if (e.key === 'Enter' && newTaskTitle.trim()) {
            if (!can('tasks', 'create')) {
                toast.error('You do not have permission to create tasks in this project');
                return;
            }
            try {
                await api.post('/tasks', {
                    projectId,
                    title: newTaskTitle,
                    sprintId,
                    type: 'task',
                    status: defaultStatusKey
                });
                setNewTaskTitle('');
                setCreatingIn(null);
                fetchData();
                toast.success('Task created');
            } catch (error) {
                toast.error('Failed to create task');
            }
        }
        if (e.key === 'Escape') {
            setCreatingIn(null);
            setNewTaskTitle('');
        }
    };

    if (loading) return <div className="p-8 text-center text-slate-500 font-medium text-xs">Loading backlog...</div>;

    const loadedTaskCount = sprints.reduce((total, sprint) => total + sprint.tasks.length, 0) + backlogTasks.length;

    return (
        <div className="space-y-6 pb-12">
            <div className="flex flex-wrap justify-between items-center gap-3">
                <div>
                    <h2 className="text-lg font-semibold text-slate-900 tracking-tight">Sprint planning and backlog</h2>
                    <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                        <Info size={12} className="text-slate-400 shrink-0" aria-hidden="true" />
                        Tasks without a sprint appear in Backlog — drag them into a sprint to plan, or run daily work on Board.
                    </p>
                </div>
                {canCreateTasks && (
                    <button
                        type="button"
                        onClick={createSprint}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" /> Create sprint
                    </button>
                )}
            </div>

            {taskTotal > loadedTaskCount && (
                <div className="rounded-xl border border-amber-200/70 bg-amber-50/75 px-4 py-3 text-xs font-medium text-amber-800">
                    Showing first {loadedTaskCount} of {taskTotal} tasks (backend limit 1000). Older tasks stay available on the Tasks board.
                </div>
            )}

            <DragDropContext onDragEnd={onDragEnd}>
                <div className="space-y-5">
                    {/* Sprints */}
                    {sprints.map(sprint => (
                        <div key={sprint.id} className="ent-card overflow-hidden">
                            <div className="bg-slate-50/70 px-4 py-3 flex flex-wrap justify-between items-center gap-2 border-b border-slate-900/[0.06]">
                                <div className="flex items-center gap-2.5 min-w-0 flex-wrap">
                                    <ChevronDown size={16} className="text-slate-400 shrink-0" aria-hidden="true" />
                                    <h3 className="text-sm font-semibold text-slate-900 truncate max-w-[45vw] sm:max-w-none">{sprint.name}</h3>
                                    <span className="ent-badge ent-badge-neutral tabular-nums whitespace-nowrap">
                                        {sprint.tasks.length} {sprint.tasks.length === 1 ? 'issue' : 'issues'}
                                    </span>
                                    {sprint.status === 'active' && (
                                        <span className="ent-badge ent-badge-success">Active</span>
                                    )}
                                </div>
                                <div className="flex items-center gap-2 shrink-0 ml-auto">
                                    {canEditTasks && (
                                        <button
                                            type="button"
                                            onClick={() => updateSprintStatus(sprint.id, sprint.status === 'active' ? 'completed' : 'active')}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition-colors inline-flex items-center gap-1.5 whitespace-nowrap ${sprint.status === 'active' ? 'bg-amber-50 text-amber-700 hover:bg-amber-100' : 'bg-emerald-50 text-emerald-700 hover:bg-emerald-100'}`}
                                        >
                                            {sprint.status === 'active' ? <CheckCircle2 size={12} aria-hidden="true" /> : <Play size={12} aria-hidden="true" />}
                                            {sprint.status === 'active' ? 'Complete' : 'Start'}
                                        </button>
                                    )}
                                    {canEditTasks && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setSelectedSprint(sprint);
                                                setIsSprintModalOpen(true);
                                            }}
                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                                            title="Edit sprint settings"
                                            aria-label={`Edit ${sprint.name}`}
                                        >
                                            <Settings size={15} aria-hidden="true" />
                                        </button>
                                    )}
                                    {canDeleteTasks && (
                                        <button
                                            type="button"
                                            onClick={() => deleteSprint(sprint.id)}
                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition-colors"
                                            title="Delete sprint"
                                            aria-label={`Delete ${sprint.name}`}
                                        >
                                            <Trash2 size={15} aria-hidden="true" />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Sprint Meta Info (Optional) */}
                            {(sprint.goal || sprint.startDate) && (
                                <div className="px-4 py-2 bg-slate-50/40 border-b border-slate-900/[0.05] flex flex-wrap gap-4 text-xs text-slate-500">
                                    {sprint.startDate && sprint.endDate && (
                                        <span className="flex items-center gap-1.5 tabular-nums">
                                            <Calendar size={12} aria-hidden="true" />
                                            {formatDate(sprint.startDate)} – {formatDate(sprint.endDate)}
                                        </span>
                                    )}
                                    {sprint.goal && (
                                        <span className="flex items-center gap-1.5 truncate max-w-md" title={sprint.goal}>
                                            <Target size={12} aria-hidden="true" /> {sprint.goal}
                                        </span>
                                    )}
                                </div>
                            )}

                            <Droppable droppableId={sprint.id}>
                                {(provided) => (
                                    <div
                                        ref={provided.innerRef}
                                        {...provided.droppableProps}
                                        className="min-h-[44px] divide-y divide-slate-900/[0.05]"
                                    >
                                        {sprint.tasks.map((task, index) => (
                                            <TaskItem
                                                key={task.id}
                                                task={task}
                                                index={index}
                                                onClick={() => openTaskDetail(task.id)}
                                                onOpenComments={() => openTaskDetail(task.id, { focusComments: true })}
                                                onCommentAdded={() => bumpCommentCount(task.id)}
                                                statusOptions={statusOptions}
                                                members={members}
                                                canEdit={canEditTasks}
                                                onUpdate={updateTaskField}
                                            />
                                        ))}
                                        {sprint.tasks.length === 0 && (
                                            <p className="p-5 text-center text-xs text-slate-400">Plan your sprint by dragging issues here</p>
                                        )}
                                        {provided.placeholder}
                                    </div>
                                )}
                            </Droppable>
                            <div className="p-2.5 border-t border-slate-900/[0.05] bg-slate-50/30">
                                {creatingIn === sprint.id ? (
                                    <input
                                        autoFocus
                                        value={newTaskTitle}
                                        onChange={(e) => setNewTaskTitle(e.target.value)}
                                        onKeyDown={(e) => handleQuickCreate(e, sprint.id)}
                                        placeholder="What needs to be done?"
                                        className="ent-input"
                                    />
                                ) : canCreateTasks ? (
                                    <button
                                        type="button"
                                        onClick={() => setCreatingIn(sprint.id)}
                                        className="w-full text-left px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-white/80 rounded-xl transition-colors flex items-center gap-2"
                                    >
                                        <Plus size={14} aria-hidden="true" /> Create issue
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    ))}

                    {/* Backlog Section */}
                    <div className="pt-4">
                        <div className="flex items-center gap-2.5 mb-3 px-1">
                            <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-600 inline-flex items-center justify-center">
                                <Layers size={14} aria-hidden="true" />
                            </span>
                            <h3 className="text-sm font-semibold text-slate-900">Backlog</h3>
                            <span className="ent-badge ent-badge-neutral tabular-nums">
                                {backlogTasks.length} {backlogTasks.length === 1 ? 'issue' : 'issues'}
                            </span>
                        </div>

                        <div className="ent-card overflow-hidden">
                            <Droppable droppableId="backlog">
                                {(provided) => (
                                    <div
                                        ref={provided.innerRef}
                                        {...provided.droppableProps}
                                        className="min-h-[100px] divide-y divide-slate-900/[0.05]"
                                    >
                                        {backlogTasks.map((task, index) => (
                                            <TaskItem
                                                key={task.id}
                                                task={task}
                                                index={index}
                                                onClick={() => openTaskDetail(task.id)}
                                                onOpenComments={() => openTaskDetail(task.id, { focusComments: true })}
                                                onCommentAdded={() => bumpCommentCount(task.id)}
                                                statusOptions={statusOptions}
                                                members={members}
                                                canEdit={canEditTasks}
                                                onUpdate={updateTaskField}
                                            />
                                        ))}
                                        {backlogTasks.length === 0 && (
                                            <p className="p-8 text-center text-xs text-slate-400">Your backlog is clear.</p>
                                        )}
                                        {provided.placeholder}
                                    </div>
                                )}
                            </Droppable>
                            <div className="p-2.5 border-t border-slate-900/[0.05] bg-slate-50/30">
                                {creatingIn === 'backlog' ? (
                                    <input
                                        autoFocus
                                        value={newTaskTitle}
                                        onChange={(e) => setNewTaskTitle(e.target.value)}
                                        onKeyDown={(e) => handleQuickCreate(e, null)}
                                        placeholder="What needs to be done?"
                                        className="ent-input"
                                    />
                                ) : canCreateTasks ? (
                                    <button
                                        type="button"
                                        onClick={() => setCreatingIn('backlog')}
                                        className="w-full text-left px-3 py-2 text-xs font-medium text-slate-500 hover:text-slate-900 hover:bg-white/80 rounded-xl transition-colors flex items-center gap-2"
                                    >
                                        <Plus size={14} aria-hidden="true" /> Create issue
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    </div>
                </div>
            </DragDropContext>

            {isTaskModalOpen && selectedTask && projectId && (
                <TaskDrawer
                    taskId={selectedTask}
                    projectId={projectId as string}
                    initialTab="comments"
                    focusActivity={drawerFocusComments}
                    canUpdate={can('tasks', 'edit')}
                    canCreate={can('tasks', 'create')}
                    onClose={() => {
                        setIsTaskModalOpen(false);
                        setDrawerFocusComments(false);
                        // Inline autosave ke baad ek hi refresh: band karte waqt.
                        fetchData();
                    }}
                    // Autosave refresh full backlog reload karta hai jo drawer unmount kar deta
                    // (loading early-return) — isliye close par refresh.
                    onUpdate={() => {}}
                />
            )}

            {isSprintModalOpen && selectedSprint && (
                <SprintEditModal
                    isOpen={isSprintModalOpen}
                    onClose={() => setIsSprintModalOpen(false)}
                    sprint={selectedSprint}
                    onUpdate={() => {
                        fetchData();
                        setIsSprintModalOpen(false);
                    }}
                />
            )}
        </div>
    );
}

function TaskItem({ task, index, onClick, onOpenComments, onCommentAdded, statusOptions, members, canEdit, onUpdate }: {
    task: Task;
    index: number;
    onClick: () => void;
    onOpenComments: () => void;
    onCommentAdded: () => void;
    statusOptions: TaskRowStatusOption[];
    members: TaskRowMemberOption[];
    canEdit: boolean;
    onUpdate: (
        taskId: string,
        payload: { status?: string; priority?: string; assigneeIds?: string[] },
        optimisticAssignees?: TaskRowAssignee[]
    ) => void;
}) {
    const rowAssignees = extractTaskAssignees(task);
    const shortKey = formatShortTaskKey(task.id);
    return (
        <Draggable draggableId={task.id} index={index}>
            {(provided, snapshot) => (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    onClick={onClick}
                    className={`
                        flex flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-3 hover:bg-white/75 transition-colors cursor-pointer
                        ${snapshot.isDragging ? 'bg-white shadow-xl ring-1 ring-slate-900/10 rounded-xl' : ''}
                    `}
                >
                    <div className="flex items-center gap-2.5 flex-1 min-w-[200px]">
                        {/* Type Icon */}
                        <div className="flex-shrink-0">
                            {task.type === 'bug' ? <Bug size={14} className="text-rose-500" aria-hidden="true" /> :
                                task.type === 'story' ? <Bookmark size={14} className="text-emerald-500" aria-hidden="true" /> :
                                    task.type === 'epic' ? <Layout size={14} className="text-violet-600" aria-hidden="true" /> :
                                        <CheckSquare size={14} className="text-sky-600" aria-hidden="true" />}
                        </div>

                        <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-2 min-w-0">
                                <span className="text-[11px] font-mono font-medium text-slate-400 select-none shrink-0">{shortKey}</span>
                                <h4 className="text-[13px] font-medium text-slate-900 truncate">{task.title}</h4>
                            </div>
                            {task.epic && (
                                <span className="text-[11px] font-medium text-violet-700 truncate">
                                    {task.epic.title}
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center gap-2 sm:gap-3 flex-shrink-0 ml-auto">
                        {/* Status */}
                        <InlineStatusMenu
                            status={task.status}
                            options={statusOptions}
                            taskTitle={task.title}
                            disabled={!canEdit}
                            onChange={(nextStatus) => onUpdate(task.id, { status: nextStatus })}
                        />

                        {/* Priority */}
                        <InlinePriorityMenu
                            priority={task.priority}
                            taskTitle={task.title}
                            disabled={!canEdit}
                            onChange={(nextPriority) => onUpdate(task.id, { priority: nextPriority })}
                        />

                        {/* Comments */}
                        <InlineQuickComment
                            taskId={task.id}
                            taskTitle={task.title}
                            count={task._count?.comments ?? 0}
                            hasUnanswered={Boolean(task.hasUnansweredComment)}
                            onCommentAdded={onCommentAdded}
                            onOpenFullThread={onOpenComments}
                        />

                        {/* Story Points */}
                        {task.storyPoints > 0 && (
                            <div className="w-6 h-6 flex items-center justify-center bg-slate-100 text-slate-700 rounded-full text-[11px] font-medium tabular-nums" title="Story points">
                                {task.storyPoints}
                            </div>
                        )}

                        {/* Multi-Assignee */}
                        <InlineAssigneeMenu
                            assignees={rowAssignees}
                            members={members}
                            taskTitle={task.title}
                            compact
                            disabled={!canEdit}
                            onChange={(nextIds, nextAssignees) => onUpdate(task.id, { assigneeIds: nextIds }, nextAssignees)}
                        />

                        {/* Subtasks */}
                        {(task._count?.subtasks || 0) > 0 && (
                            <div className="flex items-center gap-1 text-[11px] font-medium text-slate-500 tabular-nums" title="Subtasks">
                                <ListTree size={12} aria-hidden="true" /> {task._count?.subtasks}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </Draggable>
    );
}
