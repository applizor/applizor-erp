'use client';

import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useParams } from 'next/navigation';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import {
    Plus, ChevronDown, ChevronRight, ChevronLeft,
    Calendar, Target, Play, CheckCircle2,
    Bug, Bookmark, Layout, CheckSquare, Layers, Trash2, ListTree,
    Settings, Info, Search, Loader2, RotateCcw,
} from 'lucide-react';
import { DragDropContext, Droppable, Draggable, DropResult } from '@hello-pangea/dnd';
import SprintEditModal from '@/components/projects/SprintEditModal';
import { useProjectEvents } from '@/hooks/useProjectEvents';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { projectStatusesApi } from '@/lib/api/project-statuses';
import { CustomSelect } from '@/components/ui/CustomSelect';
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
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-slate-900" role="status" aria-label="Loading" />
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

interface SprintRecord {
    id: string;
    name: string;
    goal: string | null;
    status: string; // future, active, completed
    startDate: string | null;
    endDate: string | null;
    _count?: { tasks: number };
}

interface SprintWithTasks extends SprintRecord {
    tasks: Task[];
    totalTasks: number;
}

const SPRINT_TASK_BATCH = 50;
const PAGE_SIZE_OPTIONS = [
    { label: '25 / page', value: '25' },
    { label: '50 / page', value: '50' },
    { label: '100 / page', value: '100' },
];

const sortTasksByPosition = (list: Task[]) =>
    [...list].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));

function buildPageNumbers(current: number, total: number): Array<number | 'ellipsis'> {
    if (total <= 7) {
        return Array.from({ length: total }, (_, i) => i + 1);
    }
    const pages: Array<number | 'ellipsis'> = [1];
    const start = Math.max(2, current - 1);
    const end = Math.min(total - 1, current + 1);
    if (start > 2) pages.push('ellipsis');
    for (let p = start; p <= end; p++) pages.push(p);
    if (end < total - 1) pages.push('ellipsis');
    pages.push(total);
    return pages;
}

