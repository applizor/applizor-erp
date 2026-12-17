'use client';

/**
 * TaskBoard — shared task surface for the global `/tasks` page and the
 * project board (`/projects/[id]/tasks`).
 *
 * Owns: kanban columns + DnD + per-card move select, filters, counts,
 * per-column pagination, quick add, bulk actions, deep links and the
 * Board/List view switch (`?view=list`). The pages stay thin wrappers.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DragDropContext, DropResult } from '@hello-pangea/dnd';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
    Briefcase, Copy, Edit2, LayoutGrid, Link as LinkIcon, List as ListIcon, Plus, Trash2,
} from 'lucide-react';
import {
    TaskFilterBar, DEFAULT_TASK_FILTERS, buildTaskDateQueryParams,
    type TaskBoardFilters, type TaskDatePreset,
} from '@/components/tasks/TaskFilterBar';
import { TaskExportButton } from '@/components/tasks/TaskExportButton';
import { SavedViewsMenu } from '@/components/tasks/SavedViewsMenu';
import {
    KanbanTaskCard, KanbanColumnEmpty, columnDroppableClass,
    createKanbanTaskCloneRenderer, KanbanCountBadge,
    formatTaskDueDate, priorityBadgeClass, type KanbanTask,
} from '@/components/tasks/KanbanTaskCard';
import BulkTimeLogModal from '@/components/hrms/timesheets/BulkTimeLogModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import Portal from '@/components/ui/Portal';
import { StrictModeDroppable } from '@/components/ui/StrictModeDroppable';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';
import { usePermission } from '@/hooks/usePermission';
import { useProjectPermissions } from '@/hooks/useProjectPermissions';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import api from '@/lib/api';
import { tasksApi, type TaskListParams } from '@/lib/api/tasks';
import {
    fallbackStatusLabel, projectStatusesApi, type ProjectStatusRecord,
} from '@/lib/api/project-statuses';

// Heavy surface — lazy-loaded until the user opens a task.
const TaskDrawer = dynamic(() => import('@/components/tasks/TaskDrawer'), {
    ssr: false,
    loading: () => (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/20">
            <div className="h-8 w-8 animate-spin rounded-full border-2 border-slate-200 border-t-primary-600" role="status" aria-label="Loading" />
        </div>
    ),
});

// ---------------------------------------------------------------------------
// Types & constants
// ---------------------------------------------------------------------------

export interface BoardTask extends KanbanTask {
    projectId?: string | null;
    description?: string;
    position?: number;
    assignees?: { user?: { id: string; firstName: string; lastName: string } | null }[];
    epic?: { id: string; title: string } | null;
    sprintId?: string | null;
}

export interface TaskBoardProps {
    /** When set, the board is scoped to this project. Omit for the global board. */
    projectId?: string;
    /** Optional page header (global board). */
    title?: string;
    subtitle?: string;
}

const COLUMNS = {
    'todo': { title: 'To Do', color: 'bg-slate-100 border-slate-200 text-slate-700' },
    'in-progress': { title: 'In Progress', color: 'bg-blue-50 border-blue-200 text-blue-700' },
    'review': { title: 'Review', color: 'bg-purple-50 border-purple-200 text-purple-700' },
    'done': { title: 'Done', color: 'bg-emerald-50 border-emerald-200 text-emerald-700' },
} as const;

type ColumnId = keyof typeof COLUMNS;

const LEGACY_COLUMN_IDS: ColumnId[] = ['todo', 'in-progress', 'review', 'done'];

/** One board column: a legacy default status or a project-defined workflow status. */
export interface BoardColumn {
    /** Task status value (`ProjectStatus.key` for custom workflows). */
    id: string;
    title: string;
    /** Project-defined hex color — rendered via inline style (workflow config data). */
    color?: string;
    category?: string;
}

const LEGACY_COLUMNS: BoardColumn[] = LEGACY_COLUMN_IDS.map((id) => ({ id, title: COLUMNS[id].title }));

