'use client';

import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useParams } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import {
    Plus, ChevronDown, ChevronRight, MoreVertical,
    Calendar, Target, Play, CheckCircle2,
    Bug, Bookmark, Layout, CheckSquare, Layers, Trash2, ListTree, Settings, Check
} from 'lucide-react';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import SprintEditModal from '@/components/projects/SprintEditModal';
import { useProjectEvents } from '@/hooks/useProjectEvents';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { projectStatusesApi } from '@/lib/api/project-statuses';

import dynamic from 'next/dynamic';
import { formatDate } from '@/lib/format';

const LEGACY_STATUS_OPTIONS = [
    { value: 'todo', label: 'To Do' },
    { value: 'in-progress', label: 'In Progress' },
    { value: 'review', label: 'Review' },
    { value: 'done', label: 'Done' },
];

interface Member {
    userId: string;
    firstName: string;
    lastName: string;
}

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
    sprintId: string | null;
    epic?: { title: string };
    assignee?: { firstName: string, lastName: string };
    assignees?: { user?: { id: string, firstName?: string, lastName?: string } | null }[];
    _count?: { subtasks: number, comments: number, documents: number };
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
    const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
    const [creatingIn, setCreatingIn] = useState<string | null>(null);
    const [newTaskTitle, setNewTaskTitle] = useState('');
    const [isSprintModalOpen, setIsSprintModalOpen] = useState(false);
    const [selectedSprint, setSelectedSprint] = useState<Sprint | null>(null);
    const [members, setMembers] = useState<Member[]>([]);
    const [statusOptions, setStatusOptions] = useState(LEGACY_STATUS_OPTIONS);
    const toast = useToast();
    const { can } = useProjectPermissions(project);
    const canCreateTasks = can('tasks', 'create');
    const canEditTasks = can('tasks', 'edit');
    const canDeleteTasks = can('tasks', 'delete');

    // Project workflow statuses (fallback: legacy 4) for inline status change.
    useEffect(() => {
        if (!projectId) return;
        let cancelled = false;
        projectStatusesApi.list(projectId as string)
            .then((list) => {
                if (cancelled || !Array.isArray(list) || list.length === 0) return;
                setStatusOptions(list.map((s) => ({ value: s.key, label: s.name })));
            })
            .catch(() => { /* legacy fallback stays */ });
        return () => { cancelled = true; };
    }, [projectId]);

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

            const sprintsData = (Array.isArray(sprintsRes.data) ? sprintsRes.data : []).map((s: any) => ({
                ...s,
                tasks: allTasks.filter((t: any) => t.sprintId === s.id)
            }));

            setSprints(sprintsData);
            setBacklogTasks(allTasks.filter((t: any) => !t.sprintId));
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
    });

    const onDragEnd = async (result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination) return;
        if (source.droppableId === destination.droppableId && source.index === destination.index) return;
        if (!can('tasks', 'edit')) {
            toast.error('You do not have permission to move tasks in this project');
            return;
        }

        const newSprintId = destination.droppableId === 'backlog' ? null : destination.droppableId;

        try {
            await api.put(`/tasks/${draggableId}`, { sprintId: newSprintId });
            fetchData();
        } catch (error) {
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

    const openTaskDetail = (taskId: string) => {
        setSelectedTask(taskId);
        setIsTaskModalOpen(true);
    };

    // Inline row actions (status / assignee) - one task field at a time.
    const updateTaskField = async (taskId: string, payload: Record<string, unknown>) => {
        if (!canEditTasks) {
            toast.error('You do not have permission to edit tasks in this project');
            return;
        }
        try {
            await api.put(`/tasks/${taskId}`, payload);
            fetchData();
        } catch (error: any) {
            toast.error(error.response?.data?.message || 'Failed to update task');
        }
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
                    status: 'todo'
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

    if (loading) return <div className="p-8 text-center text-gray-500 font-bold uppercase tracking-widest text-xs animate-pulse">Loading Backlog...</div>;

    const loadedTaskCount = sprints.reduce((total, sprint) => total + sprint.tasks.length, 0) + backlogTasks.length;

    return (
        <div className="space-y-8">
            <div className="flex justify-between items-center mb-6">
                <div>
                    <h2 className="text-xl font-black text-gray-900 tracking-tight">Backlog</h2>
                    <p className="text-xs font-bold text-gray-500 uppercase tracking-widest">Plan your sprints and manage your backlog</p>
                </div>
                {canCreateTasks && (
                    <button
                        onClick={createSprint}
                        className="flex items-center gap-2 bg-gray-900 text-white px-4 py-2 rounded text-[10px] font-black uppercase tracking-widest hover:bg-gray-800 transition-all"
                    >
                        <Plus size={14} /> Create Sprint
                    </button>
                )}
            </div>

            {taskTotal > loadedTaskCount && (
                <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-[10px] font-bold uppercase tracking-widest text-amber-800">
                    Showing first {loadedTaskCount} of {taskTotal} tasks (backend limit 1000). Older tasks stay available on the Tasks board.
                </div>
            )}

            <DragDropContext onDragEnd={onDragEnd}>
                <div className="space-y-6">
                    {/* Sprints */}
                    {sprints.map(sprint => (
                        <div key={sprint.id} className="ent-card overflow-hidden">
                            <div className="bg-gray-50/80 p-3 sm:p-4 flex flex-wrap justify-between items-center gap-2 border-b border-gray-100">
                                <div className="flex items-center gap-2 sm:gap-3 min-w-0 flex-wrap">
                                    <ChevronDown size={16} className="text-gray-400 shrink-0" />
                                    <h3 className="text-sm font-black text-gray-900 uppercase tracking-wide truncate max-w-[45vw] sm:max-w-none">{sprint.name}</h3>
                                    <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest px-2 py-0.5 bg-gray-100 rounded whitespace-nowrap">
                                        {sprint.tasks.length} Issues
                                    </span>
                                    {sprint.status === 'active' && (
                                        <span className="text-[9px] font-black bg-emerald-100 text-emerald-700 px-2 py-0.5 rounded uppercase tracking-widest">Active</span>
                                    )}
                                </div>
                                <div className="flex items-center gap-2 sm:gap-4 shrink-0 ml-auto">
                                    {canEditTasks && (
                                        <button
                                            onClick={() => updateSprintStatus(sprint.id, sprint.status === 'active' ? 'completed' : 'active')}
                                            className={`text-[10px] font-black uppercase tracking-widest px-3 py-1 rounded transition-all flex items-center gap-2 ${sprint.status === 'active' ? 'bg-amber-100 text-amber-700 hover:bg-amber-200' : 'bg-emerald-100 text-emerald-700 hover:bg-emerald-200'}`}
                                        >
                                            {sprint.status === 'active' ? <CheckCircle2 size={12} /> : <Play size={12} />}
                                            {sprint.status === 'active' ? 'Complete' : 'Start'}
                                        </button>
                                    )}
                                    {canEditTasks && (
                                        <button
                                            onClick={() => {
                                                setSelectedSprint(sprint);
                                                setIsSprintModalOpen(true);
                                            }}
                                            className="text-gray-400 hover:text-indigo-600 p-1"
                                            title="Edit Sprint Settings"
                                        >
                                            <Settings size={16} />
                                        </button>
                                    )}
                                    {canDeleteTasks && (
                                        <button
                                            onClick={() => deleteSprint(sprint.id)}
                                            className="text-gray-400 hover:text-rose-600 p-1"
                                            title="Delete Sprint"
                                        >
                                            <Trash2 size={16} />
                                        </button>
                                    )}
                                </div>
                            </div>

                            {/* Sprint Meta Info (Optional) */}
                            {(sprint.goal || sprint.startDate) && (
                                <div className="px-4 py-2 bg-gray-50/50 border-b border-gray-100 flex gap-4 text-[10px] text-gray-500 font-bold uppercase tracking-wide">
                                    {sprint.startDate && sprint.endDate && (
                                        <span className="flex items-center gap-1">
                                            <Calendar size={10} />
                                            {formatDate(sprint.startDate)} - {formatDate(sprint.endDate)}
                                        </span>
                                    )}
                                    {sprint.goal && (
                                        <span className="flex items-center gap-1 truncate max-w-md" title={sprint.goal}>
                                            <Target size={10} /> {sprint.goal}
                                        </span>
                                    )}
                                </div>
                            )}

                            <Droppable droppableId={sprint.id}>
                                {(provided) => (
                                    <div
                                        ref={provided.innerRef}
                                        {...provided.droppableProps}
                                        className="min-h-[40px] divide-y divide-gray-50"
                                    >
                                        {sprint.tasks.map((task, index) => (
                                            <TaskItem
                                                key={task.id}
                                                task={task}
                                                index={index}
                                                onClick={() => openTaskDetail(task.id)}
                                                statusOptions={statusOptions}
                                                members={members}
                                                canEdit={canEditTasks}
                                                onUpdate={updateTaskField}
                                            />
                                        ))}
                                        {sprint.tasks.length === 0 && (
                                            <p className="p-4 text-center text-[10px] font-bold text-gray-400 uppercase tracking-widest italic">Plan your sprint by dragging issues here</p>
                                        )}
                                        {provided.placeholder}
                                    </div>
                                )}
                            </Droppable>
                            <div className="p-2 border-t border-gray-50 bg-gray-50/10">
                                {creatingIn === sprint.id ? (
                                    <input
                                        autoFocus
                                        value={newTaskTitle}
                                        onChange={(e) => setNewTaskTitle(e.target.value)}
                                        onKeyDown={(e) => handleQuickCreate(e, sprint.id)}
                                        placeholder="What needs to be done?"
                                        className="w-full text-[12px] font-bold text-gray-900 border border-indigo-200 rounded px-3 py-2 focus:ring-2 focus:ring-indigo-100 focus:outline-none shadow-sm"
                                    />
                                ) : canCreateTasks ? (
                                    <button
                                        onClick={() => setCreatingIn(sprint.id)}
                                        className="w-full text-left px-3 py-2 text-[10px] font-bold text-gray-400 hover:text-gray-900 hover:bg-white rounded transition-all flex items-center gap-2"
                                    >
                                        <Plus size={14} /> Create Issue
                                    </button>
                                ) : null}
                            </div>
                        </div>
                    ))}

                    {/* Backlog Section */}
                    <div className="mt-12">
                        <div className="flex items-center gap-3 mb-4 px-2">
                            <Layers size={16} className="text-gray-400" />
                            <h3 className="text-sm font-black text-gray-900 uppercase tracking-widest">Backlog</h3>
                            <span className="text-[10px] font-bold text-gray-400 uppercase tracking-widest bg-gray-50 px-2 py-0.5 rounded border border-gray-100">
                                {backlogTasks.length} Issues
                            </span>
                        </div>

                        <div className="ent-card overflow-hidden">
                            <Droppable droppableId="backlog">
                                {(provided) => (
                                    <div
                                        ref={provided.innerRef}
                                        {...provided.droppableProps}
                                        className="min-h-[100px] divide-y divide-gray-50"
                                    >
                                        {backlogTasks.map((task, index) => (
                                            <TaskItem
                                                key={task.id}
                                                task={task}
                                                index={index}
                                                onClick={() => openTaskDetail(task.id)}
                                                statusOptions={statusOptions}
                                                members={members}
                                                canEdit={canEditTasks}
                                                onUpdate={updateTaskField}
                                            />
                                        ))}
                                        {backlogTasks.length === 0 && (
                                            <p className="p-8 text-center text-[10px] font-bold text-gray-400 uppercase tracking-widest italic">Your backlog is clear! 🎉</p>
                                        )}
                                        {provided.placeholder}
                                    </div>
                                )}
                            </Droppable>
                            <div className="p-2 border-t border-gray-50 bg-gray-50/10">
                                {creatingIn === 'backlog' ? (
                                    <input
                                        autoFocus
                                        value={newTaskTitle}
                                        onChange={(e) => setNewTaskTitle(e.target.value)}
                                        onKeyDown={(e) => handleQuickCreate(e, null)}
                                        placeholder="What needs to be done?"
                                        className="w-full text-[12px] font-bold text-gray-900 border border-indigo-200 rounded px-3 py-2 focus:ring-2 focus:ring-indigo-100 focus:outline-none shadow-sm"
                                    />
                                ) : canCreateTasks ? (
                                    <button
                                        onClick={() => setCreatingIn('backlog')}
                                        className="w-full text-left px-3 py-2 text-[10px] font-bold text-gray-400 hover:text-gray-900 hover:bg-white rounded transition-all flex items-center gap-2"
                                    >
                                        <Plus size={14} /> Create Issue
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
                    canUpdate={can('tasks', 'edit')}
                    canCreate={can('tasks', 'create')}
                    onClose={() => {
                        setIsTaskModalOpen(false);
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

function TaskItem({ task, index, onClick, statusOptions, members, canEdit, onUpdate }: {
    task: Task,
    index: number,
    onClick: () => void,
    statusOptions: { value: string; label: string }[],
    members: Member[],
    canEdit: boolean,
    onUpdate: (taskId: string, payload: Record<string, unknown>) => void,
}) {
    const currentAssignee = task.assignees?.find((a) => a.user?.id)?.user;
    const assigneeName = currentAssignee
        ? `${currentAssignee.firstName || ''} ${currentAssignee.lastName || ''}`.trim()
        : task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}`.trim() : '';
    const assigneeInitials = assigneeName
        ? assigneeName.split(/\s+/).map((part) => part[0]).slice(0, 2).join('').toUpperCase()
        : '?';
    const statusLabel = statusOptions.find((option) => option.value === task.status)?.label || task.status;
    return (
        <Draggable draggableId={task.id} index={index}>
            {(provided, snapshot) => (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    onClick={onClick}
                    className={`
                        flex items-center gap-4 px-4 py-3 border-b border-gray-50 hover:bg-gray-50/50 transition-colors cursor-pointer
                        ${snapshot.isDragging ? 'bg-white shadow-xl ring-1 ring-gray-900/5 rotate-1' : ''}
                    `}
                >
                    <div className="flex items-center gap-2 flex-1 min-w-0">
                        {/* Type Icon */}
                        <div className="flex-shrink-0">
                            {task.type === 'bug' ? <Bug size={14} className="text-rose-500" /> :
                                task.type === 'story' ? <Bookmark size={14} className="text-emerald-500" /> :
                                    task.type === 'epic' ? <Layout size={14} className="text-purple-600" /> :
                                        <CheckSquare size={14} className="text-blue-500" />}
                        </div>

                        <div className="flex flex-col min-w-0">
                            <div className="flex items-center gap-2">
                                <span className="text-[10px] font-black text-gray-400 uppercase tracking-widest select-none">APP-{index + 100}</span>
                                <h4 className="text-[12px] font-bold text-gray-900 truncate">{task.title}</h4>
                            </div>
                            {task.epic && (
                                <span className="text-[8px] font-black uppercase tracking-widest text-purple-600">
                                    {task.epic.title}
                                </span>
                            )}
                        </div>
                    </div>

                    <div className="flex items-center gap-6 flex-shrink-0">
                        {/* Status - inline change (edit permission) */}
                        <RowMenu
                            ariaLabel={`Change status of ${task.title}`}
                            disabled={!canEdit}
                            trigger={<StatusPill status={task.status} label={statusLabel} />}
                        >
                            {(close) => statusOptions.map((option) => (
                                <MenuItem
                                    key={option.value}
                                    active={option.value === task.status}
                                    onClick={() => { onUpdate(task.id, { status: option.value }); close(); }}
                                >
                                    {option.label}
                                </MenuItem>
                            ))}
                        </RowMenu>

                        {/* Story Points */}
                        {task.storyPoints > 0 && (
                            <div className="w-5 h-5 flex items-center justify-center bg-gray-100 text-gray-600 rounded text-[9px] font-black">
                                {task.storyPoints}
                            </div>
                        )}

                        {/* Assignee - inline assign, hover par poora naam */}
                        <RowMenu
                            ariaLabel={`Assign ${task.title}`}
                            disabled={!canEdit}
                            trigger={(
                                <span
                                    title={assigneeName || 'Unassigned'}
                                    className={`w-6 h-6 rounded text-white flex items-center justify-center text-[9px] font-black uppercase border-2 border-white shadow-sm ${assigneeName ? 'bg-gray-900' : 'bg-gray-300'}`}
                                >
                                    {assigneeInitials}
                                </span>
                            )}
                        >
                            {(close) => (
                                <>
                                    {assigneeName && (
                                        <MenuItem onClick={() => { onUpdate(task.id, { assigneeIds: [] }); close(); }}>
                                            Unassign
                                        </MenuItem>
                                    )}
                                    {members.map((member) => (
                                        <MenuItem
                                            key={member.userId}
                                            active={member.userId === currentAssignee?.id}
                                            onClick={() => { onUpdate(task.id, { assigneeIds: [member.userId] }); close(); }}
                                        >
                                            {member.firstName} {member.lastName}
                                        </MenuItem>
                                    ))}
                                    {members.length === 0 && (
                                        <p className="px-3 py-2 text-[10px] font-bold text-gray-400">No project members</p>
                                    )}
                                </>
                            )}
                        </RowMenu>

                        {/* Subtasks */}
                        {(task._count?.subtasks || 0) > 0 && (
                            <div className="flex items-center gap-1 text-[9px] font-bold text-gray-400" title="Subtasks">
                                <ListTree size={12} /> {task._count?.subtasks}
                            </div>
                        )}
                    </div>
                </div>
            )}
        </Draggable>
    );
}

const STATUS_PILL_STYLES: Record<string, string> = {
    'todo': 'bg-gray-50 text-gray-500 border-gray-100',
    'in-progress': 'bg-blue-50 text-blue-700 border-blue-100',
    'review': 'bg-purple-50 text-purple-700 border-purple-100',
    'done': 'bg-emerald-50 text-emerald-700 border-emerald-100',
};

function StatusPill({ status, label }: { status: string; label: string }) {
    return (
        <span className={`px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-widest border ${STATUS_PILL_STYLES[status] || 'bg-gray-50 text-gray-500 border-gray-100'}`}>
            {label}
        </span>
    );
}

/** Small accessible popover menu for inline row actions (Escape/outside click closes). */
function RowMenu({ ariaLabel, trigger, children, disabled = false }: {
    ariaLabel: string;
    trigger: React.ReactNode;
    children: (close: () => void) => React.ReactNode;
    disabled?: boolean;
}) {
    const [open, setOpen] = useState(false);
    const [menuStyle, setMenuStyle] = useState<React.CSSProperties>({});
    const anchorRef = useRef<HTMLDivElement>(null);
    const menuRef = useRef<HTMLDivElement>(null);
    const triggerRef = useRef<HTMLButtonElement>(null);

    // Menu body me portal hota hai (parent ke overflow-hidden se clip na ho),
    // isliye position trigger rect se calculate karke fixed lagti hai.
    const toggle = () => {
        if (!open && triggerRef.current) {
            const rect = triggerRef.current.getBoundingClientRect();
            const width = 192;
            const spaceBelow = window.innerHeight - rect.bottom;
            const openUp = spaceBelow < 260 && rect.top > spaceBelow;
            const left = Math.max(8, Math.min(rect.right - width, window.innerWidth - width - 8));
            setMenuStyle(openUp
                ? { position: 'fixed', left, width, bottom: window.innerHeight - rect.top + 4, maxHeight: Math.min(260, Math.max(60, rect.top - 12)), zIndex: 60 }
                : { position: 'fixed', left, width, top: rect.bottom + 4, maxHeight: Math.max(120, Math.min(260, spaceBelow - 12)), zIndex: 60 });
        }
        setOpen((value) => !value);
    };

    useEffect(() => {
        if (!open) return;
        const handlePointer = (event: MouseEvent) => {
            const target = event.target as Node;
            if (anchorRef.current?.contains(target) || menuRef.current?.contains(target)) return;
            setOpen(false);
        };
        const handleKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('mousedown', handlePointer);
        document.addEventListener('keydown', handleKey);
        return () => {
            document.removeEventListener('mousedown', handlePointer);
            document.removeEventListener('keydown', handleKey);
        };
    }, [open]);

    if (disabled) return <span>{trigger}</span>;

    return (
        <div ref={anchorRef} className="relative" onClick={(event) => event.stopPropagation()}>
            <button
                ref={triggerRef}
                type="button"
                aria-haspopup="menu"
                aria-expanded={open}
                aria-label={ariaLabel}
                onClick={toggle}
                className="block"
            >
                {trigger}
            </button>
            {open && createPortal(
                <div
                    ref={menuRef}
                    role="menu"
                    style={menuStyle}
                    className="overflow-y-auto rounded-md border border-slate-200 bg-white py-1 shadow-xl"
                >
                    {children(() => setOpen(false))}
                </div>,
                document.body
            )}
        </div>
    );
}

function MenuItem({ onClick, active = false, children }: {
    onClick: () => void;
    active?: boolean;
    children: React.ReactNode;
}) {
    return (
        <button
            type="button"
            role="menuitem"
            onClick={onClick}
            className="flex w-full items-center gap-2 px-3 py-1.5 text-left text-[11px] font-bold text-slate-700 hover:bg-slate-50"
        >
            <span className="w-3 shrink-0">{active ? <Check size={12} className="text-emerald-600" /> : null}</span>
            <span className="truncate">{children}</span>
        </button>
    );
}