export default function BacklogPage() {
    const { id: projectId } = useParams();
    const toast = useToast();

    const [project, setProject] = useState<any>(null);
    const [members, setMembers] = useState<TaskRowMemberOption[]>([]);
    const [statusOptions, setStatusOptions] = useState<TaskRowStatusOption[]>(LEGACY_TASK_STATUS_OPTIONS);
    const [defaultStatusKey, setDefaultStatusKey] = useState<string>('todo');

    // Sprints + lazy per-sprint task map
    const [sprintRecords, setSprintRecords] = useState<SprintRecord[]>([]);
    const [sprintTasksMap, setSprintTasksMap] = useState<Record<string, Task[]>>({});
    const [sprintLoadingMap, setSprintLoadingMap] = useState<Record<string, boolean>>({});
    const [expandedSprints, setExpandedSprints] = useState<Record<string, boolean>>({});
    const expandedSprintsRef = useRef<Record<string, boolean>>({});
    const [showCompletedSprints, setShowCompletedSprints] = useState(false);

    // Server-paginated Backlog (sprintId = none)
    const [backlogTasks, setBacklogTasks] = useState<Task[]>([]);
    const [backlogPage, setBacklogPage] = useState(1);
    const [backlogLimit, setBacklogLimit] = useState(25);
    const [backlogTotalTasks, setBacklogTotalTasks] = useState(0);
    const [backlogTotalPages, setBacklogTotalPages] = useState(1);
    const [backlogSearchInput, setBacklogSearchInput] = useState('');
    const [backlogSearch, setBacklogSearch] = useState('');
    const [backlogStatusFilter, setBacklogStatusFilter] = useState('all');
    const [backlogLoading, setBacklogLoading] = useState(false);

    // Initial page skeleton flag (never flashes on page turn or socket refresh)
    const [initialLoading, setInitialLoading] = useState(true);
    const initializedExpandedRef = useRef(false);
    const searchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const socketTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    // Modals / Drawers / Inline create
    const [selectedTask, setSelectedTask] = useState<string | null>(null);
    const [drawerFocusComments, setDrawerFocusComments] = useState(false);
    const [isTaskModalOpen, setIsTaskModalOpen] = useState(false);
    const [creatingIn, setCreatingIn] = useState<string | null>(null);
    const [newTaskTitle, setNewTaskTitle] = useState('');
    const [isSprintModalOpen, setIsSprintModalOpen] = useState(false);
    const [selectedSprint, setSelectedSprint] = useState<SprintWithTasks | null>(null);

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

    const loadProjectContext = useCallback(async () => {
        if (!projectId) return;
        try {
            const projectRes = await api.get(`/projects/${projectId}`);
            setProject(projectRes.data);
            const projectMembers = Array.isArray(projectRes.data?.members) ? projectRes.data.members : [];
            setMembers(
                projectMembers
                    .filter((m: any) => m?.employee?.userId)
                    .map((m: any) => ({
                        userId: m.employee.userId,
                        firstName: m.employee.firstName,
                        lastName: m.employee.lastName,
                    }))
            );
        } catch {
            /* project shell still renders via ProjectLayout */
        }
    }, [projectId]);

    const fetchSprintTasks = useCallback(async (sprintIds: string[], limit = SPRINT_TASK_BATCH) => {
        if (!projectId || sprintIds.length === 0) return;
        setSprintLoadingMap((prev) => {
            const next = { ...prev };
            sprintIds.forEach((id) => { next[id] = true; });
            return next;
        });
        try {
            const res = await api.get('/tasks', {
                params: {
                    projectId,
                    sprintId: sprintIds.join(','),
                    compact: '1',
                    sort: 'position',
                    page: 1,
                    limit: Math.min(limit * sprintIds.length, 500),
                },
            });
            const incoming: Task[] = Array.isArray(res.data?.tasks) ? res.data.tasks : [];
            const grouped: Record<string, Task[]> = {};
            sprintIds.forEach((id) => { grouped[id] = []; });
            for (const task of incoming) {
                if (task.sprintId && grouped[task.sprintId]) {
                    grouped[task.sprintId].push(task);
                }
            }
            Object.keys(grouped).forEach((sid) => {
                grouped[sid] = sortTasksByPosition(grouped[sid]);
            });
            setSprintTasksMap((prev) => ({ ...prev, ...grouped }));
        } catch (error: any) {
            toast.error(error?.response?.data?.message || 'Failed to load sprint tasks');
        } finally {
            setSprintLoadingMap((prev) => {
                const next = { ...prev };
                sprintIds.forEach((id) => { next[id] = false; });
                return next;
            });
        }
    }, [projectId, toast]);

    const loadSprintsAndExpandedTasks = useCallback(async () => {
        if (!projectId) return;
        try {
            const res = await api.get(`/projects/${projectId}/sprints`, { params: { limit: 100 } });
            const list: SprintRecord[] = Array.isArray(res.data) ? res.data : [];
            setSprintRecords(list);

            const nextExpanded = { ...expandedSprintsRef.current };
            if (!initializedExpandedRef.current) {
                initializedExpandedRef.current = true;
                const activeAndFuture = list.filter((s) => s.status !== 'completed');
                activeAndFuture.slice(0, 3).forEach((s) => {
                    nextExpanded[s.id] = true;
                });
            }
            expandedSprintsRef.current = nextExpanded;
            setExpandedSprints(nextExpanded);

            const expandedIds = list
                .filter((s) => nextExpanded[s.id] && (s._count?.tasks ?? 0) > 0)
                .map((s) => s.id);

            if (expandedIds.length > 0) {
                await fetchSprintTasks(expandedIds);
            }
        } catch (error: any) {
            toast.error(error?.response?.data?.message || 'Failed to load sprints');
        }
    }, [projectId, fetchSprintTasks, toast]);

    const fetchBacklogPage = useCallback(async () => {
        if (!projectId) return;
        setBacklogLoading(true);
        try {
            const res = await api.get('/tasks', {
                params: {
                    projectId,
                    sprintId: 'none',
                    compact: '1',
                    sort: 'position',
                    page: backlogPage,
                    limit: backlogLimit,
                    ...(backlogSearch.trim() ? { search: backlogSearch.trim() } : {}),
                    ...(backlogStatusFilter !== 'all' ? { status: backlogStatusFilter } : {}),
                },
            });
            const payload = res.data;
            const list: Task[] = Array.isArray(payload?.tasks)
                ? payload.tasks
                : (Array.isArray(payload) ? payload : []);
            const total = Number(payload?.pagination?.totalTasks ?? list.length) || 0;
            const pages = Math.max(1, Number(payload?.pagination?.totalPages ?? Math.ceil(total / backlogLimit)) || 1);

            setBacklogTasks(sortTasksByPosition(list));
            setBacklogTotalTasks(total);
            setBacklogTotalPages(pages);
            if (backlogPage > pages) {
                setBacklogPage(pages);
            }
        } catch (error: any) {
            toast.error(error?.response?.data?.message || 'Failed to load backlog tasks');
        } finally {
            setBacklogLoading(false);
        }
    }, [projectId, backlogPage, backlogLimit, backlogSearch, backlogStatusFilter, toast]);

    // Initial mount load (parallel lightweight fetches)
    useEffect(() => {
        if (!projectId) return;
        initializedExpandedRef.current = false;
        expandedSprintsRef.current = {};
        setExpandedSprints({});
        setSprintTasksMap({});
        let active = true;
        setInitialLoading(true);
        Promise.all([
            loadProjectContext(),
            loadStatuses(),
            loadSprintsAndExpandedTasks(),
            fetchBacklogPage(),
        ]).finally(() => {
            if (active) setInitialLoading(false);
        });
        return () => { active = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [projectId]);

    // Subsequent backlog pagination / search / status filter changes
    useEffect(() => {
        if (!projectId || initialLoading) return;
        void fetchBacklogPage();
    }, [projectId, backlogPage, backlogLimit, backlogSearch, backlogStatusFilter, fetchBacklogPage, initialLoading]);

    useEffect(() => () => {
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        if (socketTimerRef.current) clearTimeout(socketTimerRef.current);
    }, []);

    const refreshAllLight = useCallback(() => {
        void loadSprintsAndExpandedTasks();
        void fetchBacklogPage();
    }, [loadSprintsAndExpandedTasks, fetchBacklogPage]);

    const scheduleBackgroundRefresh = useCallback(() => {
        if (socketTimerRef.current) clearTimeout(socketTimerRef.current);
        socketTimerRef.current = setTimeout(() => {
            socketTimerRef.current = null;
            refreshAllLight();
        }, 650);
    }, [refreshAllLight]);

    useProjectEvents(projectId as string, {
        TASK_CREATED: (data) => { if (data.projectId === projectId) scheduleBackgroundRefresh(); },
        TASK_UPDATED: (data) => { if (data.projectId === projectId) scheduleBackgroundRefresh(); },
        TASK_DELETED: (data) => { if (data.projectId === projectId) scheduleBackgroundRefresh(); },
        SPRINT_CREATED: (data) => { if (data.projectId === projectId) scheduleBackgroundRefresh(); },
        SPRINT_UPDATED: (data) => { if (data.projectId === projectId) scheduleBackgroundRefresh(); },
        SPRINT_DELETED: (data) => { if (data.projectId === projectId) scheduleBackgroundRefresh(); },
        PROJECT_STATUSES_UPDATED: (data) => { if (data.projectId === projectId) void loadStatuses(); },
    });

    const toggleSprintExpanded = (sprint: SprintRecord) => {
        const nextOpen = !expandedSprintsRef.current[sprint.id];
        const nextExpanded = { ...expandedSprintsRef.current, [sprint.id]: nextOpen };
        expandedSprintsRef.current = nextExpanded;
        setExpandedSprints(nextExpanded);
        if (nextOpen && !sprintTasksMap[sprint.id] && (sprint._count?.tasks ?? 0) > 0) {
            void fetchSprintTasks([sprint.id]);
        }
    };

    const { openSprints, completedSprints } = useMemo(() => {
        const active: SprintWithTasks[] = [];
        const future: SprintWithTasks[] = [];
        const completed: SprintWithTasks[] = [];

        for (const sr of sprintRecords) {
            const loadedTasks = sprintTasksMap[sr.id] || [];
            const totalTasks = typeof sr._count?.tasks === 'number'
                ? Math.max(sr._count.tasks, loadedTasks.length)
                : loadedTasks.length;
            const enriched: SprintWithTasks = { ...sr, tasks: loadedTasks, totalTasks };
            if (sr.status === 'active') active.push(enriched);
            else if (sr.status === 'completed') completed.push(enriched);
            else future.push(enriched);
        }
        return {
            openSprints: [...active, ...future],
            completedSprints: completed,
        };
    }, [sprintRecords, sprintTasksMap]);

    const onDragEnd = async (result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination) return;
        if (source.droppableId === destination.droppableId && source.index === destination.index) return;
        if (!canEditTasks) {
            toast.error('You do not have permission to move tasks in this project');
            return;
        }

        const getList = (droppableId: string) =>
            droppableId === 'backlog'
                ? backlogTasks
                : (sprintTasksMap[droppableId] || []);

        const sourceList = [...getList(source.droppableId)];
        const destList = source.droppableId === destination.droppableId
            ? sourceList
            : [...getList(destination.droppableId)];

        const [moved] = sourceList.splice(source.index, 1);
        if (!moved) return;

        const newSprintId = destination.droppableId === 'backlog' ? null : destination.droppableId;
        const updatedMoved: Task = { ...moved, sprintId: newSprintId };
        destList.splice(destination.index, 0, updatedMoved);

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

        const prevBacklog = backlogTasks;
        const prevSprintMap = sprintTasksMap;
        const prevSprintRecords = sprintRecords;
        const prevBacklogTotal = backlogTotalTasks;

        if (source.droppableId === destination.droppableId) {
            if (source.droppableId === 'backlog') {
                setBacklogTasks(destList);
            } else {
                setSprintTasksMap((curr) => ({ ...curr, [source.droppableId]: destList }));
            }
        } else {
            if (source.droppableId === 'backlog') {
                setBacklogTasks(sourceList);
                setBacklogTotalTasks((n) => Math.max(0, n - 1));
            } else {
                setSprintTasksMap((curr) => ({ ...curr, [source.droppableId]: sourceList }));
                setSprintRecords((curr) =>
                    curr.map((s) =>
                        s.id === source.droppableId
                            ? { ...s, _count: { tasks: Math.max(0, (s._count?.tasks ?? 1) - 1) } }
                            : s
                    )
                );
            }

            if (destination.droppableId === 'backlog') {
                setBacklogTasks(destList);
                setBacklogTotalTasks((n) => n + 1);
            } else {
                setSprintTasksMap((curr) => ({ ...curr, [destination.droppableId]: destList }));
                setSprintRecords((curr) =>
                    curr.map((s) =>
                        s.id === destination.droppableId
                            ? { ...s, _count: { tasks: (s._count?.tasks ?? 0) + 1 } }
                            : s
                    )
                );
            }
        }

        try {
            await api.put(`/tasks/${draggableId}`, { sprintId: newSprintId, position: newPosition });
        } catch {
            setBacklogTasks(prevBacklog);
            setSprintTasksMap(prevSprintMap);
            setSprintRecords(prevSprintRecords);
            setBacklogTotalTasks(prevBacklogTotal);
            toast.error('Failed to move task');
        }
    };

    const createSprint = async () => {
        if (!canCreateTasks) {
            toast.error('You do not have permission to create sprints in this project');
            return;
        }
        try {
            const name = `Sprint ${sprintRecords.length + 1}`;
            const res = await api.post(`/projects/${projectId}/sprints`, { name });
            const createdId = res.data?.id;
            if (createdId) {
                const nextExpanded = { ...expandedSprintsRef.current, [createdId]: true };
                expandedSprintsRef.current = nextExpanded;
                setExpandedSprints(nextExpanded);
                setSprintTasksMap((prev) => ({ ...prev, [createdId]: [] }));
            }
            toast.success('Sprint created');
            void loadSprintsAndExpandedTasks();
        } catch {
            toast.error('Failed to create sprint');
        }
    };

    const deleteSprint = async (sprintId: string) => {
        if (!canDeleteTasks) {
            toast.error('You do not have permission to delete sprints in this project');
            return;
        }
        if (!confirm('Are you sure you want to delete this sprint? Tasks will be moved to backlog.')) return;
        try {
            await api.delete(`/projects/sprints/${sprintId}`);
            toast.success('Sprint deleted');
            refreshAllLight();
        } catch {
            toast.error('Failed to delete sprint');
        }
    };

    const updateSprintStatus = async (sprintId: string, status: string) => {
        if (!canEditTasks) {
            toast.error('You do not have permission to change sprint status in this project');
            return;
        }
        try {
            await api.put(`/projects/sprints/${sprintId}`, { status });
            toast.success(`Sprint ${status}`);
            void loadSprintsAndExpandedTasks();
        } catch {
            toast.error('Failed to update sprint status');
        }
    };

    const openTaskDetail = (taskId: string, opts?: { focusComments?: boolean }) => {
        setSelectedTask(taskId);
        setDrawerFocusComments(Boolean(opts?.focusComments));
        setIsTaskModalOpen(true);
    };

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

        const prevSprintMap = sprintTasksMap;
        const prevBacklog = backlogTasks;
        setSprintTasksMap((curr) => {
            const next: Record<string, Task[]> = {};
            for (const [k, list] of Object.entries(curr)) next[k] = list.map(patchTask);
            return next;
        });
        setBacklogTasks((curr) => curr.map(patchTask));
        try {
            await api.put(`/tasks/${taskId}`, payload);
        } catch (error: any) {
            setSprintTasksMap(prevSprintMap);
            setBacklogTasks(prevBacklog);
            toast.error(error?.response?.data?.message || error?.response?.data?.error || 'Failed to update task');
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
        setSprintTasksMap((curr) => {
            const next: Record<string, Task[]> = {};
            for (const [k, list] of Object.entries(curr)) next[k] = list.map(bump);
            return next;
        });
        setBacklogTasks((curr) => curr.map(bump));
    };

    const handleQuickCreate = async (e: React.KeyboardEvent, sprintId: string | null) => {
        if (e.key === 'Enter' && newTaskTitle.trim()) {
            if (!canCreateTasks) {
                toast.error('You do not have permission to create tasks in this project');
                return;
            }
            try {
                await api.post('/tasks', {
                    projectId,
                    title: newTaskTitle.trim(),
                    sprintId,
                    type: 'task',
                    status: defaultStatusKey,
                });
                setNewTaskTitle('');
                setCreatingIn(null);
                toast.success('Task created');
                if (sprintId) {
                    void fetchSprintTasks([sprintId]);
                    void loadSprintsAndExpandedTasks();
                } else {
                    void fetchBacklogPage();
                }
            } catch {
                toast.error('Failed to create task');
            }
        }
        if (e.key === 'Escape') {
            setCreatingIn(null);
            setNewTaskTitle('');
        }
    };

    const handleSearchInputChange = (val: string) => {
        setBacklogSearchInput(val);
        if (searchTimerRef.current) clearTimeout(searchTimerRef.current);
        searchTimerRef.current = setTimeout(() => {
            setBacklogPage(1);
            setBacklogSearch(val);
        }, 300);
    };

    const clearBacklogFilters = () => {
        if (searchTimerRef.current) {
            clearTimeout(searchTimerRef.current);
            searchTimerRef.current = null;
        }
        setBacklogSearchInput('');
        setBacklogSearch('');
        setBacklogStatusFilter('all');
        setBacklogPage(1);
    };

    if (initialLoading) {
        return (
            <div className="space-y-4 pb-12" aria-busy="true" aria-label="Loading sprint backlog">
                <div className="ent-card p-4 space-y-3">
                    <div className="h-5 w-48 shimmer rounded" />
                    <div className="h-4 w-72 shimmer rounded" />
                </div>
                <div className="ent-card p-4 space-y-2.5">
                    <div className="h-9 w-full shimmer rounded-lg" />
                    <div className="h-12 w-full shimmer rounded-lg" />
                    <div className="h-12 w-full shimmer rounded-lg" />
                    <div className="h-12 w-full shimmer rounded-lg" />
                </div>
            </div>
        );
    }

    const startItem = backlogTotalTasks === 0 ? 0 : (backlogPage - 1) * backlogLimit + 1;
    const endItem = Math.min(backlogTotalTasks, backlogPage * backlogLimit);
    const hasBacklogFilters = Boolean(backlogSearch.trim()) || backlogStatusFilter !== 'all';
    const pageNumbers = buildPageNumbers(backlogPage, backlogTotalPages);

    const renderSprintCard = (sprint: SprintWithTasks) => {
        const isOpen = Boolean(expandedSprints[sprint.id]);
        const isSprintLoading = Boolean(sprintLoadingMap[sprint.id]);
        const remainingInSprint = Math.max(0, sprint.totalTasks - sprint.tasks.length);

        return (
            <div key={sprint.id} className="ent-card overflow-hidden">
                <div className="bg-slate-50/70 px-4 py-2.5 flex flex-wrap justify-between items-center gap-2 border-b border-slate-900/[0.06]">
                    <button
                        type="button"
                        onClick={() => toggleSprintExpanded(sprint)}
                        aria-expanded={isOpen}
                        className="flex items-center gap-2.5 min-w-0 flex-wrap text-left hover:opacity-85 transition-opacity"
                    >
                        {isOpen ? (
                            <ChevronDown size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
                        ) : (
                            <ChevronRight size={16} className="text-slate-500 shrink-0" aria-hidden="true" />
                        )}
                        <h3 className="text-sm font-semibold text-slate-900 truncate max-w-[45vw] sm:max-w-none">{sprint.name}</h3>
                        <span className="ent-badge ent-badge-neutral tabular-nums whitespace-nowrap">
                            {sprint.totalTasks} {sprint.totalTasks === 1 ? 'issue' : 'issues'}
                        </span>
                        {sprint.status === 'active' && (
                            <span className="ent-badge ent-badge-success">Active</span>
                        )}
                        {sprint.status === 'completed' && (
                            <span className="ent-badge ent-badge-neutral">Completed</span>
                        )}
                    </button>

                    <div className="flex items-center gap-2 shrink-0 ml-auto">
                        {sprint.status !== 'completed' && canEditTasks && (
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

                {isOpen && (sprint.goal || sprint.startDate) && (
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

                {isOpen && (
                    <>
                        <Droppable droppableId={sprint.id}>
                            {(provided) => (
                                <div
                                    ref={provided.innerRef}
                                    {...provided.droppableProps}
                                    className="min-h-[44px] divide-y divide-slate-900/[0.05]"
                                >
                                    {isSprintLoading && sprint.tasks.length === 0 ? (
                                        <div className="p-5 flex items-center justify-center gap-2 text-xs text-slate-500">
                                            <Loader2 size={14} className="animate-spin" />
                                            Loading sprint issues...
                                        </div>
                                    ) : (
                                        <>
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
                                        </>
                                    )}
                                    {provided.placeholder}
                                </div>
                            )}
                        </Droppable>

                        {remainingInSprint > 0 && (
                            <div className="px-4 py-2 border-t border-slate-900/[0.05] bg-slate-50/40 text-center">
                                <button
                                    type="button"
                                    disabled={isSprintLoading}
                                    onClick={() => fetchSprintTasks([sprint.id], sprint.tasks.length + SPRINT_TASK_BATCH)}
                                    className="text-xs font-medium text-primary-700 hover:underline disabled:opacity-50"
                                >
                                    {isSprintLoading ? 'Loading more...' : `Load ${Math.min(SPRINT_TASK_BATCH, remainingInSprint)} more (${remainingInSprint} remaining)`}
                                </button>
                            </div>
                        )}

                        {sprint.status !== 'completed' && (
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
                        )}
                    </>
                )}
            </div>
        );
    };

    return (
        <div className="space-y-5 pb-10">
            <div className="flex flex-wrap justify-between items-center gap-3">
                <div>
                    <h2 className="text-lg font-semibold text-slate-900 tracking-tight">Sprint planning and backlog</h2>
                    <p className="text-xs text-slate-500 mt-0.5 flex items-center gap-1.5">
                        <Info size={12} className="text-slate-400 shrink-0" aria-hidden="true" />
                        Sprints and Backlog load lazily page-by-page for fast planning.
                    </p>
                </div>
                {canCreateTasks && (
                    <button
                        type="button"
                        onClick={createSprint}
                        className="btn-primary h-9 px-3.5 text-xs gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" /> Create sprint
                    </button>
                )}
            </div>

            <DragDropContext onDragEnd={onDragEnd}>
                <div className="space-y-4">
                    {/* Open (Active + Future) Sprints */}
                    {openSprints.map(renderSprintCard)}

                    {/* Server-Paginated Backlog Section */}
                    <div className="pt-2">
                        <div className="ent-card overflow-hidden">
                            {/* Backlog Header + Search + Status Filter + Page Size */}
                            <div className="px-4 py-3 border-b border-slate-900/[0.06] bg-slate-50/60 space-y-3">
                                <div className="flex flex-wrap items-center justify-between gap-3">
                                    <div className="flex items-center gap-2.5">
                                        <span className="w-7 h-7 rounded-full bg-slate-100 text-slate-600 inline-flex items-center justify-center shrink-0">
                                            <Layers size={14} aria-hidden="true" />
                                        </span>
                                        <h3 className="text-sm font-semibold text-slate-900">Backlog</h3>
                                        <span className="ent-badge ent-badge-neutral tabular-nums">
                                            {backlogTotalTasks} {backlogTotalTasks === 1 ? 'issue' : 'issues'}
                                        </span>
                                        {backlogLoading && (
                                            <Loader2 size={14} className="animate-spin text-slate-400" aria-label="Refreshing backlog" />
                                        )}
                                    </div>

                                    {/* Quick top page indicator */}
                                    {backlogTotalPages > 1 && (
                                        <div className="flex items-center gap-1.5 text-xs">
                                            <span className="text-slate-500 tabular-nums mr-1">
                                                Page {backlogPage} of {backlogTotalPages}
                                            </span>
                                            <button
                                                type="button"
                                                disabled={backlogPage <= 1 || backlogLoading}
                                                onClick={() => setBacklogPage((p) => Math.max(1, p - 1))}
                                                aria-label="Previous backlog page"
                                                className="h-7 w-7 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none flex items-center justify-center transition-colors"
                                            >
                                                <ChevronLeft size={13} />
                                            </button>
                                            <button
                                                type="button"
                                                disabled={backlogPage >= backlogTotalPages || backlogLoading}
                                                onClick={() => setBacklogPage((p) => Math.min(backlogTotalPages, p + 1))}
                                                aria-label="Next backlog page"
                                                className="h-7 w-7 rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none flex items-center justify-center transition-colors"
                                            >
                                                <ChevronRight size={13} />
                                            </button>
                                        </div>
                                    )}
                                </div>

                                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                                    <div className="relative flex-1 min-w-0">
                                        <Search size={14} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                                        <input
                                            type="search"
                                            value={backlogSearchInput}
                                            onChange={(e) => handleSearchInputChange(e.target.value)}
                                            placeholder="Search backlog tasks by title..."
                                            aria-label="Search backlog tasks"
                                            className="ent-input w-full pl-9 h-8 text-xs"
                                        />
                                    </div>

                                    <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 shrink-0">
                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="Filter backlog by status"
                                            value={backlogStatusFilter}
                                            onChange={(val) => {
                                                setBacklogStatusFilter(val);
                                                setBacklogPage(1);
                                            }}
                                            className="w-full sm:w-40"
                                            options={[
                                                { label: 'All Statuses', value: 'all' },
                                                ...statusOptions.map((s) => ({ label: s.label, value: s.value })),
                                            ]}
                                        />

                                        <CustomSelect
                                            searchable={false}
                                            ariaLabel="Backlog items per page"
                                            value={String(backlogLimit)}
                                            onChange={(val) => {
                                                const nextLimit = Number(val) || 25;
                                                setBacklogLimit(nextLimit);
                                                setBacklogPage(1);
                                            }}
                                            className="w-full sm:w-32"
                                            options={PAGE_SIZE_OPTIONS}
                                        />

                                        {hasBacklogFilters && (
                                            <button
                                                type="button"
                                                onClick={clearBacklogFilters}
                                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 h-8 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-50 transition-colors shrink-0"
                                            >
                                                <RotateCcw size={12} />
                                                Clear
                                            </button>
                                        )}
                                    </div>
                                </div>
                            </div>

                            <Droppable droppableId="backlog">
                                {(provided) => (
                                    <div
                                        ref={provided.innerRef}
                                        {...provided.droppableProps}
                                        className={`min-h-[100px] divide-y divide-slate-900/[0.05] transition-opacity ${backlogLoading ? 'opacity-65' : ''}`}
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
                                        {!backlogLoading && backlogTasks.length === 0 && (
                                            <p className="p-8 text-center text-xs text-slate-400">
                                                {hasBacklogFilters ? 'No backlog tasks match your filters.' : 'Your backlog is clear.'}
                                            </p>
                                        )}
                                        {provided.placeholder}
                                    </div>
                                )}
                            </Droppable>

                            {/* Quick Create in Backlog */}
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

                            {/* Pagination Footer */}
                            {backlogTotalTasks > 0 && (
                                <div className="px-4 py-3 border-t border-slate-900/[0.06] bg-white/70 flex flex-col sm:flex-row items-center justify-between gap-3">
                                    <p className="text-xs text-slate-500 tabular-nums">
                                        Showing <span className="font-semibold text-slate-800">{startItem}–{endItem}</span> of{' '}
                                        <span className="font-semibold text-slate-800">{backlogTotalTasks}</span> backlog issues
                                    </p>

                                    {backlogTotalPages > 1 && (
                                        <nav aria-label="Backlog pagination" className="flex items-center gap-1 flex-wrap justify-center">
                                            <button
                                                type="button"
                                                disabled={backlogPage <= 1 || backlogLoading}
                                                onClick={() => setBacklogPage((p) => Math.max(1, p - 1))}
                                                className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1 transition-colors"
                                            >
                                                <ChevronLeft size={13} />
                                                Prev
                                            </button>

                                            {pageNumbers.map((item, idx) =>
                                                item === 'ellipsis' ? (
                                                    <span key={`el-${idx}`} className="px-1.5 text-xs text-slate-400">
                                                        …
                                                    </span>
                                                ) : (
                                                    <button
                                                        key={item}
                                                        type="button"
                                                        disabled={backlogLoading}
                                                        onClick={() => setBacklogPage(item)}
                                                        aria-current={item === backlogPage ? 'page' : undefined}
                                                        className={`h-8 min-w-[32px] px-2 rounded-lg text-xs font-medium tabular-nums transition-colors ${
                                                            item === backlogPage
                                                                ? 'bg-[#111827] text-white shadow-sm'
                                                                : 'border border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                                        }`}
                                                    >
                                                        {item}
                                                    </button>
                                                )
                                            )}

                                            <button
                                                type="button"
                                                disabled={backlogPage >= backlogTotalPages || backlogLoading}
                                                onClick={() => setBacklogPage((p) => Math.min(backlogTotalPages, p + 1))}
                                                className="h-8 px-2.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none inline-flex items-center gap-1 transition-colors"
                                            >
                                                Next
                                                <ChevronRight size={13} />
                                            </button>
                                        </nav>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Completed Sprints Toggle (collapsed by default to keep initial load fast) */}
                    {completedSprints.length > 0 && (
                        <div className="pt-2 space-y-3">
                            <button
                                type="button"
                                onClick={() => setShowCompletedSprints((v) => !v)}
                                className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white/80 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-white transition-colors"
                            >
                                {showCompletedSprints ? <ChevronDown size={14} /> : <ChevronRight size={14} />}
                                {showCompletedSprints ? 'Hide' : 'Show'} completed sprints ({completedSprints.length})
                            </button>
                            {showCompletedSprints && (
                                <div className="space-y-4">
                                    {completedSprints.map(renderSprintCard)}
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </DragDropContext>

            {isTaskModalOpen && selectedTask && projectId && (
                <TaskDrawer
                    taskId={selectedTask}
                    projectId={projectId as string}
                    initialTab="comments"
                    focusActivity={drawerFocusComments}
                    canUpdate={canEditTasks}
                    canCreate={canCreateTasks}
                    onClose={() => {
                        setIsTaskModalOpen(false);
                        setDrawerFocusComments(false);
                        refreshAllLight();
                    }}
                    onUpdate={() => {}}
                />
            )}

            {isSprintModalOpen && selectedSprint && (
                <SprintEditModal
                    isOpen={isSprintModalOpen}
                    onClose={() => setIsSprintModalOpen(false)}
                    sprint={selectedSprint}
                    onUpdate={() => {
                        void loadSprintsAndExpandedTasks();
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
                        flex flex-wrap sm:flex-nowrap items-center gap-3 px-4 py-2.5 hover:bg-white/75 transition-colors cursor-pointer
                        ${snapshot.isDragging ? 'bg-white shadow-xl ring-1 ring-slate-900/10 rounded-xl' : ''}
                    `}
                >
                    <div className="flex items-center gap-2.5 flex-1 min-w-[200px]">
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
                        <InlineStatusMenu
                            status={task.status}
                            options={statusOptions}
                            taskTitle={task.title}
                            disabled={!canEdit}
                            onChange={(nextStatus) => onUpdate(task.id, { status: nextStatus })}
                        />

                        <InlinePriorityMenu
                            priority={task.priority}
                            taskTitle={task.title}
                            disabled={!canEdit}
                            onChange={(nextPriority) => onUpdate(task.id, { priority: nextPriority })}
                        />

                        <InlineQuickComment
                            taskId={task.id}
                            taskTitle={task.title}
                            count={task._count?.comments ?? 0}
                            hasUnanswered={Boolean(task.hasUnansweredComment)}
                            onCommentAdded={onCommentAdded}
                            onOpenFullThread={onOpenComments}
                        />

                        {task.storyPoints > 0 && (
                            <div className="w-6 h-6 flex items-center justify-center bg-slate-100 text-slate-700 rounded-full text-[11px] font-medium tabular-nums" title="Story points">
                                {task.storyPoints}
                            </div>
                        )}

                        <InlineAssigneeMenu
                            assignees={rowAssignees}
                            members={members}
                            taskTitle={task.title}
                            compact
                            disabled={!canEdit}
                            onChange={(nextIds, nextAssignees) => onUpdate(task.id, { assigneeIds: nextIds }, nextAssignees)}
                        />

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