const STATUS_BADGE: Record<string, { label: string; className: string; dot: string }> = {
    'todo': { label: 'To Do', className: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
    'in-progress': { label: 'In Progress', className: 'bg-blue-50 text-blue-700 border-blue-200', dot: 'bg-blue-500' },
    'review': { label: 'Review', className: 'bg-purple-50 text-purple-700 border-purple-200', dot: 'bg-purple-500' },
    'done': { label: 'Done', className: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
};

const PRIORITY_OPTIONS = [
    { label: 'Low', value: 'low' },
    { label: 'Medium', value: 'medium' },
    { label: 'High', value: 'high' },
    { label: 'Urgent', value: 'urgent' },
];

const PAGE_SIZE = 50;

const TASK_DATE_PRESETS: TaskDatePreset[] = [
    'all', 'updated_today', 'updated_7d', 'updated_30d', 'due_overdue', 'due_7d', 'custom',
];

/** Narrow an unknown saved-view value to a valid date preset. */
function isTaskDatePreset(value: string): value is TaskDatePreset {
    return (TASK_DATE_PRESETS as string[]).includes(value);
}

/** Read a stored saved-view value as a string, falling back when absent/odd. */
function savedViewString(value: unknown, fallback: string): string {
    return typeof value === 'string' ? value : fallback;
}

type PaginationMap = Record<string, { page: number; hasMore: boolean; loading: boolean }>;

function initialPagination(ids: readonly string[]): PaginationMap {
    return ids.reduce((acc, status) => {
        acc[status] = { page: 1, hasMore: true, loading: false };
        return acc;
    }, {} as PaginationMap);
}

function sortByUpdatedAtDesc<T extends { updatedAt?: string }>(tasks: T[]): T[] {
    return [...tasks].sort((a, b) => {
        const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return bTime - aTime;
    });
}

export function TaskStatusBadge({ status, definition }: { status: string; definition?: BoardColumn }) {
    const meta = STATUS_BADGE[status] || {
        className: 'bg-slate-100 text-slate-600 border-slate-200',
        dot: 'bg-slate-400',
    };
    // Project workflow name wins; unknown keys fall back to a humanised key.
    const label = definition?.title || fallbackStatusLabel(status);
    return (
        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full border text-[9px] font-black uppercase tracking-wider ${meta.className}`}>
            <span
                className={`w-1.5 h-1.5 rounded-full ${definition?.color ? '' : meta.dot}`}
                style={definition?.color ? { backgroundColor: definition.color } : undefined}
                aria-hidden="true"
            />
            {label}
        </span>
    );
}

// ---------------------------------------------------------------------------
// Board subcomponents
// ---------------------------------------------------------------------------

function LoadMoreTrigger({ colId, loadMore, pagination }: {
    colId: string;
    loadMore: (status: string) => void;
    pagination: PaginationMap;
}) {
    const sentinelRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        const sentinel = sentinelRef.current;
        if (!sentinel || !pagination[colId]?.hasMore || pagination[colId]?.loading) return;

        const observer = new IntersectionObserver(
            (entries) => {
                if (entries[0].isIntersecting) loadMore(colId);
            },
            { rootMargin: '200px' }
        );
        observer.observe(sentinel);
        return () => observer.disconnect();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [colId, loadMore, pagination[colId]?.hasMore, pagination[colId]?.loading]);

    if (!pagination[colId]?.hasMore && !pagination[colId]?.loading) return null;

    return (
        <div ref={sentinelRef} className="py-3 text-center">
            {pagination[colId]?.loading && (
                <div className="flex items-center justify-center gap-2 text-slate-400">
                    <div className="w-4 h-4 border-2 border-slate-300 border-t-primary-500 rounded-full animate-spin" />
                    <span className="text-[10px] font-bold uppercase tracking-wider">Loading...</span>
                </div>
            )}
        </div>
    );
}

function TaskCardSkeleton() {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    return (
        <div className={`bg-white p-4 rounded-lg border border-slate-200 shadow-sm${isGlass ? ' glass-card' : ''}`} aria-hidden="true">
            <div className="flex justify-between items-start mb-3">
                <div className="h-4 w-16 shimmer rounded" />
                <div className="h-4 w-4 shimmer rounded" />
            </div>
            <div className="h-3 w-3/4 shimmer rounded mb-2" />
            <div className="h-3 w-1/2 shimmer rounded mb-4" />
            <div className="flex justify-between items-center pt-3 border-t border-slate-50">
                <div className="h-4 w-4 shimmer rounded-full" />
                <div className="h-6 w-6 shimmer rounded-md" />
            </div>
        </div>
    );
}

function ListSkeletonRows({ rows = 6 }: { rows?: number }) {
    return (
        <>
            {Array.from({ length: rows }).map((_, i) => (
                <tr key={i} aria-hidden="true">
                    <td colSpan={7} className="py-2.5">
                        <div className="h-5 w-full shimmer rounded" />
                    </td>
                </tr>
            ))}
        </>
    );
}

// ---------------------------------------------------------------------------
// TaskBoard
// ---------------------------------------------------------------------------

export function TaskBoard({ projectId, title, subtitle }: TaskBoardProps) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const isProjectScope = Boolean(projectId);
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const view: 'board' | 'list' = searchParams.get('view') === 'list' ? 'list' : 'board';

    const toast = useToast();
    const { confirm } = useConfirm();
    const { socket } = useSocket();
    const globalPermissions = usePermission();
    const [project, setProject] = useState<Record<string, any> | null>(null);
    const projectPermissions = useProjectPermissions(project);

    const canCreate = isProjectScope
        ? projectPermissions.can('tasks', 'create')
        : globalPermissions.can('ProjectTask', 'create');
    const canUpdate = isProjectScope
        ? projectPermissions.can('tasks', 'edit')
        : globalPermissions.can('ProjectTask', 'update');
    const canDelete = isProjectScope
        ? projectPermissions.can('tasks', 'delete')
        : globalPermissions.can('ProjectTask', 'delete');

    // --- Scope / filter state ---------------------------------------------
    const [projects, setProjects] = useState<any[]>([]);
    const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
    const [projectMembers, setProjectMembers] = useState<any[]>([]);
    const [sprints, setSprints] = useState<any[]>([]);
    const [selectedSprintId, setSelectedSprintId] = useState<string>('all');
    const [filters, setFilters] = useState<TaskBoardFilters>({ ...DEFAULT_TASK_FILTERS });

    // --- Saved views -------------------------------------------------------
    // `?view=<id>` (board mode) holds the applied saved view; `view=list` stays
    // reserved for the board/list switch.
    const activeSavedViewId = useMemo(() => {
        const raw = searchParams.get('view');
        return raw && raw !== 'list' ? raw : null;
    }, [searchParams]);

    // Snapshot persisted with a saved view: filter bar state + board scope.
    const savedViewFilters = useMemo<Record<string, unknown>>(() => ({
        search: filters.search,
        // Board columns are statuses, so there is no separate status filter;
        // `all` keeps the payload shape stable for other task surfaces.
        status: 'all',
        priority: filters.priority,
        type: filters.type,
        assigneeId: filters.assigneeId,
        sprintId: selectedSprintId,
        projectId: projectId || selectedProjectId,
        dateRange: { preset: filters.datePreset, from: filters.dateFrom, to: filters.dateTo },
    }), [filters, selectedSprintId, projectId, selectedProjectId]);

    const hasActiveFilters = useMemo(
        () => filters.assigneeId !== 'all' || filters.type !== 'all' || filters.priority !== 'all'
            || filters.search !== '' || filters.datePreset !== 'all' || !!filters.dateFrom || !!filters.dateTo
            || selectedSprintId !== 'all' || (!projectId && selectedProjectId !== 'all'),
        [filters, selectedSprintId, projectId, selectedProjectId]
    );

    // Re-apply a stored filter set through the same state setters as the UI.
    const applySavedViewFilters = useCallback((raw: Record<string, unknown>) => {
        const range = raw.dateRange && typeof raw.dateRange === 'object' && !Array.isArray(raw.dateRange)
            ? raw.dateRange as Record<string, unknown>
            : null;
        const preset = range ? savedViewString(range.preset, 'all') : savedViewString(raw.dateRange, 'all');
        setFilters({
            search: savedViewString(raw.search, ''),
            priority: savedViewString(raw.priority, 'all'),
            type: savedViewString(raw.type, 'all'),
            assigneeId: savedViewString(raw.assigneeId, 'all'),
            datePreset: isTaskDatePreset(preset) ? preset : 'all',
            dateFrom: range ? savedViewString(range.from, '') : '',
            dateTo: range ? savedViewString(range.to, '') : '',
        });
        if (!projectId) setSelectedProjectId(savedViewString(raw.projectId, 'all'));
        setSelectedSprintId(savedViewString(raw.sprintId, 'all'));
    }, [projectId]);

    const handleApplySavedView = useCallback((viewFilters: Record<string, unknown>, viewId: string) => {
        applySavedViewFilters(viewFilters);
        // In list mode `view` already means the board/list switch, so the id
        // is only persisted in the URL while the board is showing.
        if (view !== 'board') return;
        const params = new URLSearchParams(searchParams.toString());
        params.set('view', viewId);
        router.replace(`${pathname}?${params.toString()}`, { scroll: false });
    }, [applySavedViewFilters, view, searchParams, router, pathname]);

    // --- Board state -------------------------------------------------------
    const [columns, setColumns] = useState<Record<string, BoardTask[]>>({
        todo: [], 'in-progress': [], review: [], done: [],
    });
    const [taskCounts, setTaskCounts] = useState<Record<string, number>>({});
    const [colPagination, setColPagination] = useState<PaginationMap>(() => initialPagination(LEGACY_COLUMN_IDS));
    const columnsRef = useRef(columns);
    useEffect(() => { columnsRef.current = columns; }, [columns]);

    // --- Workflow statuses (project scope only) ----------------------------
    // `null` = still loading; `[]` = loaded but empty (legacy columns fallback).
    const [workflowStatuses, setWorkflowStatuses] = useState<ProjectStatusRecord[] | null>(null);

    useEffect(() => {
        if (!projectId) {
            setWorkflowStatuses(null);
            return;
        }
        let cancelled = false;
        setWorkflowStatuses(null);
        projectStatusesApi.list(projectId)
            .then((list) => { if (!cancelled) setWorkflowStatuses(Array.isArray(list) ? list : []); })
            // A failed workflow fetch must not block the board: legacy columns.
            .catch(() => { if (!cancelled) setWorkflowStatuses([]); });
        return () => { cancelled = true; };
    }, [projectId]);

    const workflowReady = !projectId || workflowStatuses !== null;

    // Project-defined statuses (order sorted) become the columns; the global
    // board and projects without statuses keep the legacy four columns.
    const columnDefs = useMemo<BoardColumn[]>(() => {
        const statuses = projectId && workflowStatuses && workflowStatuses.length > 0
            ? [...workflowStatuses].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
            : null;
        if (!statuses) return LEGACY_COLUMNS;
        return statuses.map((status) => ({
            id: status.key,
            title: status.name,
            color: status.color,
            category: status.category,
        }));
    }, [projectId, workflowStatuses]);

    const columnIds = useMemo(() => columnDefs.map((column) => column.id), [columnDefs]);
    const columnById = useMemo(
        () => columnDefs.reduce<Record<string, BoardColumn>>((acc, column) => {
            acc[column.id] = column;
            return acc;
        }, {}),
        [columnDefs]
    );
    const moveOptions = useMemo(
        () => columnDefs.map((column) => ({ value: column.id, label: column.title })),
        [columnDefs]
    );

    // --- List state --------------------------------------------------------
    const [listTasks, setListTasks] = useState<BoardTask[]>([]);
    const [listPagination, setListPagination] = useState({
        page: 1, totalPages: 1, totalTasks: 0, loading: false,
    });

    // --- Drawer / modal state ---------------------------------------------
    const [isDetailOpen, setIsDetailOpen] = useState(false);
    const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
    const [isBulkLogOpen, setIsBulkLogOpen] = useState(false);
    const [quickLogTask, setQuickLogTask] = useState<KanbanTask | null>(null);
    const [activeMenuId, setActiveMenuId] = useState<string | null>(null);
    const [menuPosition, setMenuPosition] = useState({ top: 0, left: 0 });
    const [taskToDelete, setTaskToDelete] = useState<BoardTask | null>(null);
    const [isDeleting, setIsDeleting] = useState(false);
    const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);

    // --- Bulk edit state ---------------------------------------------------
    const [bulkDialog, setBulkDialog] = useState<null | 'status' | 'assignee' | 'sprint' | 'priority'>(null);
    const [bulkAssigneeId, setBulkAssigneeId] = useState('');
    const [bulkSprintId, setBulkSprintId] = useState('');
    const [bulkPriority, setBulkPriority] = useState('medium');
    const [isBulkApplying, setIsBulkApplying] = useState(false);
    // Keep the last dialog content during the Dialog exit animation.
    const lastBulkDialogRef = useRef<NonNullable<typeof bulkDialog>>('status');
    if (bulkDialog) lastBulkDialogRef.current = bulkDialog;
    const shownBulkDialog = bulkDialog ?? lastBulkDialogRef.current;

    // --- Quick add state ---------------------------------------------------
    const [quickAddColumn, setQuickAddColumn] = useState<string | null>(null);
    const [quickAddTitle, setQuickAddTitle] = useState('');

    // --- Data fetching -----------------------------------------------------
    const baseParams = useMemo<TaskListParams>(() => {
        const params: TaskListParams = {};
        if (projectId) params.projectId = projectId;
        else if (selectedProjectId !== 'all') params.projectId = selectedProjectId;
        if (selectedSprintId !== 'all') params.sprintId = selectedSprintId;
        if (filters.assigneeId !== 'all') params.assigneeId = filters.assigneeId;
        if (filters.type !== 'all') params.type = filters.type;
        if (filters.priority !== 'all') params.priority = filters.priority;
        if (filters.search) params.search = filters.search;
        Object.assign(params, buildTaskDateQueryParams(filters));
        return params;
    }, [projectId, selectedProjectId, selectedSprintId, filters]);

    // Monotonic token: only the latest board/list request may write state.
    // Prevents a slow response for an old filter from repainting the board.
    const requestGenerationRef = useRef(0);

    const fetchColumnTasks = useCallback(async (status: string, page = 1, append = false) => {
        const generation = requestGenerationRef.current;
        setColPagination((prev) => ({ ...prev, [status]: { ...prev[status], loading: true } }));
        try {
            const res = await tasksApi.list({ ...baseParams, status, page, limit: PAGE_SIZE });
            if (generation !== requestGenerationRef.current) return;
            const newTasks = (res.tasks || []) as BoardTask[];
            const totalPages = res.pagination?.totalPages || 1;

            setColumns((prev) => ({
                ...prev,
                [status]: append
                    ? sortByUpdatedAtDesc([...prev[status], ...newTasks])
                    : sortByUpdatedAtDesc(newTasks),
            }));
            setColPagination((prev) => ({
                ...prev,
                [status]: { page, hasMore: page < totalPages, loading: false },
            }));
        } catch {
            if (generation !== requestGenerationRef.current) return;
            toast.error('Failed to load tasks');
            setColPagination((prev) => ({
                ...prev,
                [status]: { ...prev[status], loading: false, hasMore: false },
            }));
        }
    }, [baseParams, toast]);

    const fetchTaskCounts = useCallback(async () => {
        const generation = requestGenerationRef.current;
        try {
            const counts = await tasksApi.counts(baseParams);
            if (generation !== requestGenerationRef.current) return;
            setTaskCounts(counts);
        } catch {
            // Counts are decorative; the board still works without them.
        }
    }, [baseParams]);

    const fetchAllColumns = useCallback(async () => {
        requestGenerationRef.current += 1;
        setColPagination(initialPagination(columnIds));
        await Promise.all(columnIds.map((status) => fetchColumnTasks(status, 1, false)));
        void fetchTaskCounts();
    }, [columnIds, fetchColumnTasks, fetchTaskCounts]);

    const loadMoreTasks = useCallback((status: string) => {
        const col = colPagination[status];
        if (!col || col.loading || !col.hasMore) return;
        void fetchColumnTasks(status, col.page + 1, true);
    }, [colPagination, fetchColumnTasks]);

    const listRequestRef = useRef(0);
    const fetchListTasks = useCallback(async (page = 1) => {
        const requestId = ++listRequestRef.current;
        setListPagination((prev) => ({ ...prev, loading: true }));
        try {
            const res = await tasksApi.list({ ...baseParams, page, limit: PAGE_SIZE });
            if (requestId !== listRequestRef.current) return;
            setListTasks((res.tasks || []) as BoardTask[]);
            setListPagination({
                page,
                totalPages: res.pagination?.totalPages || 1,
                totalTasks: res.pagination?.totalTasks || 0,
                loading: false,
            });
        } catch {
            if (requestId !== listRequestRef.current) return;
            toast.error('Failed to load tasks');
            setListPagination((prev) => ({ ...prev, loading: false }));
        }
    }, [baseParams, toast]);

    // Project details: permissions + members for the project scope.
    useEffect(() => {
        if (!projectId) return;
        api.get(`/projects/${projectId}`)
            .then((res) => setProject(res.data))
            .catch(() => setProject(null));
    }, [projectId]);

    // Global board: project list.
    useEffect(() => {
        if (projectId) return;
        api.get('/projects')
            .then((res) => setProjects(Array.isArray(res.data) ? res.data : []))
            .catch(() => setProjects([]));
    }, [projectId]);

    // Global board: members + sprints of the selected project.
    useEffect(() => {
        if (projectId) return;
        if (selectedProjectId === 'all') {
            setProjectMembers([]);
            setSelectedSprintId('all');
            return;
        }
        api.get(`/projects/${selectedProjectId}`)
            .then((res) => {
                const members = Array.isArray(res.data?.members) ? res.data.members : [];
                setProjectMembers(members
                    .filter((m: any) => m?.employee)
                    .map((m: any) => ({
                        id: m.employeeId,
                        userId: m.employee.userId,
                        firstName: m.employee.firstName,
                        lastName: m.employee.lastName,
                    })));
            })
            .catch(() => setProjectMembers([]));
    }, [projectId, selectedProjectId]);

    const sprintProjectId = projectId || (selectedProjectId !== 'all' ? selectedProjectId : '');

    useEffect(() => {
        if (!sprintProjectId) {
            setSprints([]);
            return;
        }
        api.get(`/projects/${sprintProjectId}/sprints`)
            .then((res) => setSprints(Array.isArray(res.data) ? res.data : []))
            .catch(() => setSprints([]));
    }, [sprintProjectId]);

    // Project board keeps the old behaviour: default to the active sprint once
    // per project. A ref (not the filter value) remembers it, so choosing
    // "All Sprints" later is not overridden back to the active sprint.
    const defaultedSprintFor = useRef<string | null>(null);
    useEffect(() => {
        if (!projectId || sprints.length === 0 || selectedSprintId !== 'all') return;
        if (defaultedSprintFor.current === projectId) return;
        defaultedSprintFor.current = projectId;
        const active = sprints.find((s: any) => s.status === 'active');
        if (active) setSelectedSprintId(active.id);
    }, [projectId, sprints, selectedSprintId]);

    // Refresh board when filters/scope change (list view fetches its own page).
    useEffect(() => {
        setSelectedTaskIds([]);
        if (view === 'board' && workflowReady) void fetchAllColumns();
    }, [fetchAllColumns, view, workflowReady]);

    // Refresh list when it is visible and filters/scope change.
    useEffect(() => {
        if (view === 'list') void fetchListTasks(1);
    }, [view, fetchListTasks]);

    // --- Deep link + URL state ---------------------------------------------
    const deepLinkedTaskId = searchParams.get('taskId');

    useEffect(() => {
        if (!deepLinkedTaskId || deepLinkedTaskId === 'undefined' || deepLinkedTaskId === 'null') return;
        setSelectedTaskId(deepLinkedTaskId);
        setIsDetailOpen(true);
    }, [deepLinkedTaskId]);

    const openTask = useCallback((taskId: string) => {
        setSelectedTaskId(taskId);
        setIsDetailOpen(true);
        setActiveMenuId(null);
        if (projectId) {
            const url = new URL(window.location.href);
            url.searchParams.set('taskId', taskId);
            window.history.replaceState(null, '', url.toString());
        }
    }, [projectId]);

    const handleCloseDrawer = useCallback(() => {
        setIsDetailOpen(false);
        setSelectedTaskId(null);
        if (projectId) {
            const url = new URL(window.location.href);
            url.searchParams.delete('taskId');
            window.history.replaceState(null, '', url.toString());
        }
        if (view === 'list') void fetchListTasks(listPagination.page);
    }, [projectId, view, fetchListTasks, listPagination.page]);

    useEffect(() => {
        const handlePopState = () => {
            if (!isDetailOpen) return;
            setIsDetailOpen(false);
            setSelectedTaskId(null);
        };
        window.addEventListener('popstate', handlePopState);
        return () => window.removeEventListener('popstate', handlePopState);
    }, [isDetailOpen]);

    const setView = useCallback((next: 'board' | 'list') => {
        const params = new URLSearchParams(searchParams.toString());
        if (next === 'list') params.set('view', 'list');
        else params.delete('view');
        const query = params.toString();
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }, [router, pathname, searchParams]);

    // --- Socket ------------------------------------------------------------
    const handleSocketEvent = useCallback((type: string, data: any) => {
        // Project board ignores events from other projects (same strict filter
        // as before the extraction); the global board listens to everything.
        if (projectId && data?.projectId !== projectId) return;
        const validStatus = (s: any): s is string => typeof s === 'string' && columnIds.includes(s);

        if (type === 'TASK_CREATED') {
            if (validStatus(data.status)) {
                const created = { ...data, updatedAt: data.updatedAt || new Date().toISOString() } as BoardTask;
                setColumns((prev) => ({
                    ...prev,
                    [data.status]: sortByUpdatedAtDesc([created, ...(prev[data.status] ?? []).filter((t) => t.id !== created.id)]),
                }));
                setTaskCounts((prev) => ({ ...prev, [data.status]: (prev[data.status] ?? 0) + 1 }));
            } else {
                void fetchAllColumns();
            }
            return;
        }

        if (type === 'TASK_UPDATED') {
            if (!data.id) { void fetchAllColumns(); return; }
            const current = columnsRef.current;
            const srcStatus = columnIds.find((col) => current[col]?.some((t) => t.id === data.id));
            const patched = { ...data, updatedAt: data.updatedAt || new Date().toISOString() } as BoardTask;

            if (srcStatus && validStatus(data.status) && data.status !== srcStatus) {
                setColumns((prev) => {
                    const task = prev[srcStatus]?.find((t) => t.id === data.id);
                    if (!task) return prev;
                    return {
                        ...prev,
                        [srcStatus]: (prev[srcStatus] ?? []).filter((t) => t.id !== data.id),
                        [data.status]: sortByUpdatedAtDesc([{ ...task, ...patched }, ...(prev[data.status] ?? []).filter((t) => t.id !== data.id)]),
                    };
                });
                setTaskCounts((prev) => ({
                    ...prev,
                    [srcStatus]: Math.max(0, (prev[srcStatus] ?? 0) - 1),
                    [data.status]: (prev[data.status] ?? 0) + 1,
                }));
            } else if (srcStatus) {
                setColumns((prev) => ({
                    ...prev,
                    [srcStatus]: sortByUpdatedAtDesc((prev[srcStatus] ?? []).map((t) => (t.id === data.id ? { ...t, ...patched } : t))),
                }));
            } else if (validStatus(data.status)) {
                setColumns((prev) => ({
                    ...prev,
                    [data.status]: sortByUpdatedAtDesc([patched, ...(prev[data.status] ?? []).filter((t) => t.id !== patched.id)]),
                }));
                setTaskCounts((prev) => ({ ...prev, [data.status]: (prev[data.status] ?? 0) + 1 }));
            }
            return;
        }

        if (type === 'TASK_DELETED') {
            if (!data.id) { void fetchAllColumns(); return; }
            const current = columnsRef.current;
            const col = columnIds.find((c) => current[c]?.some((t) => t.id === data.id));
            if (col) {
                setColumns((prev) => ({ ...prev, [col]: (prev[col] ?? []).filter((t) => t.id !== data.id) }));
                setTaskCounts((prev) => ({ ...prev, [col]: Math.max(0, (prev[col] ?? 0) - 1) }));
            }
            return;
        }

        if (type === 'COMMENT_DELETED') {
            if (!data.taskId) { void fetchAllColumns(); return; }
            setColumns((prev) => {
                const next: Record<string, BoardTask[]> = { ...prev };
                for (const col of Object.keys(next)) {
                    next[col] = next[col].map((t) => t.id === data.taskId
                        ? { ...t, _count: t._count ? { ...t._count, comments: Math.max(0, (t._count.comments ?? 0) - 1) } : t._count }
                        : t);
                }
                return next;
            });
        }
    }, [projectId, fetchAllColumns, columnIds]);

    useEffect(() => {
        if (!socket) return;
        const onConnect = () => {
            if (projectId) socket.emit('join-project', projectId);
        };
        if (projectId && socket.connected) onConnect();

        const handlers: Record<string, (data: any) => void> = {
            TASK_CREATED: (data) => handleSocketEvent('TASK_CREATED', data),
            TASK_UPDATED: (data) => handleSocketEvent('TASK_UPDATED', data),
            TASK_DELETED: (data) => handleSocketEvent('TASK_DELETED', data),
            COMMENT_DELETED: (data) => handleSocketEvent('COMMENT_DELETED', data),
        };

        if (projectId) socket.on('connect', onConnect);
        Object.entries(handlers).forEach(([event, handler]) => socket.on(event, handler));
        return () => {
            if (projectId) socket.off('connect', onConnect);
            Object.entries(handlers).forEach(([event, handler]) => socket.off(event, handler));
        };
    }, [socket, projectId, handleSocketEvent]);

    // --- Menus -------------------------------------------------------------
    useEffect(() => {
        const closeMenu = () => setActiveMenuId(null);
        window.addEventListener('click', closeMenu);
        return () => window.removeEventListener('click', closeMenu);
    }, []);

    const handleMenuToggle = useCallback((e: React.MouseEvent, taskId: string) => {
        e.stopPropagation();
        const rect = e.currentTarget.getBoundingClientRect();
        setActiveMenuId((prev) => (prev === taskId ? null : taskId));
        setMenuPosition({ top: rect.bottom + 5, left: rect.right - 160 });
    }, []);

    // --- DnD ---------------------------------------------------------------
    const calculatePosition = useCallback((items: BoardTask[], index: number) => {
        if (items.length === 0) return 0;
        if (index === 0) return (items[0]?.position ?? 0) - 1024;
        if (index >= items.length) return (items[items.length - 1]?.position ?? 0) + 1024;
        const prev = items[index - 1]?.position ?? 0;
        const next = items[index]?.position ?? 0;
        return (prev + next) / 2;
    }, []);

    const onDragEnd = useCallback(async (result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination) return;
        if (source.droppableId === destination.droppableId && source.index === destination.index) return;
        if (!canUpdate) {
            toast.error("You don't have permission to move this task");
            return;
        }

        const startCol = Array.from(columns[source.droppableId] || []);
        const finishCol = source.droppableId === destination.droppableId
            ? startCol
            : Array.from(columns[destination.droppableId] || []);

        const [moved] = startCol.splice(source.index, 1);
        if (!moved || moved.id !== draggableId) {
            void fetchAllColumns();
            return;
        }

        const newStatus = destination.droppableId;
        const updatedMoved = { ...moved, status: newStatus };
        finishCol.splice(destination.index, 0, updatedMoved);

        const newCols = { ...columns };
        newCols[source.droppableId] = startCol;
        if (source.droppableId !== destination.droppableId) {
            newCols[destination.droppableId] = finishCol;
            setTaskCounts((prev) => ({
                ...prev,
                [source.droppableId]: Math.max(0, (prev[source.droppableId] ?? 0) - 1),
                [destination.droppableId]: (prev[destination.droppableId] ?? 0) + 1,
            }));
        }
        setColumns(newCols);

        try {
            const finishColForPos = finishCol.filter((t) => t.id !== draggableId);
            const newPosition = calculatePosition(finishColForPos, destination.index);
            await tasksApi.update(draggableId, { status: newStatus, position: newPosition });
        } catch (error: any) {
            toast.error(error?.response?.status === 403
                ? "You don't have permission to move this task"
                : 'Failed to update task');
            void fetchAllColumns();
        }
    }, [columns, calculatePosition, fetchAllColumns, toast, canUpdate]);

    const handleMoveTask = useCallback(async (taskId: string, newStatus: string) => {
        if (!canUpdate) {
            toast.error("You don't have permission to move this task");
            return;
        }
        const destItems = (columns[newStatus] || []).filter((t) => t.id !== taskId);
        const newPosition = calculatePosition(destItems, destItems.length);
        try {
            await tasksApi.update(taskId, { status: newStatus, position: newPosition });
            toast.success('Task moved');
            void fetchAllColumns();
        } catch (error: any) {
            toast.error(error?.response?.status === 403
                ? "You don't have permission to move this task"
                : 'Failed to move task');
        }
    }, [columns, calculatePosition, canUpdate, fetchAllColumns, toast]);

    // --- Card actions ------------------------------------------------------
    const handleDuplicateTask = useCallback(async (task: BoardTask) => {
        try {
            const { id, _count, ...rest } = task;
            const assigneeIds = [
                task.assignee?.id,
                ...(task.assignees?.map((a) => a.user?.id) || []),
            ].filter(Boolean);
            await tasksApi.create({
                ...rest,
                title: `${task.title} (Copy)`,
                projectId: task.projectId || projectId || undefined,
                assigneeIds: [...new Set(assigneeIds as string[])],
            });
            toast.success('Task duplicated');
            void fetchAllColumns();
            setActiveMenuId(null);
        } catch {
            toast.error('Failed to duplicate task');
        }
    }, [projectId, fetchAllColumns, toast]);

    const handleCopyLink = useCallback((task: BoardTask) => {
        const url = task.projectId
            ? `${window.location.origin}/projects/${task.projectId}/tasks?taskId=${task.id}`
            : `${window.location.origin}/tasks?taskId=${task.id}`;
        void navigator.clipboard.writeText(url);
        toast.success('Task link copied!');
        setActiveMenuId(null);
    }, [toast]);

    const handleDeleteTask = useCallback(async () => {
        if (!taskToDelete) return;
        setIsDeleting(true);
        try {
            await tasksApi.remove(taskToDelete.id);
            toast.success('Task deleted');
            void fetchAllColumns();
            setTaskToDelete(null);
        } catch {
            toast.error('Failed to delete task');
        } finally {
            setIsDeleting(false);
        }
    }, [taskToDelete, fetchAllColumns, toast]);

    const handleQuickLog = useCallback((task: KanbanTask) => {
        setQuickLogTask(task);
        setIsBulkLogOpen(true);
    }, []);

    // --- Selection ---------------------------------------------------------
    const toggleTaskSelection = useCallback((taskId: string) => {
        setSelectedTaskIds((prev) => (prev.includes(taskId) ? prev.filter((id) => id !== taskId) : [...prev, taskId]));
    }, []);

    const toggleColumnSelection = useCallback((columnId: string, checked: boolean) => {
        const taskIds = (columns[columnId] || []).map((t) => t.id);
        setSelectedTaskIds((prev) => checked
            ? Array.from(new Set([...prev, ...taskIds]))
            : prev.filter((id) => !taskIds.includes(id)));
    }, [columns]);

    const allLoadedTasks = useMemo(() => Object.values(columns).flat(), [columns]);

    // --- Quick add ---------------------------------------------------------
    const handleQuickAdd = useCallback(async (status: string) => {
        const title = quickAddTitle.trim();
        if (!title || !canCreate) return;
        setQuickAddColumn(null);
        setQuickAddTitle('');

        const tempId = `temp-${Date.now()}`;
        const optimistic = {
            id: tempId,
            title,
            status,
            priority: 'medium',
            type: 'task',
            position: 0,
            updatedAt: new Date().toISOString(),
            projectId: projectId || (selectedProjectId !== 'all' ? selectedProjectId : undefined),
        } as BoardTask;

        setColumns((prev) => ({ ...prev, [status]: sortByUpdatedAtDesc([optimistic, ...(prev[status] ?? [])]) }));
        setTaskCounts((prev) => ({ ...prev, [status]: (prev[status] ?? 0) + 1 }));

        try {
            const created = await tasksApi.create({
                title,
                status,
                type: 'task',
                priority: 'medium',
                ...(projectId || selectedProjectId !== 'all'
                    ? { projectId: projectId || selectedProjectId }
                    : {}),
            });
            setColumns((prev) => ({
                ...prev,
                [status]: (prev[status] ?? [])
                    .filter((t) => t.id !== created.id)
                    .map((t) => (t.id === tempId ? (created as BoardTask) : t)),
            }));
            toast.success('Task created');
            void fetchTaskCounts();
        } catch (error: any) {
            setColumns((prev) => ({ ...prev, [status]: (prev[status] ?? []).filter((t) => t.id !== tempId) }));
            setTaskCounts((prev) => ({ ...prev, [status]: Math.max(0, (prev[status] ?? 0) - 1) }));
            toast.error(error?.response?.data?.error || 'Failed to create task');
        }
    }, [quickAddTitle, canCreate, projectId, selectedProjectId, toast, fetchTaskCounts]);

    // --- Bulk edit ---------------------------------------------------------
    const members = useMemo(
        () => (projectId ? (project?.members || []) : selectedProjectId !== 'all' ? projectMembers : []),
        [projectId, project, selectedProjectId, projectMembers]
    );

    const memberOptions = useMemo<{ label: string; value: string }[]>(() => members
        .filter(Boolean)
        .map((m: any) => {
            const emp = m.employee || m;
            return {
                label: `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Unknown Member',
                value: emp.userId || '',
            };
        })
        .filter((option: { label: string; value: string }) => Boolean(option.value)), [members]);

    const refreshAfterBulk = useCallback(() => {
        setSelectedTaskIds([]);
        setBulkDialog(null);
        void fetchAllColumns();
        if (view === 'list') void fetchListTasks(listPagination.page);
    }, [fetchAllColumns, fetchListTasks, view, listPagination.page]);

    const handleBulkStatus = useCallback(async (status: string) => {
        setIsBulkApplying(true);
        try {
            await tasksApi.bulkUpdateStatus(selectedTaskIds, status);
            toast.success('Tasks updated successfully');
        } catch {
            toast.error('Failed to update tasks');
        } finally {
            setIsBulkApplying(false);
            refreshAfterBulk();
        }
    }, [selectedTaskIds, toast, refreshAfterBulk]);

    const handleBulkAssignee = useCallback(async () => {
        if (!bulkAssigneeId) return;
        // PUT assigneeIds replaces the whole set, so a task whose current
        // assignees are unknown (row not loaded) is skipped instead of being
        // silently reduced to the new assignee only.
        const resolved: { id: string; task: BoardTask }[] = [];
        let skipped = 0;
        for (const id of selectedTaskIds) {
            const task = allLoadedTasks.find((t) => t.id === id) || listTasks.find((t) => t.id === id);
            if (task) resolved.push({ id, task });
            else skipped += 1;
        }
        if (skipped > 0) {
            toast.warning(`${skipped} task(s) skipped: row not loaded`);
        }
        if (resolved.length === 0) {
            refreshAfterBulk();
            return;
        }
        setIsBulkApplying(true);
        const results = await Promise.allSettled(resolved.map(({ id, task }) => {
            const ids = new Set<string>();
            task.assignees?.forEach((a) => { if (a.user?.id) ids.add(a.user.id); });
            if (task.assignee?.id) ids.add(task.assignee.id);
            ids.add(bulkAssigneeId);
            return tasksApi.update(id, { assigneeIds: Array.from(ids) });
        }));
        setIsBulkApplying(false);
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) toast.error(`${failed} task(s) failed to update`);
        else toast.success(`Assignee added to ${resolved.length} task(s)`);
        refreshAfterBulk();
    }, [bulkAssigneeId, selectedTaskIds, allLoadedTasks, listTasks, toast, refreshAfterBulk]);

    const handleBulkSprint = useCallback(async () => {
        setIsBulkApplying(true);
        const results = await Promise.allSettled(selectedTaskIds.map((id) =>
            tasksApi.update(id, { sprintId: bulkSprintId || null })
        ));
        setIsBulkApplying(false);
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) toast.error(`${failed} task(s) failed to update`);
        else toast.success(`Sprint updated for ${selectedTaskIds.length} task(s)`);
        refreshAfterBulk();
    }, [bulkSprintId, selectedTaskIds, toast, refreshAfterBulk]);

    const handleBulkPriority = useCallback(async () => {
        setIsBulkApplying(true);
        const results = await Promise.allSettled(selectedTaskIds.map((id) =>
            tasksApi.update(id, { priority: bulkPriority })
        ));
        setIsBulkApplying(false);
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) toast.error(`${failed} task(s) failed to update`);
        else toast.success(`Priority updated for ${selectedTaskIds.length} task(s)`);
        refreshAfterBulk();
    }, [bulkPriority, selectedTaskIds, toast, refreshAfterBulk]);

    const handleBulkDelete = useCallback(async () => {
        const ok = await confirm({
            title: 'Delete tasks',
            message: `Delete ${selectedTaskIds.length} selected task(s)? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        setIsBulkApplying(true);
        const results = await Promise.allSettled(selectedTaskIds.map((id) => tasksApi.remove(id)));
        setIsBulkApplying(false);
        const failed = results.filter((r) => r.status === 'rejected').length;
        if (failed > 0) toast.error(`${failed} task(s) failed to delete`);
        else toast.success(`${selectedTaskIds.length} task(s) deleted`);
        refreshAfterBulk();
    }, [confirm, selectedTaskIds, toast, refreshAfterBulk]);

    // --- Derived -----------------------------------------------------------
    const renderTaskClone = useMemo(
        () => createKanbanTaskCloneRenderer(
            (id) => Object.values(columnsRef.current).flat().find((t) => t.id === id),
            { showProjectTag: () => !projectId && selectedProjectId === 'all' }
        ),
        [projectId, selectedProjectId]
    );

    const [isBoardDragging, setIsBoardDragging] = useState(false);

    const totalCount = view === 'list'
        ? listPagination.totalTasks
        : Object.values(taskCounts).reduce((a, b) => a + b, 0) || allLoadedTasks.length;

    const boardContextProjectId = projectId || (selectedProjectId !== 'all' ? selectedProjectId : '');
    const exportMembers = projectId ? (project?.members || []) : projectMembers;

    const scheduledRefreshRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scheduleRefresh = useCallback(() => {
        if (scheduledRefreshRef.current) clearTimeout(scheduledRefreshRef.current);
        scheduledRefreshRef.current = setTimeout(() => {
            scheduledRefreshRef.current = null;
            void fetchAllColumns();
        }, 800);
    }, [fetchAllColumns]);

    useEffect(() => () => {
        if (scheduledRefreshRef.current) clearTimeout(scheduledRefreshRef.current);
    }, []);

    return (
        <div className="h-[calc(100vh-140px)] flex flex-col space-y-4">
            {title && (
                <PageHeader
                    title={title}
                    subtitle={subtitle}
                    icon={LayoutGrid}
                    actions={(
                        <span className="px-2.5 py-1 rounded-full bg-slate-900 text-white text-[10px] tracking-widest font-bold" aria-label={`${totalCount} tasks`}>
                            {totalCount}
                        </span>
                    )}
                />
            )}

            {/* Scope selectors + actions */}
            <div className="flex flex-col md:flex-row justify-between items-start md:items-center gap-4 px-1">
                <div className="flex flex-col md:flex-row items-center gap-3 w-full md:w-auto">
                    {!projectId && (
                        <CustomSelect
                            value={selectedProjectId}
                            onChange={(val) => {
                                setSelectedProjectId(val);
                                setSelectedSprintId('all');
                            }}
                            options={[
                                { label: 'All Projects', value: 'all' },
                                ...projects.map((p) => ({ label: p.name, value: p.id })),
                            ]}
                            placeholder="Filter by Project"
                            className="w-full md:w-64"
                            portal={false}
                            leftIcon={<Briefcase size={14} className="text-slate-400" />}
                        />
                    )}
                    {(projectId || selectedProjectId !== 'all') && sprints.length > 0 && (
                        <CustomSelect
                            value={selectedSprintId}
                            onChange={(val) => setSelectedSprintId(val)}
                            options={[
                                { label: 'All Sprints', value: 'all' },
                                ...sprints.map((s) => ({ label: `${s.name} (${s.status})`, value: s.id })),
                            ]}
                            placeholder="Filter by Sprint"
                            className="w-full md:w-64"
                            portal={false}
                            leftIcon={<LayoutGrid size={14} className="text-slate-400" />}
                        />
                    )}
                </div>

                <div className="flex items-center gap-2 w-full md:w-auto justify-end flex-wrap">
                    <div role="group" aria-label="Task view" className={`inline-flex items-center rounded-md p-0.5 ${isGlass ? 'glass-panel' : 'bg-slate-100'}`}>
                        <button
                            type="button"
                            onClick={() => setView('board')}
                            aria-pressed={view === 'board'}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[10px] font-black uppercase tracking-wider transition-colors ${view === 'board' ? (isGlass ? 'glass-card text-[color:var(--glass-text)]' : 'bg-white text-slate-900 shadow-sm') : (isGlass ? 'text-[color:var(--glass-text-muted)] hover:text-[color:var(--glass-text)]' : 'text-slate-500 hover:text-slate-800')}`}
                        >
                            <LayoutGrid size={13} aria-hidden="true" /> Board
                        </button>
                        <button
                            type="button"
                            onClick={() => setView('list')}
                            aria-pressed={view === 'list'}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[10px] font-black uppercase tracking-wider transition-colors ${view === 'list' ? (isGlass ? 'glass-card text-[color:var(--glass-text)]' : 'bg-white text-slate-900 shadow-sm') : (isGlass ? 'text-[color:var(--glass-text-muted)] hover:text-[color:var(--glass-text)]' : 'text-slate-500 hover:text-slate-800')}`}
                        >
                            <ListIcon size={13} aria-hidden="true" /> List
                        </button>
                    </div>
                    <TaskExportButton
                        context={{
                            projectId: projectId || selectedProjectId,
                            sprintId: selectedSprintId,
                            filters,
                            members: exportMembers,
                            includeProjectColumn: !projectId,
                        }}
                    />
                    {canCreate && (
                        <button
                            type="button"
                            onClick={() => openTask('new')}
                            className="btn-primary flex items-center gap-2 text-[10px] whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> {projectId ? 'New Issue' : 'New Task'}
                        </button>
                    )}
                </div>
            </div>

            <TaskFilterBar
                filters={filters}
                members={members}
                onFilterChange={(key, val) => setFilters((prev) => ({ ...prev, [key]: val }))}
                onClearFilters={() => setFilters({ ...DEFAULT_TASK_FILTERS })}
                actions={(
                    <SavedViewsMenu
                        filters={savedViewFilters}
                        canSave={hasActiveFilters}
                        onApply={handleApplySavedView}
                        activeViewId={activeSavedViewId}
                    />
                )}
            />

            {/* Bulk actions bar */}
            {selectedTaskIds.length > 0 && canUpdate && (
                <div
                    role="region"
                    aria-label="Bulk actions"
                    className={`fixed bottom-6 right-6 z-50 bg-white border border-slate-200 shadow-xl rounded-lg px-4 py-3 flex items-center gap-2 animate-in slide-in-from-bottom-4 flex-wrap max-w-[calc(100vw-3rem)]${isGlass ? ' glass-card' : ''}`}
                >
                    <span className="text-xs font-bold text-slate-700 mr-1">{selectedTaskIds.length} selected</span>
                    <button type="button" onClick={() => setBulkDialog('status')} className="btn-primary text-[10px]">Status</button>
                    <button
                        type="button"
                        onClick={() => { setBulkDialog('assignee'); setBulkAssigneeId(''); }}
                        disabled={memberOptions.length === 0}
                        className="px-3 py-2 rounded-md bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-[10px] font-black uppercase tracking-wider text-slate-600"
                    >
                        Assignee
                    </button>
                    <button
                        type="button"
                        onClick={() => { setBulkDialog('sprint'); setBulkSprintId(''); }}
                        disabled={!boardContextProjectId || sprints.length === 0}
                        title={!boardContextProjectId ? 'Select a project to set sprint' : undefined}
                        className="px-3 py-2 rounded-md bg-slate-100 hover:bg-slate-200 disabled:opacity-40 text-[10px] font-black uppercase tracking-wider text-slate-600"
                    >
                        Sprint
                    </button>
                    <button
                        type="button"
                        onClick={() => setBulkDialog('priority')}
                        className="px-3 py-2 rounded-md bg-slate-100 hover:bg-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-600"
                    >
                        Priority
                    </button>
                    {canDelete && (
                        <button
                            type="button"
                            onClick={handleBulkDelete}
                            disabled={isBulkApplying}
                            className="px-3 py-2 rounded-md bg-rose-50 hover:bg-rose-100 text-rose-600 text-[10px] font-black uppercase tracking-wider"
                        >
                            Delete
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setSelectedTaskIds([])}
                        className="text-[10px] font-bold text-slate-500 hover:text-slate-900 px-2"
                    >
                        Clear
                    </button>
                </div>
            )}

            {/* Bulk edit dialog */}
            <Dialog
                isOpen={bulkDialog !== null}
                onClose={() => setBulkDialog(null)}
                title={shownBulkDialog === 'status'
                    ? 'Update Status'
                    : shownBulkDialog === 'assignee'
                        ? 'Add Assignee'
                        : shownBulkDialog === 'sprint'
                            ? 'Set Sprint'
                            : 'Set Priority'}
                maxWidth="sm"
            >
                {shownBulkDialog === 'status' && (
                    <div className="space-y-2">
                        {columnDefs.map((column) => (
                            <button
                                key={column.id}
                                type="button"
                                onClick={() => handleBulkStatus(column.id)}
                                disabled={isBulkApplying}
                                className="w-full text-left px-3 py-2 text-xs font-bold hover:bg-slate-50 rounded transition-colors disabled:opacity-50"
                            >
                                {column.title}
                            </button>
                        ))}
                    </div>
                )}

                {shownBulkDialog === 'assignee' && (
                    <>
                        <CustomSelect
                            value={bulkAssigneeId}
                            onChange={setBulkAssigneeId}
                            options={[{ label: 'Select member', value: '' }, ...memberOptions]}
                            placeholder="Select member"
                            className="w-full mb-4"
                        />
                        <button
                            type="button"
                            onClick={handleBulkAssignee}
                            disabled={!bulkAssigneeId || isBulkApplying}
                            className="btn-primary w-full disabled:opacity-50"
                        >
                            {isBulkApplying ? 'Applying…' : 'Add assignee'}
                        </button>
                    </>
                )}

                {shownBulkDialog === 'sprint' && (
                    <>
                        <CustomSelect
                            value={bulkSprintId}
                            onChange={setBulkSprintId}
                            options={[
                                { label: 'Backlog (no sprint)', value: '' },
                                ...sprints.map((s) => ({ label: `${s.name} (${s.status})`, value: s.id })),
                            ]}
                            placeholder="Select sprint"
                            className="w-full mb-4"
                        />
                        <button
                            type="button"
                            onClick={handleBulkSprint}
                            disabled={isBulkApplying}
                            className="btn-primary w-full disabled:opacity-50"
                        >
                            {isBulkApplying ? 'Applying…' : 'Set sprint'}
                        </button>
                    </>
                )}

                {shownBulkDialog === 'priority' && (
                    <>
                        <CustomSelect
                            value={bulkPriority}
                            onChange={setBulkPriority}
                            options={PRIORITY_OPTIONS}
                            placeholder="Select priority"
                            className="w-full mb-4"
                        />
                        <button
                            type="button"
                            onClick={handleBulkPriority}
                            disabled={isBulkApplying}
                            className="btn-primary w-full disabled:opacity-50"
                        >
                            {isBulkApplying ? 'Applying…' : 'Set priority'}
                        </button>
                    </>
                )}

                <button
                    type="button"
                    onClick={() => setBulkDialog(null)}
                    className="w-full mt-4 text-xs font-bold text-slate-500 hover:text-slate-800"
                >
                    Cancel
                </button>
            </Dialog>

            {/* Board / List */}
            {view === 'board' && !workflowReady ? (
                <div
                    className="flex-1 flex gap-4 overflow-x-auto pb-4"
                    aria-busy="true"
                    aria-label="Loading workflow statuses"
                >
                    {LEGACY_COLUMN_IDS.map((id) => (
                        <div key={id} className={`kanban-column flex-shrink-0 w-80 flex flex-col gap-3 rounded-xl bg-slate-50/50 border border-slate-200/60 p-4${isGlass ? ' glass-panel' : ''}`}>
                            <div className="h-4 w-24 shimmer rounded" aria-hidden="true" />
                            <TaskCardSkeleton />
                            <TaskCardSkeleton />
                        </div>
                    ))}
                </div>
            ) : view === 'board' ? (
                <DragDropContext
                    onDragStart={() => setIsBoardDragging(true)}
                    onDragEnd={(result) => {
                        setIsBoardDragging(false);
                        void onDragEnd(result);
                    }}
                >
                    <div className={`kanban-board flex-1 flex gap-4 overflow-x-auto pb-4 custom-scrollbar ${isBoardDragging ? 'is-dragging-board' : ''}`}>
                        {columnDefs.map((colDef) => {
                            const colId = colDef.id;
                            // Legacy columns keep their token classes; project-defined
                            // statuses render their configured hex via inline style.
                            const legacy = colDef.color ? undefined : COLUMNS[colId as ColumnId];
                            const borderClass = legacy ? legacy.color.split(' ').filter((c) => c.startsWith('border')).join(' ') : '';
                            const textClass = legacy ? legacy.color.split(' ').filter((c) => c.startsWith('text')).join(' ') : 'text-slate-700';
                            const colTasks = columns[colId] || [];
                            return (
                                <section
                                    key={colId}
                                    aria-label={colDef.title}
                                    className={`kanban-column flex-shrink-0 w-80 flex flex-col h-full rounded-xl bg-slate-50/50 border border-slate-200/60${isGlass ? ' glass-panel' : ''}`}
                                >
                                    <div
                                        className={`p-4 border-b ${borderClass} flex justify-between items-center rounded-t-xl ${isGlass ? 'bg-transparent' : 'bg-white/50 backdrop-blur-sm'}`}
                                        style={colDef.color ? { borderBottomColor: colDef.color } : undefined}
                                    >
                                        <div className="flex items-center gap-2 min-w-0">
                                            <input
                                                type="checkbox"
                                                className="cursor-pointer"
                                                aria-label={`Select all tasks in ${colDef.title}`}
                                                checked={colTasks.length > 0 && colTasks.every((t) => selectedTaskIds.includes(t.id))}
                                                onChange={(e) => toggleColumnSelection(colId, e.target.checked)}
                                            />
                                            {colDef.color && (
                                                <span
                                                    className="h-2 w-2 rounded-full shrink-0"
                                                    style={{ backgroundColor: colDef.color }}
                                                    aria-hidden="true"
                                                />
                                            )}
                                            <h3 className={`font-black text-[11px] uppercase tracking-widest ${textClass}`}>
                                                {colDef.title}
                                            </h3>
                                            <KanbanCountBadge count={taskCounts[colId] ?? colTasks.length} />
                                        </div>
                                        {canCreate && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setQuickAddColumn((prev) => (prev === colId ? null : colId));
                                                    setQuickAddTitle('');
                                                }}
                                                aria-label={`Add task to ${colDef.title}`}
                                                aria-expanded={quickAddColumn === colId}
                                                className="p-1 rounded text-slate-400 hover:text-primary-600 hover:bg-white transition-colors"
                                            >
                                                <Plus size={14} aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>

                                    {quickAddColumn === colId && (
                                        <div className="px-3 pt-3">
                                            <input
                                                autoFocus
                                                value={quickAddTitle}
                                                onChange={(e) => setQuickAddTitle(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') { e.preventDefault(); void handleQuickAdd(colId); }
                                                    if (e.key === 'Escape') { setQuickAddColumn(null); setQuickAddTitle(''); }
                                                }}
                                                placeholder="Task title, Enter to add…"
                                                aria-label={`New task title for ${colDef.title}`}
                                                className="ent-input w-full text-xs"
                                            />
                                        </div>
                                    )}

                                    <StrictModeDroppable
                                        droppableId={colId}
                                        isDropDisabled={!canUpdate}
                                        renderClone={renderTaskClone}
                                    >
                                        {(provided, snapshot) => (
                                            <div
                                                ref={provided.innerRef}
                                                {...provided.droppableProps}
                                                className={columnDroppableClass(snapshot.isDraggingOver)}
                                            >
                                                {colTasks.map((task, index) => (
                                                    <KanbanTaskCard
                                                        key={task.id}
                                                        task={task}
                                                        index={index}
                                                        isSelected={selectedTaskIds.includes(task.id)}
                                                        isMenuOpen={activeMenuId === task.id}
                                                        isDragDisabled={!canUpdate}
                                                        showProjectTag={!projectId && selectedProjectId === 'all'}
                                                        onSelect={toggleTaskSelection}
                                                        onOpen={openTask}
                                                        onMenuToggle={handleMenuToggle}
                                                        onQuickLog={handleQuickLog}
                                                        moveOptions={moveOptions}
                                                        onMove={canUpdate ? handleMoveTask : undefined}
                                                    />
                                                ))}

                                                {colTasks.length === 0 && !colPagination[colId]?.loading && (
                                                    <KanbanColumnEmpty isDraggingOver={snapshot.isDraggingOver} />
                                                )}

                                                {colPagination[colId]?.loading && colTasks.length === 0 && (
                                                    <>
                                                        <TaskCardSkeleton />
                                                        <TaskCardSkeleton />
                                                        <TaskCardSkeleton />
                                                    </>
                                                )}

                                                <LoadMoreTrigger colId={colId} loadMore={loadMoreTasks} pagination={colPagination} />
                                                {provided.placeholder}
                                            </div>
                                        )}
                                    </StrictModeDroppable>
                                </section>
                            );
                        })}
                    </div>
                </DragDropContext>
            ) : (
                <div className="flex-1 flex flex-col min-h-0 ent-card overflow-hidden">
                    <div className="flex-1 overflow-auto">
                        <table className="ent-table">
                            <caption className="sr-only">Tasks matching the current filters</caption>
                            <thead>
                                <tr>
                                    <th scope="col" className="w-8">
                                        <input
                                            type="checkbox"
                                            aria-label="Select all tasks on this page"
                                            checked={listTasks.length > 0 && listTasks.every((t) => selectedTaskIds.includes(t.id))}
                                            onChange={(e) => {
                                                const ids = listTasks.map((t) => t.id);
                                                setSelectedTaskIds((prev) => e.target.checked
                                                    ? Array.from(new Set([...prev, ...ids]))
                                                    : prev.filter((id) => !ids.includes(id)));
                                            }}
                                        />
                                    </th>
                                    <th scope="col">Title</th>
                                    <th scope="col">Status</th>
                                    <th scope="col">Priority</th>
                                    <th scope="col">Assignee</th>
                                    <th scope="col" className="text-right">Due</th>
                                    <th scope="col" className="text-right">Points</th>
                                </tr>
                            </thead>
                            <tbody>
                                {listPagination.loading && listTasks.length === 0 && <ListSkeletonRows />}

                                {!listPagination.loading && listTasks.length === 0 && (
                                    <tr>
                                        <td colSpan={7} className="text-center py-12 text-slate-400">
                                            <p className="text-xs font-bold uppercase tracking-widest">No tasks match these filters</p>
                                            <p className="text-[11px] mt-1 normal-case tracking-normal font-medium">Try clearing a filter or switching project.</p>
                                        </td>
                                    </tr>
                                )}

                                {listTasks.map((task) => (
                                    <tr
                                        key={task.id}
                                        tabIndex={0}
                                        onClick={() => openTask(task.id)}
                                        onKeyDown={(e) => {
                                            if (e.target !== e.currentTarget) return;
                                            if (e.key === 'Enter' || e.key === ' ') {
                                                e.preventDefault();
                                                openTask(task.id);
                                            }
                                        }}
                                        className="cursor-pointer focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-inset"
                                    >
                                        <td onClick={(e) => e.stopPropagation()}>
                                            <input
                                                type="checkbox"
                                                checked={selectedTaskIds.includes(task.id)}
                                                onChange={() => toggleTaskSelection(task.id)}
                                                aria-label={`Select ${task.title}`}
                                            />
                                        </td>
                                        <td>
                                            <div className="flex flex-col min-w-0">
                                                <span className="text-[11px] font-bold text-slate-900 truncate max-w-[26rem]">{task.title}</span>
                                                {!projectId && task.project && (
                                                    <span className="text-[8px] font-black text-slate-400 uppercase tracking-widest">{task.project.name}</span>
                                                )}
                                            </div>
                                        </td>
                                        <td><TaskStatusBadge status={task.status} definition={columnById[task.status]} /></td>
                                        <td>
                                            <span className={`text-[9px] font-black uppercase tracking-wider px-1.5 py-0.5 rounded border ${priorityBadgeClass(task.priority)}`}>
                                                {task.priority}
                                            </span>
                                        </td>
                                        <td>
                                            <span className="text-[10px] font-bold text-slate-600">
                                                {task.assignee ? `${task.assignee.firstName} ${task.assignee.lastName}` : 'Unassigned'}
                                            </span>
                                        </td>
                                        <td className="text-right tabular-nums whitespace-nowrap">
                                            {task.dueDate ? formatTaskDueDate(task.dueDate) : '—'}
                                        </td>
                                        <td className="text-right tabular-nums">
                                            {task.storyPoints ? task.storyPoints : '—'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <footer className={`flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-100${isGlass ? ' glass-panel' : ' bg-white'}`}>
                        <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest" aria-live="polite">
                            Page {listPagination.page} of {listPagination.totalPages} · {listPagination.totalTasks} tasks
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedTaskIds([]);
                                    void fetchListTasks(listPagination.page - 1);
                                }}
                                disabled={listPagination.page <= 1 || listPagination.loading}
                                className="px-3 py-1.5 rounded-md border border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"
                            >
                                Prev
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedTaskIds([]);
                                    void fetchListTasks(listPagination.page + 1);
                                }}
                                disabled={listPagination.page >= listPagination.totalPages || listPagination.loading}
                                className="px-3 py-1.5 rounded-md border border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:pointer-events-none"
                            >
                                Next
                            </button>
                        </div>
                    </footer>
                </div>
            )}

            {isDetailOpen && selectedTaskId && (
                <TaskDrawer
                    taskId={selectedTaskId}
                    projectId={projectId || (selectedProjectId !== 'all' ? selectedProjectId : undefined)}
                    onClose={handleCloseDrawer}
                    onUpdate={scheduleRefresh}
                    canUpdate={canUpdate}
                    canCreate={canCreate}
                />
            )}

            <BulkTimeLogModal
                open={isBulkLogOpen}
                onClose={() => {
                    setIsBulkLogOpen(false);
                    setQuickLogTask(null);
                    void fetchAllColumns();
                }}
                defaultEntry={{
                    projectId: (quickLogTask as BoardTask | null)?.projectId || projectId || (selectedProjectId !== 'all' ? selectedProjectId : undefined),
                    taskId: quickLogTask?.id,
                    taskTitle: quickLogTask?.title,
                }}
            />

            {/* Per-card dropdown menu */}
            {activeMenuId && (
                <Portal>
                    <div
                        role="menu"
                        className={`fixed z-[9999] rounded-md shadow-2xl w-40 overflow-hidden animate-in fade-in zoom-in duration-75 ${isGlass ? 'glass-overlay' : 'bg-white border border-slate-100'}`}
                        style={{ top: menuPosition.top, left: menuPosition.left }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="py-1">
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => openTask(activeMenuId)}
                                className="w-full text-left px-3 py-2 text-[10px] font-black uppercase text-slate-600 hover:bg-slate-50 flex items-center gap-2 transition-colors"
                            >
                                <Edit2 size={12} className="text-sky-500" aria-hidden="true" /> Edit Detail
                            </button>
                            {canCreate && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        const task = allLoadedTasks.find((t) => t.id === activeMenuId);
                                        if (task) void handleDuplicateTask(task);
                                    }}
                                    className="w-full text-left px-3 py-2 text-[10px] font-black uppercase text-slate-600 hover:bg-slate-50 flex items-center gap-2 transition-colors"
                                >
                                    <Copy size={12} className="text-violet-500" aria-hidden="true" /> Duplicate
                                </button>
                            )}
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    const task = allLoadedTasks.find((t) => t.id === activeMenuId);
                                    if (task) handleCopyLink(task);
                                }}
                                className="w-full text-left px-3 py-2 text-[10px] font-black uppercase text-slate-600 hover:bg-slate-50 flex items-center gap-2 transition-colors"
                            >
                                <LinkIcon size={12} className="text-emerald-500" aria-hidden="true" /> Copy Link
                            </button>
                            {canDelete && (
                                <>
                                    <div className="h-[1px] bg-slate-50 my-1" />
                                    <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                            const task = allLoadedTasks.find((t) => t.id === activeMenuId);
                                            if (task) {
                                                setTaskToDelete(task);
                                                setActiveMenuId(null);
                                            }
                                        }}
                                        className="w-full text-left px-3 py-2 text-[10px] font-black uppercase text-rose-500 hover:bg-rose-50 flex items-center gap-2 transition-colors"
                                    >
                                        <Trash2 size={12} aria-hidden="true" /> Delete Issue
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                </Portal>
            )}

            {/* Single-task delete confirmation */}
            <ConfirmDialog
                isOpen={!!taskToDelete}
                onClose={() => setTaskToDelete(null)}
                onConfirm={handleDeleteTask}
                title="Delete Issue"
                message={`Are you sure you want to delete "${taskToDelete?.title}"? This action cannot be undone.`}
                confirmText="Delete Issue"
                cancelText="Cancel"
                type="danger"
                isLoading={isDeleting}
            />
        </div>
    );
}

export default TaskBoard;
