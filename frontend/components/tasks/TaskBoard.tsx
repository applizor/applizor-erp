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
import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    DragDropContext,
    Draggable,
    DraggableProvided,
    DraggableRubric,
    DraggableStateSnapshot,
    DropResult,
} from '@hello-pangea/dnd';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import dynamic from 'next/dynamic';
import {
    Briefcase, Copy, Edit2, GripVertical, LayoutGrid, Link as LinkIcon, List as ListIcon, Plus, RotateCcw, Trash2, Upload,
} from 'lucide-react';
import {
    TaskFilterBar, DEFAULT_TASK_FILTERS, buildTaskDateQueryParams,
    type TaskBoardFilters, type TaskDatePreset,
} from '@/components/tasks/TaskFilterBar';
import { ExportButton } from '@/components/import-export/ExportButton';
import { ImportDialog } from '@/components/import-export/ImportDialog';
import { SavedViewsMenu } from '@/components/tasks/SavedViewsMenu';
import { KanbanBoardScroller } from '@/components/tasks/KanbanBoardScroller';
import {
    KanbanTaskCard, KanbanColumnEmpty, columnDroppableClass,
    createKanbanTaskCloneRenderer, KanbanCountBadge,
    formatTaskDueDate, priorityBadgeClass, type KanbanTask,
} from '@/components/tasks/KanbanTaskCard';
import { BoardCommentsDialog } from '@/components/tasks/BoardCommentsDialog';
import {
    InlineAssigneeMenu, InlinePriorityMenu, InlineQuickComment, InlineStatusMenu,
    extractTaskAssignees, type TaskRowAssignee, type TaskRowClientAssignee,
    type TaskRowClientMemberOption, type TaskRowMemberOption, type TaskRowStatusOption,
} from '@/components/tasks/TaskRowControls';
import { getProjectClientMembers } from '@/lib/api/portal-team';
import BulkTimeLogModal from '@/components/hrms/timesheets/BulkTimeLogModal';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import Portal from '@/components/ui/Portal';
import { StrictModeDroppable } from '@/components/ui/StrictModeDroppable';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';
import { useAuth } from '@/context/AuthContext';
import { useUserTaskOrder } from '@/hooks/useUserTaskOrder';
import {
    applyUserTaskOrder,
    computeReorderedTaskRanks,
    computeTopColumnRank,
    normalizeOrderScopeKey,
    type TaskOrderViewMode,
    type UserTaskOrderState,
} from '@/lib/task-user-order';
import {
    getRequestBadge,
    readSeenMapStorage,
    writeSeenMapStorage,
    type SeenRequestsMap,
} from '@/lib/api/api-workspace-badges';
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
    'todo': { label: 'To Do', className: 'bg-[#eef2f6] text-[#475569] border-transparent', dot: 'bg-[#64748b]' },
    'in-progress': { label: 'In Progress', className: 'bg-[#e8f2ff] text-[#1d4ed8] border-transparent', dot: 'bg-[#2563eb]' },
    'review': { label: 'Review', className: 'bg-[#f1ebff] text-[#6d28d9] border-transparent', dot: 'bg-[#7c3aed]' },
    'done': { label: 'Done', className: 'bg-[#e6f7ee] text-[#15803d] border-transparent', dot: 'bg-[#16a34a]' },
};

const PRIORITY_OPTIONS = [
    { label: 'Low', value: 'low' },
    { label: 'Medium', value: 'medium' },
    { label: 'High', value: 'high' },
    { label: 'Urgent', value: 'urgent' },
];

const PAGE_SIZE = 25;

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

/** One board column page in the React Query board cache. */
interface BoardColumnData {
    tasks: BoardTask[];
    page: number;
    totalPages: number;
}

/** Shape cached under the board query key. */
interface BoardQueryData {
    columns: Record<string, BoardColumnData>;
    /** Timestamp of the last fetch that had at least one failing column (0 = clean). */
    failedAt: number;
}

function sortByUpdatedAtDesc<T extends { updatedAt?: string }>(tasks: T[]): T[] {
    return [...tasks].sort((a, b) => {
        const aTime = a.updatedAt ? new Date(a.updatedAt).getTime() : 0;
        const bTime = b.updatedAt ? new Date(b.updatedAt).getTime() : 0;
        return bTime - aTime;
    });
}

/**
 * Pagination ke beech board shift ho jaye to same task do pages me aa sakta hai.
 * Id se merge karo (naya row jeetta hai) taaki duplicate React keys na banein.
 */
function mergeTasksById<T extends { id: string }>(existing: T[], incoming: T[]): T[] {
    const byId = new Map<string, T>();
    for (const task of existing) byId.set(task.id, task);
    for (const task of incoming) byId.set(task.id, task);
    return Array.from(byId.values());
}

export function TaskStatusBadge({ status, definition }: { status: string; definition?: BoardColumn }) {
    const meta = STATUS_BADGE[status] || {
        className: 'bg-slate-100 text-slate-600 border-slate-200',
        dot: 'bg-slate-400',
    };
    // Project workflow name wins; unknown keys fall back to a humanised key.
    const label = definition?.title || fallbackStatusLabel(status);
    return (
        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold ${meta.className}`}>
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
                    <span className="text-xs font-medium">Loading...</span>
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
                    <td colSpan={8} className="py-2.5">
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

    // Per-user prefs for this board (view mode + seen tasks for NEW badges).
    const { user: authUser } = useAuth();
    const currentUserKey = authUser?.id ? String(authUser.id) : 'anon';
    const taskSeenStorageKey = `task_seen_requests:${currentUserKey}`;

    const toast = useToast();
    const queryClient = useQueryClient();
    const { confirm } = useConfirm();
    const { socket } = useSocket();
    const globalPermissions = usePermission();

    // --- Scope / filter state ---------------------------------------------
    const [selectedProjectId, setSelectedProjectId] = useState<string>('all');
    const [selectedSprintId, setSelectedSprintId] = useState<string>('all');
    const [filters, setFilters] = useState<TaskBoardFilters>({ ...DEFAULT_TASK_FILTERS });

    // Project details: permissions + members for the project scope.
    const { data: projectData } = useQuery({
        queryKey: ['project', projectId],
        queryFn: () => api.get(`/projects/${projectId}`).then((res) => res.data),
        enabled: Boolean(projectId),
    });
    const project: Record<string, any> | null = projectId ? (projectData ?? null) : null;
    const projectPermissions = useProjectPermissions(project);

    const canRead = isProjectScope
        ? projectPermissions.can('tasks', 'view')
        : globalPermissions.can('ProjectTask', 'read');
    const canCreate = isProjectScope
        ? projectPermissions.can('tasks', 'create')
        : globalPermissions.can('ProjectTask', 'create');
    const canUpdate = isProjectScope
        ? projectPermissions.can('tasks', 'edit')
        : globalPermissions.can('ProjectTask', 'update');
    const canDelete = isProjectScope
        ? projectPermissions.can('tasks', 'delete')
        : globalPermissions.can('ProjectTask', 'delete');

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

    // --- Workflow statuses (project scope or selected global project filter) --
    // `null` = still loading; `[]` = loaded but empty (legacy columns fallback).
    const workflowProjectId = projectId || (selectedProjectId !== 'all' ? selectedProjectId : '');
    const { data: workflowStatusesData } = useQuery({
        queryKey: ['project-statuses', workflowProjectId],
        queryFn: () => projectStatusesApi.list(workflowProjectId)
            .then((list) => (Array.isArray(list) ? list : []))
            // A failed workflow fetch must not block the board: legacy columns.
            .catch(() => [] as ProjectStatusRecord[]),
        enabled: Boolean(workflowProjectId),
    });
    const workflowStatuses: ProjectStatusRecord[] | null = workflowProjectId
        ? (workflowStatusesData ?? null)
        : null;

    const workflowReady = !workflowProjectId || workflowStatuses !== null;

    // Project-defined statuses (order sorted) become the columns; the global
    // "All Projects" view and projects without statuses keep the legacy four columns.
    const columnDefs = useMemo<BoardColumn[]>(() => {
        const statuses = workflowProjectId && workflowStatuses && workflowStatuses.length > 0
            ? [...workflowStatuses].sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
            : null;
        if (!statuses) return LEGACY_COLUMNS;
        return statuses.map((status) => ({
            id: status.key,
            title: status.name,
            color: status.color,
            category: status.category,
        }));
    }, [workflowProjectId, workflowStatuses]);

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
    const inlineStatusOptions = useMemo<TaskRowStatusOption[]>(
        () => columnDefs.map((column) => ({
            value: column.id,
            label: column.title,
            color: column.color,
        })),
        [columnDefs]
    );
    const rowMembersCacheRef = useRef<Map<string, TaskRowMemberOption[]>>(new Map());
    const loadMembersForProject = useCallback(async (pid?: string | null): Promise<TaskRowMemberOption[]> => {
        if (!pid) return [];
        const cached = rowMembersCacheRef.current.get(pid);
        if (cached) return cached;
        try {
            const res = await api.get(`/projects/${pid}`);
            const raw = Array.isArray(res.data?.members) ? res.data.members : [];
            const mapped: TaskRowMemberOption[] = raw
                .filter((m: any) => m?.employee?.userId)
                .map((m: any) => ({
                    userId: m.employee.userId,
                    firstName: m.employee.firstName || '',
                    lastName: m.employee.lastName || '',
                }));
            rowMembersCacheRef.current.set(pid, mapped);
            return mapped;
        } catch {
            return [];
        }
    }, []);

    const rowClientMembersCacheRef = useRef<Map<string, TaskRowClientMemberOption[]>>(new Map());
    const loadClientMembersForProject = useCallback(async (pid?: string | null): Promise<TaskRowClientMemberOption[]> => {
        if (!pid) return [];
        const cached = rowClientMembersCacheRef.current.get(pid);
        if (cached) return cached;
        try {
            const list = await getProjectClientMembers(pid);
            const mapped: TaskRowClientMemberOption[] = (Array.isArray(list) ? list : [])
                .filter((m) => m?.clientTeamMemberId)
                .map((m) => ({
                    id: m.clientTeamMemberId,
                    name: m.clientTeamMember?.name || 'Client member',
                    email: m.clientTeamMember?.email || '',
                }));
            rowClientMembersCacheRef.current.set(pid, mapped);
            return mapped;
        } catch {
            return [];
        }
    }, []);

    const projectStatusesCacheRef = useRef<Map<string, TaskRowStatusOption[]>>(new Map());
    const loadStatusOptionsForProject = useCallback(async (pid?: string | null): Promise<TaskRowStatusOption[]> => {
        if (!pid) return [];
        const cached = projectStatusesCacheRef.current.get(pid);
        if (cached) return cached;
        try {
            const list = await projectStatusesApi.list(pid);
            const mapped: TaskRowStatusOption[] = Array.isArray(list) && list.length > 0
                ? [...list]
                      .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
                      .map((s) => ({ value: s.key, label: s.name, color: s.color }))
                : [];
            projectStatusesCacheRef.current.set(pid, mapped);
            return mapped;
        } catch {
            return [];
        }
    }, []);

    // --- List state --------------------------------------------------------
    const [listPage, setListPage] = useState(1);

    // --- Drawer / modal state ---------------------------------------------
    const [isDetailOpen, setIsDetailOpen] = useState(false);
    const [selectedTaskId, setSelectedTaskId] = useState<string | null>(null);
    const [commentsTask, setCommentsTask] = useState<KanbanTask | null>(null);

    // Tasks NEW badge: seen when the detail drawer opens (or right after the
    // current user creates/duplicates the task).
    const [seenTasks, setSeenTasks] = useState<SeenRequestsMap>({});

    useEffect(() => {
        setSeenTasks(readSeenMapStorage(taskSeenStorageKey));
    }, [taskSeenStorageKey]);

    const markTaskSeen = useCallback((taskId: string) => {
        if (!taskId || taskId === 'new') return;
        setSeenTasks((prev) => {
            if (prev[taskId]) return prev;
            const next = { ...prev, [taskId]: Date.now() };
            writeSeenMapStorage(taskSeenStorageKey, next);
            return next;
        });
    }, [taskSeenStorageKey]);

    useEffect(() => {
        if (selectedTaskId && selectedTaskId !== 'new') markTaskSeen(selectedTaskId);
    }, [selectedTaskId, markTaskSeen]);

    // Per-user drag ordering (strictly isolated per user + synced server-side
    // alongside instant localStorage cache — never mutates shared task order).
    const orderActorKey = authUser?.id ? `staff:${authUser.id}` : 'anon';
    const orderScopeRaw = projectId || selectedProjectId;
    const orderScopeKey = normalizeOrderScopeKey(orderScopeRaw);
    const legacyBoardOrderKey = `task_board_order:${currentUserKey}:${orderScopeRaw}`;
    const legacyListOrderKey = `task_list_order:${currentUserKey}:${orderScopeRaw}`;

    const loadStaffUserOrder = useCallback(
        (scope: string, mode: TaskOrderViewMode) =>
            tasksApi.getUserOrder(scope, mode as 'board' | 'list'),
        [],
    );
    const saveStaffUserOrder = useCallback(
        (scope: string, mode: TaskOrderViewMode, state: UserTaskOrderState) =>
            tasksApi.putUserOrder(scope, mode as 'board' | 'list', state),
        [],
    );

    const {
        orderState: boardOrder,
        hasCustomOrder: hasBoardCustomOrder,
        commitOrder: commitBoardOrder,
        resetOrder: resetBoardOrder,
    } = useUserTaskOrder({
        actorKey: orderActorKey,
        scopeKey: orderScopeKey,
        viewMode: 'board',
        legacyStorageKey: legacyBoardOrderKey,
        enabled: Boolean(authUser?.id),
        loadRemote: loadStaffUserOrder,
        saveRemote: saveStaffUserOrder,
    });

    const {
        orderState: listOrder,
        hasCustomOrder: hasListCustomOrder,
        commitOrder: commitListOrder,
        resetOrder: resetListOrder,
    } = useUserTaskOrder({
        actorKey: orderActorKey,
        scopeKey: orderScopeKey,
        viewMode: 'list',
        legacyStorageKey: legacyListOrderKey,
        enabled: Boolean(authUser?.id),
        loadRemote: loadStaffUserOrder,
        saveRemote: saveStaffUserOrder,
    });

    const [drawerFocusActivity, setDrawerFocusActivity] = useState(false);
    const [isBulkLogOpen, setIsBulkLogOpen] = useState(false);
    const [isImportOpen, setIsImportOpen] = useState(false);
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

    const boardQueryKey = useMemo(
        () => ['tasks', 'board', baseParams, columnIds],
        [baseParams, columnIds]
    );
    const countsQueryKey = useMemo(() => ['tasks', 'counts', baseParams], [baseParams]);
    const listQueryKey = useMemo(
        () => ['tasks', 'list', baseParams, { page: listPage }],
        [baseParams, listPage]
    );

    const boardEnabled = view === 'board' && workflowReady;
    const {
        data: boardData,
        isPending: boardIsPending,
        isFetching: boardIsFetching,
    } = useQuery({
        queryKey: boardQueryKey,
        queryFn: async (): Promise<BoardQueryData> => {
            const results = await Promise.allSettled(columnIds.map(async (status) => {
                const res = await tasksApi.list({ ...baseParams, status, page: 1, limit: PAGE_SIZE });
                return { status, res };
            }));
            const columns: Record<string, BoardColumnData> = {};
            let failed = false;
            results.forEach((result, index) => {
                const status = columnIds[index];
                if (result.status === 'fulfilled') {
                    const { res } = result.value;
                    columns[status] = {
                        tasks: sortByUpdatedAtDesc((res.tasks || []) as BoardTask[]),
                        page: 1,
                        totalPages: res.pagination?.totalPages || 1,
                    };
                } else {
                    failed = true;
                    columns[status] = { tasks: [], page: 1, totalPages: 1 };
                }
            });
            return { columns, failedAt: failed ? Date.now() : 0 };
        },
        enabled: boardEnabled,
        placeholderData: keepPreviousData,
    });

    useEffect(() => {
        if (boardData?.failedAt) toast.error('Failed to load tasks');
    }, [boardData?.failedAt, toast]);

    const { data: taskCountsData } = useQuery({
        queryKey: countsQueryKey,
        queryFn: () => tasksApi.counts(baseParams),
        enabled: boardEnabled,
    });
    const taskCounts: Record<string, number> = useMemo(() => taskCountsData ?? {}, [taskCountsData]);

    const columns = useMemo<Record<string, BoardTask[]>>(() => {
        const map: Record<string, BoardTask[]> = {};
        for (const status of columnIds) {
            const tasks = boardData?.columns?.[status]?.tasks ?? [];
            map[status] = applyUserTaskOrder(tasks, boardOrder, (t) => `${status}:${t.id}`);
        }
        return map;
    }, [columnIds, boardData, boardOrder]);

    const columnsRef = useRef(columns);
    useEffect(() => { columnsRef.current = columns; }, [columns]);

    const [loadingMore, setLoadingMore] = useState<Record<string, boolean>>({});

    const boardLoading = boardEnabled && (boardIsPending || boardIsFetching);
    const colPagination = useMemo<PaginationMap>(() => {
        const map: PaginationMap = {};
        for (const status of columnIds) {
            const col = boardData?.columns?.[status];
            map[status] = {
                page: col?.page ?? 1,
                hasMore: col ? col.page < col.totalPages : false,
                loading: boardLoading || Boolean(loadingMore[status]),
            };
        }
        return map;
    }, [columnIds, boardData, boardLoading, loadingMore]);

    const updateBoardCache = useCallback((updater: (prev: BoardQueryData) => BoardQueryData) => {
        queryClient.setQueryData<BoardQueryData>(boardQueryKey, (prev) => (prev ? updater(prev) : prev));
    }, [queryClient, boardQueryKey]);

    const updateCountsCache = useCallback((updater: (prev: Record<string, number>) => Record<string, number>) => {
        queryClient.setQueryData<Record<string, number>>(countsQueryKey, (prev) => updater(prev ?? {}));
    }, [queryClient, countsQueryKey]);

    const invalidateTasks = useCallback(() => {
        void queryClient.invalidateQueries({ queryKey: ['tasks'] });
    }, [queryClient]);

    const loadMoreTasks = useCallback(async (status: string) => {
        const col = boardData?.columns?.[status];
        if (!col || loadingMore[status] || col.page >= col.totalPages) return;
        const nextPage = col.page + 1;
        setLoadingMore((prev) => ({ ...prev, [status]: true }));
        try {
            const res = await tasksApi.list({ ...baseParams, status, page: nextPage, limit: PAGE_SIZE });
            const newTasks = (res.tasks || []) as BoardTask[];
            queryClient.setQueryData<BoardQueryData>(boardQueryKey, (prev) => {
                if (!prev || !prev.columns[status]) return prev;
                const existing = prev.columns[status];
                return {
                    ...prev,
                    columns: {
                        ...prev.columns,
                        [status]: {
                            ...existing,
                            tasks: sortByUpdatedAtDesc(mergeTasksById(existing.tasks, newTasks)),
                            page: nextPage,
                            totalPages: res.pagination?.totalPages || existing.totalPages,
                        },
                    },
                };
            });
        } catch {
            toast.error('Failed to load tasks');
            // Stop trying this column: no further pages available.
            queryClient.setQueryData<BoardQueryData>(boardQueryKey, (prev) => {
                if (!prev || !prev.columns[status]) return prev;
                return {
                    ...prev,
                    columns: {
                        ...prev.columns,
                        [status]: { ...prev.columns[status], totalPages: prev.columns[status].page },
                    },
                };
            });
        } finally {
            setLoadingMore((prev) => ({ ...prev, [status]: false }));
        }
    }, [boardData, loadingMore, baseParams, boardQueryKey, queryClient, toast]);

    const {
        data: listData,
        isPending: listIsPending,
        isFetching: listIsFetching,
        isError: listIsError,
    } = useQuery({
        queryKey: listQueryKey,
        queryFn: () => tasksApi.list({ ...baseParams, page: listPage, limit: PAGE_SIZE }),
        enabled: view === 'list',
        placeholderData: keepPreviousData,
    });

    useEffect(() => {
        if (listIsError) toast.error('Failed to load tasks');
    }, [listIsError, toast]);

    const listTasks = useMemo(
        () => applyUserTaskOrder((listData?.tasks || []) as BoardTask[], listOrder, (t) => t.id),
        [listData, listOrder],
    );
    const listPagination = {
        page: listPage,
        totalPages: listData?.pagination?.totalPages || 1,
        totalTasks: listData?.pagination?.totalTasks || 0,
        loading: view === 'list' && (listIsPending || listIsFetching),
    };

    const listTasksById = useMemo(
        () => new Map(listTasks.map((t) => [t.id, t])),
        [listTasks],
    );

    const onListDragEnd = useCallback((result: DropResult) => {
        const { source, destination, draggableId } = result;
        if (!destination || source.index === destination.index) return;
        const nextSlice = Array.from(listTasks);
        const [moved] = nextSlice.splice(source.index, 1);
        if (!moved || moved.id !== draggableId) return;
        nextSlice.splice(destination.index, 0, moved);
        commitListOrder((prev) =>
            computeReorderedTaskRanks(nextSlice, destination.index, (t) => t.id, prev),
        );
    }, [listTasks, commitListOrder]);

    const renderListRowClone = useCallback(
        (provided: DraggableProvided, snapshot: DraggableStateSnapshot, rubric: DraggableRubric) => {
            const task = listTasksById.get(rubric.draggableId);
            if (!task) return null;
            return (
                <div
                    ref={provided.innerRef}
                    {...provided.draggableProps}
                    {...provided.dragHandleProps}
                    style={{
                        ...provided.draggableProps.style,
                        zIndex: 5000,
                    }}
                    className={`kanban-card kanban-card-clone flex items-center justify-between gap-3 rounded-xl border border-primary-300 bg-white/[0.97] px-3.5 py-2.5 shadow-xl ${
                        snapshot.isDropAnimating ? 'is-drop-animating' : 'is-dragging'
                    }`}
                >
                    <div className="flex items-center gap-2.5 min-w-0">
                        <GripVertical className="h-4 w-4 text-slate-400 shrink-0" aria-hidden="true" />
                        <span className="truncate text-[13px] font-medium text-[#0f172a]">
                            {task.title}
                        </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                        <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border capitalize ${priorityBadgeClass(task.priority)}`}>
                            {task.priority}
                        </span>
                        <TaskStatusBadge status={task.status} definition={columnById[task.status]} />
                    </div>
                </div>
            );
        },
        [listTasksById, columnById],
    );

    // Global board: project list.
    const { data: projectsData } = useQuery({
        queryKey: ['projects'],
        queryFn: () => api.get('/projects').then((res) => (Array.isArray(res.data) ? res.data : [])),
        enabled: !projectId,
    });
    const projects = useMemo(() => (projectId ? [] : (projectsData ?? [])), [projectId, projectsData]);

    // Global board: members of the selected project (shared project cache).
    const { data: selectedProjectData } = useQuery({
        queryKey: ['project', selectedProjectId],
        queryFn: () => api.get(`/projects/${selectedProjectId}`).then((res) => res.data),
        enabled: !projectId && selectedProjectId !== 'all',
    });
    const projectMembers = useMemo(() => {
        if (projectId || selectedProjectId === 'all') return [];
        const rawMembers = Array.isArray(selectedProjectData?.members) ? selectedProjectData.members : [];
        return rawMembers
            .filter((m: any) => m?.employee)
            .map((m: any) => ({
                id: m.employeeId,
                userId: m.employee.userId,
                firstName: m.employee.firstName,
                lastName: m.employee.lastName,
            }));
    }, [projectId, selectedProjectId, selectedProjectData]);

    const inlineProjectMembers = useMemo<TaskRowMemberOption[]>(() => {
        const source = projectId ? projectData : selectedProjectData;
        const raw = Array.isArray(source?.members) ? source.members : [];
        return raw
            .filter((m: any) => m?.employee?.userId)
            .map((m: any) => ({
                userId: m.employee.userId,
                firstName: m.employee.firstName || '',
                lastName: m.employee.lastName || '',
            }));
    }, [projectId, projectData, selectedProjectData]);

    const scopedClientProjectId = projectId || (selectedProjectId !== 'all' ? selectedProjectId : '');
    const { data: projectClientMembersData } = useQuery({
        queryKey: ['project-client-members', scopedClientProjectId],
        queryFn: () => getProjectClientMembers(scopedClientProjectId).catch(() => []),
        enabled: Boolean(scopedClientProjectId),
    });

    const inlineClientMembers = useMemo<TaskRowClientMemberOption[]>(() => {
        if (!scopedClientProjectId) return [];
        return (Array.isArray(projectClientMembersData) ? projectClientMembersData : [])
            .filter((m) => m?.clientTeamMemberId)
            .map((m) => ({
                id: m.clientTeamMemberId,
                name: m.clientTeamMember?.name || 'Client member',
                email: m.clientTeamMember?.email || '',
            }));
    }, [scopedClientProjectId, projectClientMembersData]);

    const sprintProjectId = projectId || (selectedProjectId !== 'all' ? selectedProjectId : '');

    const { data: sprintsData } = useQuery({
        queryKey: ['project-sprints', sprintProjectId],
        queryFn: () => api.get(`/projects/${sprintProjectId}/sprints`)
            .then((res) => (Array.isArray(res.data) ? res.data : [])),
        enabled: Boolean(sprintProjectId),
    });
    const sprints = useMemo(
        () => (sprintProjectId ? (sprintsData ?? []) : []),
        [sprintProjectId, sprintsData]
    );

    // Same reset as before: choosing the "all projects" scope clears the sprint filter.
    useEffect(() => {
        if (!projectId && selectedProjectId === 'all') setSelectedSprintId('all');
    }, [projectId, selectedProjectId]);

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

    // Clear selection when filters/scope/view change (board/list queries refetch via keys).
    useEffect(() => {
        setSelectedTaskIds([]);
    }, [baseParams, columnIds, view, workflowReady]);

    // List view always starts on page 1 when scope/filters or view change.
    useEffect(() => {
        setListPage(1);
    }, [baseParams, view]);

    // --- Deep link + URL state ---------------------------------------------
    const deepLinkedTaskId = searchParams.get('taskId');

    useEffect(() => {
        if (!deepLinkedTaskId || deepLinkedTaskId === 'undefined' || deepLinkedTaskId === 'null') return;
        setSelectedTaskId(deepLinkedTaskId);
        setIsDetailOpen(true);
    }, [deepLinkedTaskId]);

    const openTask = useCallback((taskId: string, opts?: { focusComments?: boolean }) => {
        setSelectedTaskId(taskId);
        setDrawerFocusActivity(Boolean(opts?.focusComments));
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
        setDrawerFocusActivity(false);
        if (projectId) {
            const url = new URL(window.location.href);
            url.searchParams.delete('taskId');
            window.history.replaceState(null, '', url.toString());
        }
        if (view === 'list') invalidateTasks();
    }, [projectId, view, invalidateTasks]);

    const handleInlineListPatch = useCallback(async (
        taskId: string,
        patch: { status?: string; priority?: string; assigneeIds?: string[]; clientAssigneeIds?: string[] },
        optimisticAssignees?: TaskRowAssignee[],
        optimisticClientAssignees?: TaskRowClientAssignee[]
    ) => {
        if (!canUpdate) {
            toast.error('You do not have permission to edit tasks');
            return;
        }
        const prev = queryClient.getQueryData<any>(listQueryKey);
        queryClient.setQueryData<any>(listQueryKey, (old: any) => {
            if (!old || !Array.isArray(old.tasks)) return old;
            return {
                ...old,
                tasks: old.tasks.map((t: BoardTask) => {
                    if (t.id !== taskId) return t;
                    const next: BoardTask = { ...t };
                    if (patch.status !== undefined) next.status = patch.status;
                    if (patch.priority !== undefined) next.priority = patch.priority;
                    if (optimisticAssignees !== undefined) {
                        next.assignees = optimisticAssignees.map((a) => ({ user: a }));
                        next.assignee = optimisticAssignees[0] || undefined;
                    }
                    if (optimisticClientAssignees !== undefined) {
                        next.clientAssignees = optimisticClientAssignees.map((ca) => ({
                            clientTeamMemberId: ca.clientTeamMemberId,
                            clientTeamMember: ca.clientTeamMember || undefined,
                        }));
                    }
                    return next;
                }),
            };
        });
        try {
            await tasksApi.update(taskId, patch);
            if (patch.status !== undefined) {
                void queryClient.invalidateQueries({ queryKey: ['tasks', 'counts'] });
                void queryClient.invalidateQueries({ queryKey: ['tasks', 'board'] });
            }
        } catch (error: any) {
            if (prev !== undefined) queryClient.setQueryData(listQueryKey, prev);
            toast.error(error?.response?.data?.error || 'Failed to update task');
        }
    }, [canUpdate, queryClient, listQueryKey, toast]);

    const handleInlineBoardPatch = useCallback(async (
        taskId: string,
        patch: { assigneeIds?: string[]; clientAssigneeIds?: string[]; priority?: string; type?: string },
        optimisticAssignees?: TaskRowAssignee[],
        optimisticClientAssignees?: TaskRowClientAssignee[]
    ) => {
        if (!canUpdate) {
            toast.error('You do not have permission to edit tasks');
            return;
        }
        const prev = queryClient.getQueryData<BoardQueryData>(boardQueryKey);
        queryClient.setQueryData<BoardQueryData>(boardQueryKey, (old) => {
            if (!old) return old;
            const nextColumns: Record<string, BoardColumnData> = {};
            for (const [colId, col] of Object.entries(old.columns)) {
                nextColumns[colId] = {
                    ...col,
                    tasks: col.tasks.map((t) => {
                        if (t.id !== taskId) return t;
                        const next: BoardTask = { ...t };
                        if (patch.priority !== undefined) next.priority = patch.priority;
                        if (patch.type !== undefined) next.type = patch.type;
                        if (optimisticAssignees !== undefined) {
                            next.assignees = optimisticAssignees.map((a) => ({ user: a }));
                            next.assignee = optimisticAssignees[0] || undefined;
                        }
                        if (optimisticClientAssignees !== undefined) {
                            next.clientAssignees = optimisticClientAssignees.map((ca) => ({
                                clientTeamMemberId: ca.clientTeamMemberId,
                                clientTeamMember: ca.clientTeamMember || undefined,
                            }));
                        }
                        return next;
                    }),
                };
            }
            return { ...old, columns: nextColumns };
        });
        try {
            await tasksApi.update(taskId, patch);
            if (filters.assigneeId !== 'all' || (patch.type !== undefined && filters.type !== 'all')) {
                invalidateTasks();
            }
        } catch (error: any) {
            if (prev !== undefined) queryClient.setQueryData(boardQueryKey, prev);
            toast.error(error?.response?.data?.error || 'Failed to update task');
        }
    }, [canUpdate, queryClient, boardQueryKey, filters.assigneeId, invalidateTasks, toast]);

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
        try {
            localStorage.setItem(`task_board_view:${currentUserKey}`, next);
        } catch {
            // ignore storage errors
        }
        const params = new URLSearchParams(searchParams.toString());
        if (next === 'list') params.set('view', 'list');
        else params.delete('view');
        const query = params.toString();
        router.replace(query ? `${pathname}?${query}` : pathname, { scroll: false });
    }, [router, pathname, searchParams, currentUserKey]);

    // Restore the user's last Board/List choice when the URL carries no view
    // param at all — an explicit `view=list` or saved-view link always wins.
    const viewPrefRestoredRef = useRef(false);
    useEffect(() => {
        if (viewPrefRestoredRef.current) return;
        if (searchParams.get('view')) {
            viewPrefRestoredRef.current = true;
            return;
        }
        viewPrefRestoredRef.current = true;
        try {
            if (localStorage.getItem(`task_board_view:${currentUserKey}`) === 'list') setView('list');
        } catch {
            // ignore storage errors
        }
    }, [currentUserKey, searchParams, setView]);

    // --- Socket ------------------------------------------------------------
    // Realtime events invalidate the task queries so the active board/list refetches.
    const handleSocketEvent = useCallback((type: string, data: any) => {
        // Project board ignores events from other projects (same strict filter
        // as before the extraction); the global board listens to everything.
        // COMMENT_DELETED payload sirf {taskId, commentId} hota hai (projectId nahi),
        // isliye usse filter se exempt rakhte hain warna project board par event drop ho jata.
        // Backend payload me projectId add karna parallel backend kaam hai.
        const isCommentDeleted = type === 'COMMENT_DELETED';
        // COMMENT_ADDED payload nests the project on `task` (or `_projectId` on company room);
        // COMMENT_DELETED has no projectId at all and stays exempt (same reason as below).
        const eventProjectId = data?.projectId ?? data?.task?.projectId ?? data?._projectId ?? null;
        if (projectId && !isCommentDeleted && eventProjectId !== projectId) return;
        if (
            type === 'TASK_CREATED' || type === 'TASK_UPDATED'
            || type === 'TASK_DELETED' || type === 'COMMENT_DELETED'
            || type === 'COMMENT_ADDED'
        ) {
            invalidateTasks();
        }
        if (type === 'PROJECT_STATUSES_UPDATED') {
            projectStatusesCacheRef.current.clear();
            void queryClient.invalidateQueries({ queryKey: ['project-statuses'] });
            invalidateTasks();
        }
    }, [projectId, invalidateTasks, queryClient]);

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
            COMMENT_ADDED: (data) => handleSocketEvent('COMMENT_ADDED', data),
            COMMENT_DELETED: (data) => handleSocketEvent('COMMENT_DELETED', data),
            PROJECT_STATUSES_UPDATED: (data) => handleSocketEvent('PROJECT_STATUSES_UPDATED', data),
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
            invalidateTasks();
            return;
        }

        const newStatus = destination.droppableId;
        const updatedMoved = { ...moved, status: newStatus };
        finishCol.splice(destination.index, 0, updatedMoved);

        const newCols = { ...columns };
        newCols[source.droppableId] = startCol;
        if (source.droppableId !== destination.droppableId) {
            newCols[destination.droppableId] = finishCol;
            updateCountsCache((prev) => ({
                ...prev,
                [source.droppableId]: Math.max(0, (prev[source.droppableId] ?? 0) - 1),
                [destination.droppableId]: (prev[destination.droppableId] ?? 0) + 1,
            }));
        }
        updateBoardCache((prev) => {
            const nextColumns = { ...prev.columns };
            for (const status of [source.droppableId, destination.droppableId]) {
                const existing = nextColumns[status];
                nextColumns[status] = existing
                    ? { ...existing, tasks: newCols[status] ?? [] }
                    : { tasks: newCols[status] ?? [], page: 1, totalPages: 1 };
            }
            return { ...prev, columns: nextColumns };
        });

        // Per-user ordering (isolated per user + synced server-side; never overwrites shared task.position).
        const sameColumn = source.droppableId === destination.droppableId;
        const prevBoardOrder = boardOrder;
        const nextOrder = computeReorderedTaskRanks(
            finishCol,
            destination.index,
            (t) => `${destination.droppableId}:${t.id}`,
            prevBoardOrder,
            sameColumn ? undefined : { removeKey: `${source.droppableId}:${draggableId}` },
        );
        commitBoardOrder(nextOrder);

        if (sameColumn) {
            return;
        }

        try {
            await tasksApi.update(draggableId, { status: newStatus });
        } catch (error: any) {
            commitBoardOrder(prevBoardOrder);
            toast.error(error?.response?.status === 403
                ? "You don't have permission to move this task"
                : 'Failed to update task');
            invalidateTasks();
        }
    }, [columns, boardOrder, commitBoardOrder, updateBoardCache, updateCountsCache, invalidateTasks, toast, canUpdate]);

    const handleMoveTask = useCallback(async (taskId: string, newStatus: string) => {
        if (!canUpdate) {
            toast.error("You don't have permission to move this task");
            return;
        }
        const sourceStatus = Object.entries(columns).find(([, tasks]) => tasks.some((t) => t.id === taskId))?.[0];
        if (!sourceStatus) {
            invalidateTasks();
            return;
        }
        if (sourceStatus === newStatus) return;
        const destItems = columns[newStatus] || [];
        const prevBoardOrder = boardOrder;
        const nextOrder = computeTopColumnRank(
            destItems,
            `${newStatus}:${taskId}`,
            (t) => `${newStatus}:${t.id}`,
            prevBoardOrder,
            { removeKey: `${sourceStatus}:${taskId}` },
        );
        commitBoardOrder(nextOrder);
        try {
            await tasksApi.update(taskId, { status: newStatus });
            toast.success('Task moved');
            invalidateTasks();
        } catch (error: any) {
            commitBoardOrder(prevBoardOrder);
            toast.error(error?.response?.status === 403
                ? "You don't have permission to move this task"
                : 'Failed to move task');
        }
    }, [columns, boardOrder, commitBoardOrder, canUpdate, invalidateTasks, toast]);

    // --- Card actions ------------------------------------------------------
    const handleDuplicateTask = useCallback(async (task: BoardTask) => {
        try {
            const { id, _count, ...rest } = task;
            const assigneeIds = [
                task.assignee?.id,
                ...(task.assignees?.map((a) => a.user?.id) || []),
            ].filter(Boolean);
            const created = await tasksApi.create({
                ...rest,
                title: `${task.title} (Copy)`,
                projectId: task.projectId || projectId || undefined,
                assigneeIds: [...new Set(assigneeIds as string[])],
            });
            markTaskSeen(created.id);
            toast.success('Task duplicated');
            invalidateTasks();
            setActiveMenuId(null);
        } catch {
            toast.error('Failed to duplicate task');
        }
    }, [projectId, invalidateTasks, toast, markTaskSeen]);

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
            invalidateTasks();
            setTaskToDelete(null);
        } catch {
            toast.error('Failed to delete task');
        } finally {
            setIsDeleting(false);
        }
    }, [taskToDelete, invalidateTasks, toast]);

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

        updateBoardCache((prev) => {
            const col = prev.columns[status];
            if (!col) return prev;
            return {
                ...prev,
                columns: {
                    ...prev.columns,
                    [status]: { ...col, tasks: sortByUpdatedAtDesc([optimistic, ...col.tasks]) },
                },
            };
        });
        updateCountsCache((prev) => ({ ...prev, [status]: (prev[status] ?? 0) + 1 }));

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
            markTaskSeen(created.id);
            updateBoardCache((prev) => {
                const col = prev.columns[status];
                if (!col) return prev;
                return {
                    ...prev,
                    columns: {
                        ...prev.columns,
                        [status]: {
                            ...col,
                            tasks: col.tasks
                                .filter((t) => t.id !== created.id)
                                .map((t) => (t.id === tempId ? (created as BoardTask) : t)),
                        },
                    },
                };
            });
            toast.success('Task created');
            void queryClient.invalidateQueries({ queryKey: countsQueryKey });
        } catch (error: any) {
            updateBoardCache((prev) => {
                const col = prev.columns[status];
                if (!col) return prev;
                return {
                    ...prev,
                    columns: {
                        ...prev.columns,
                        [status]: { ...col, tasks: col.tasks.filter((t) => t.id !== tempId) },
                    },
                };
            });
            updateCountsCache((prev) => ({ ...prev, [status]: Math.max(0, (prev[status] ?? 0) - 1) }));
            toast.error(error?.response?.data?.error || 'Failed to create task');
        }
    }, [quickAddTitle, canCreate, projectId, selectedProjectId, toast, updateBoardCache, updateCountsCache, countsQueryKey, queryClient, markTaskSeen]);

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
        invalidateTasks();
    }, [invalidateTasks]);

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

    const scheduledRefreshRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const scheduleRefresh = useCallback(() => {
        if (scheduledRefreshRef.current) clearTimeout(scheduledRefreshRef.current);
        scheduledRefreshRef.current = setTimeout(() => {
            scheduledRefreshRef.current = null;
            invalidateTasks();
        }, 800);
    }, [invalidateTasks]);

    useEffect(() => () => {
        if (scheduledRefreshRef.current) clearTimeout(scheduledRefreshRef.current);
    }, []);

    return (
        <div className={`${projectId ? 'lg:min-h-[520px] lg:h-[calc(100vh-248px)]' : 'lg:min-h-[540px] lg:h-[calc(100vh-140px)]'} flex flex-col space-y-3`}>
            {title && (
                <PageHeader
                    title={title}
                    subtitle={subtitle}
                    icon={LayoutGrid}
                    actions={(
                        <span className="ent-badge ent-badge-neutral px-3 py-1 text-xs font-semibold tabular-nums" aria-label={`${totalCount} tasks`}>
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
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[10px] font-semibold transition-colors ${view === 'board' ? (isGlass ? 'glass-card text-[color:var(--glass-text)]' : 'bg-white text-slate-900 shadow-sm') : (isGlass ? 'text-[color:var(--glass-text-muted)] hover:text-[color:var(--glass-text)]' : 'text-slate-500 hover:text-slate-800')}`}
                        >
                            <LayoutGrid size={13} aria-hidden="true" /> Board
                        </button>
                        <button
                            type="button"
                            onClick={() => setView('list')}
                            aria-pressed={view === 'list'}
                            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded text-[10px] font-semibold transition-colors ${view === 'list' ? (isGlass ? 'glass-card text-[color:var(--glass-text)]' : 'bg-white text-slate-900 shadow-sm') : (isGlass ? 'text-[color:var(--glass-text-muted)] hover:text-[color:var(--glass-text)]' : 'text-slate-500 hover:text-slate-800')}`}
                        >
                            <ListIcon size={13} aria-hidden="true" /> List
                        </button>
                    </div>
                    {((view === 'board' && hasBoardCustomOrder) || (view === 'list' && hasListCustomOrder)) && (
                        <button
                            type="button"
                            onClick={() => {
                                if (view === 'board') resetBoardOrder();
                                else resetListOrder();
                                toast.success('Reset to default order');
                            }}
                            title="Reset your personal drag order back to default (most recently updated)"
                            className="ent-button-secondary inline-flex items-center gap-1.5 text-[11px]"
                        >
                            <RotateCcw size={12} aria-hidden="true" />
                            <span>Reset order</span>
                        </button>
                    )}
                    {canRead && (
                        <ExportButton
                            label="Export CSV"
                            filename="tasks_export.csv"
                            request={() => tasksApi.exportCsv(baseParams)}
                        />
                    )}
                    {canCreate && (
                        <button
                            type="button"
                            onClick={() => setIsImportOpen(true)}
                            aria-label="Import CSV"
                            title="Import tasks from CSV"
                            className="ent-button-secondary inline-flex items-center gap-1.5"
                        >
                            <Upload size={14} aria-hidden="true" />
                            <span className="hidden md:inline">Import CSV</span>
                        </button>
                    )}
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
                    className={`fixed bottom-6 right-6 z-50 ent-card shadow-xl px-4 py-3 flex items-center gap-2.5 animate-slide-up flex-wrap max-w-[calc(100vw-3rem)]${isGlass ? ' glass-card' : ''}`}
                >
                    <span className="text-xs font-semibold text-slate-700 mr-1">{selectedTaskIds.length} selected</span>
                    <button type="button" onClick={() => setBulkDialog('status')} className="btn-primary !py-1.5 !px-3 text-xs">Status</button>
                    <button
                        type="button"
                        onClick={() => { setBulkDialog('assignee'); setBulkAssigneeId(''); }}
                        disabled={memberOptions.length === 0}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-900/[0.08] hover:bg-slate-50 disabled:opacity-40 text-xs font-medium text-slate-700 transition-colors"
                    >
                        Assignee
                    </button>
                    <button
                        type="button"
                        onClick={() => { setBulkDialog('sprint'); setBulkSprintId(''); }}
                        disabled={!boardContextProjectId || sprints.length === 0}
                        title={!boardContextProjectId ? 'Select a project to set sprint' : undefined}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-900/[0.08] hover:bg-slate-50 disabled:opacity-40 text-xs font-medium text-slate-700 transition-colors"
                    >
                        Sprint
                    </button>
                    <button
                        type="button"
                        onClick={() => setBulkDialog('priority')}
                        className="px-3 py-1.5 rounded-lg bg-white border border-slate-900/[0.08] hover:bg-slate-50 text-xs font-medium text-slate-700 transition-colors"
                    >
                        Priority
                    </button>
                    {canDelete && (
                        <button
                            type="button"
                            onClick={handleBulkDelete}
                            disabled={isBulkApplying}
                            className="px-3 py-1.5 rounded-lg bg-[#fdecec] border border-rose-200/70 hover:bg-rose-100 text-[#be123c] text-xs font-medium transition-colors"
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
                        <div key={id} className={`kanban-column flex-shrink-0 w-[84vw] sm:w-80 flex flex-col min-h-[340px] max-h-[65vh] lg:min-h-0 lg:max-h-none lg:h-full gap-3 rounded-xl bg-white/55 border border-slate-900/[0.08] p-4${isGlass ? ' glass-panel' : ''}`}>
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
                    <KanbanBoardScroller
                        wrapperClassName="flex-1 min-h-0"
                        className={`kanban-board flex-1 flex gap-3.5 overflow-x-auto pb-2 custom-scrollbar ${isBoardDragging ? 'is-dragging-board' : ''}`}
                        watchKey={`${columnDefs.map((c) => c.id).join(',')}-${allLoadedTasks.length}`}
                    >
                        {columnDefs.map((colDef) => {
                            const colId = colDef.id;
                            const cat = colDef.category;
                            const pastelCol =
                                cat === 'in_progress' || colId === 'in-progress'
                                    ? 'bg-[#e8f2ff]/50'
                                    : cat === 'blocked' || colId === 'blocked'
                                        ? 'bg-[#fdecec]/50'
                                        : cat === 'review' || colId === 'review'
                                            ? 'bg-[#f1ebff]/50'
                                            : cat === 'done' || colId === 'done'
                                                ? 'bg-[#e6f7ee]/50'
                                                : cat === 'cancelled' || colId === 'cancelled'
                                                    ? 'bg-slate-100/70'
                                                    : 'bg-white/[0.46]';
                            const colDot =
                                colDef.color ||
                                (cat === 'in_progress' || colId === 'in-progress'
                                    ? '#2563eb'
                                    : cat === 'blocked' || colId === 'blocked'
                                        ? '#e11d48'
                                        : cat === 'review' || colId === 'review'
                                            ? '#7c3aed'
                                            : cat === 'done' || colId === 'done'
                                                ? '#16a34a'
                                                : cat === 'cancelled' || colId === 'cancelled'
                                                    ? '#94a3b8'
                                                    : '#64748b');
                            const colTasks = columns[colId] || [];
                            return (
                                <section
                                    key={colId}
                                    aria-label={colDef.title}
                                    className={`kanban-column flex-shrink-0 w-[84vw] sm:w-80 flex flex-col min-h-[340px] max-h-[65vh] lg:min-h-0 lg:max-h-none lg:h-full rounded-xl border border-white/85 ${pastelCol}${isGlass ? ' glass-panel' : ''}`}
                                >
                                    <div className="px-4 py-3 flex justify-between items-center rounded-t-xl">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <input
                                                type="checkbox"
                                                className="cursor-pointer rounded border-slate-300 text-[#111827]"
                                                aria-label={`Select all tasks in ${colDef.title}`}
                                                checked={colTasks.length > 0 && colTasks.every((t) => selectedTaskIds.includes(t.id))}
                                                onChange={(e) => toggleColumnSelection(colId, e.target.checked)}
                                            />
                                            <span
                                                className="h-2 w-2 rounded-full shrink-0"
                                                style={{ backgroundColor: colDot }}
                                                aria-hidden="true"
                                            />
                                            <h3 className="font-semibold text-[13px] text-[#0f172a] truncate">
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
                                                className="w-7 h-7 rounded-lg flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-white/80 transition-colors"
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
                                                        isNew={getRequestBadge(task, seenTasks) === 'new'}
                                                        onSelect={toggleTaskSelection}
                                                        onOpen={openTask}
                                                        onMenuToggle={handleMenuToggle}
                                                        onQuickLog={handleQuickLog}
                                                        onComments={setCommentsTask}
                                                        onTypeChange={canUpdate ? (taskId, nextType) => {
                                                            void handleInlineBoardPatch(taskId, { type: nextType });
                                                        } : undefined}
                                                        moveOptions={moveOptions}
                                                        onMove={canUpdate ? handleMoveTask : undefined}
                                                        members={inlineProjectMembers}
                                                        loadMembers={inlineProjectMembers.length === 0 && task.projectId
                                                            ? () => loadMembersForProject(task.projectId)
                                                            : undefined}
                                                        clientMembers={inlineClientMembers}
                                                        loadClientMembers={inlineClientMembers.length === 0 && task.projectId
                                                            ? () => loadClientMembersForProject(task.projectId)
                                                            : undefined}
                                                        canAssign={canUpdate}
                                                        onAssigneeChange={(taskId, nextIds, nextAssignees) => {
                                                            void handleInlineBoardPatch(taskId, { assigneeIds: nextIds }, nextAssignees);
                                                        }}
                                                        onClientAssigneeChange={(taskId, nextClientIds, nextClientAssignees) => {
                                                            void handleInlineBoardPatch(taskId, { clientAssigneeIds: nextClientIds }, undefined, nextClientAssignees);
                                                        }}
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
                    </KanbanBoardScroller>
                </DragDropContext>
            ) : (
                <div className="lg:flex-1 flex flex-col lg:min-h-0 ent-card overflow-hidden">
                    <div className="overflow-x-auto lg:flex-1 lg:overflow-auto">
                        <DragDropContext onDragEnd={onListDragEnd}>
                            <table className="ent-table">
                                <caption className="sr-only">Tasks matching the current filters</caption>
                                <thead>
                                    <tr>
                                        <th scope="col" className="w-14">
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
                                        <th scope="col">Comments</th>
                                        <th scope="col" className="text-right">Due</th>
                                        <th scope="col" className="text-right">Points</th>
                                    </tr>
                                </thead>
                                <StrictModeDroppable droppableId="task-list-rows" renderClone={renderListRowClone}>
                                    {(droppableProvided) => (
                                        <tbody
                                            ref={droppableProvided.innerRef}
                                            {...droppableProvided.droppableProps}
                                        >
                                            {listPagination.loading && listTasks.length === 0 && <ListSkeletonRows />}

                                            {!listPagination.loading && listTasks.length === 0 && (
                                                <tr>
                                                    <td colSpan={8} className="text-center py-12 text-[#64748b]">
                                                        <p className="text-[13px] font-medium text-[#0f172a]">No tasks match these filters</p>
                                                        <p className="text-[12px] mt-1">Try clearing a filter or switching project.</p>
                                                    </td>
                                                </tr>
                                            )}

                                            {listTasks.map((task, rowIndex) => {
                                                const rowAssignees = extractTaskAssignees(task);
                                                const rowCommentCount = (task as any)?._count?.comments ?? 0;
                                                const rowUnanswered = Boolean((task as any)?.hasUnansweredComment);
                                                return (
                                                    <Draggable key={task.id} draggableId={task.id} index={rowIndex}>
                                                        {(rowProvided, rowSnapshot) => (
                                                            <tr
                                                                ref={rowProvided.innerRef}
                                                                {...rowProvided.draggableProps}
                                                                style={{
                                                                    ...rowProvided.draggableProps.style,
                                                                    ...(rowSnapshot.isDragging ? { opacity: 0.35 } : undefined),
                                                                }}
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
                                                                    <div className="flex items-center gap-1">
                                                                        <button
                                                                            type="button"
                                                                            {...rowProvided.dragHandleProps}
                                                                            aria-label={`Reorder ${task.title} (personal view)`}
                                                                            title="Drag or press Space + arrows to reorder row (personal view)"
                                                                            onClick={(e) => e.stopPropagation()}
                                                                            className="touch-none cursor-grab active:cursor-grabbing rounded p-1 text-slate-300 hover:text-slate-600 focus-visible:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 shrink-0"
                                                                        >
                                                                            <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
                                                                        </button>
                                                                        <input
                                                                            type="checkbox"
                                                                            checked={selectedTaskIds.includes(task.id)}
                                                                            onChange={() => toggleTaskSelection(task.id)}
                                                                            aria-label={`Select ${task.title}`}
                                                                        />
                                                                    </div>
                                                                </td>
                                                                <td>
                                                                    <div className="flex flex-col min-w-0">
                                                                        <span className="flex items-center gap-1.5 min-w-0">
                                                                            <span className="text-[13px] font-medium text-[#0f172a] truncate max-w-[24rem]">{task.title}</span>
                                                                            {getRequestBadge(task, seenTasks) === 'new' && (
                                                                                <span
                                                                                    className="shrink-0 rounded-full bg-emerald-100 px-1.5 py-px text-[9px] font-bold tracking-wide text-emerald-700"
                                                                                    title="New task"
                                                                                >
                                                                                    NEW
                                                                                </span>
                                                                            )}
                                                                        </span>
                                                                        {!projectId && task.project && (
                                                                            <span className="text-[11px] font-normal text-[#64748b]">{task.project.name}</span>
                                                                        )}
                                                                    </div>
                                                                </td>
                                                                <td onClick={(e) => e.stopPropagation()}>
                                                                    <InlineStatusMenu
                                                                        status={task.status}
                                                                        options={inlineStatusOptions}
                                                                        loadOptions={!workflowProjectId && task.projectId
                                                                            ? () => loadStatusOptionsForProject(task.projectId)
                                                                            : undefined}
                                                                        taskTitle={task.title}
                                                                        disabled={!canUpdate}
                                                                        onChange={(nextStatus) => { void handleInlineListPatch(task.id, { status: nextStatus }); }}
                                                                    />
                                                                </td>
                                                                <td onClick={(e) => e.stopPropagation()}>
                                                                    <InlinePriorityMenu
                                                                        priority={task.priority}
                                                                        taskTitle={task.title}
                                                                        disabled={!canUpdate}
                                                                        onChange={(nextPriority) => { void handleInlineListPatch(task.id, { priority: nextPriority }); }}
                                                                    />
                                                                </td>
                                                                <td onClick={(e) => e.stopPropagation()}>
                                                                    <InlineAssigneeMenu
                                                                        assignees={rowAssignees}
                                                                        members={inlineProjectMembers}
                                                                        loadMembers={inlineProjectMembers.length === 0 && task.projectId
                                                                            ? () => loadMembersForProject(task.projectId)
                                                                            : undefined}
                                                                        clientAssignees={task.clientAssignees}
                                                                        clientMembers={inlineClientMembers}
                                                                        loadClientMembers={inlineClientMembers.length === 0 && task.projectId
                                                                            ? () => loadClientMembersForProject(task.projectId)
                                                                            : undefined}
                                                                        taskTitle={task.title}
                                                                        disabled={!canUpdate}
                                                                        onChange={(nextIds, nextAssignees) => {
                                                                            void handleInlineListPatch(task.id, { assigneeIds: nextIds }, nextAssignees);
                                                                        }}
                                                                        onClientAssigneesChange={(nextClientIds, nextClientAssignees) => {
                                                                            void handleInlineListPatch(task.id, { clientAssigneeIds: nextClientIds }, undefined, nextClientAssignees);
                                                                        }}
                                                                    />
                                                                </td>
                                                                <td onClick={(e) => e.stopPropagation()}>
                                                                    <InlineQuickComment
                                                                        taskId={task.id}
                                                                        taskTitle={task.title}
                                                                        count={rowCommentCount}
                                                                        hasUnanswered={rowUnanswered}
                                                                        onCommentAdded={() => {
                                                                            void queryClient.invalidateQueries({ queryKey: listQueryKey });
                                                                        }}
                                                                        onOpenFullThread={() => openTask(task.id, { focusComments: true })}
                                                                    />
                                                                </td>
                                                                <td className="text-right tabular-nums whitespace-nowrap">
                                                                    {task.dueDate ? formatTaskDueDate(task.dueDate) : '—'}
                                                                </td>
                                                                <td className="text-right tabular-nums">
                                                                    {task.storyPoints ? task.storyPoints : '—'}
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

                    <footer className={`flex items-center justify-between gap-3 px-4 py-3 border-t border-slate-900/[0.06]${isGlass ? ' glass-panel' : ' bg-white/40'}`}>
                        <span className="text-[12px] font-medium text-[#64748b] tabular-nums" aria-live="polite">
                            Page {listPagination.page} of {listPagination.totalPages} · {listPagination.totalTasks} tasks
                        </span>
                        <div className="flex items-center gap-2">
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedTaskIds([]);
                                    setListPage(prev => Math.max(1, prev - 1));
                                }}
                                disabled={listPagination.page <= 1 || listPagination.loading}
                                className="btn-secondary h-8 px-3 text-[12px] disabled:opacity-40 disabled:pointer-events-none"
                            >
                                Prev
                            </button>
                            <button
                                type="button"
                                onClick={() => {
                                    setSelectedTaskIds([]);
                                    setListPage(prev => prev + 1);
                                }}
                                disabled={listPagination.page >= listPagination.totalPages || listPagination.loading}
                                className="btn-secondary h-8 px-3 text-[12px] disabled:opacity-40 disabled:pointer-events-none"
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
                    initialTab="comments"
                    focusActivity={drawerFocusActivity}
                    onClose={handleCloseDrawer}
                    onUpdate={scheduleRefresh}
                    canUpdate={canUpdate}
                    canCreate={canCreate}
                />
            )}

            <BoardCommentsDialog
                task={commentsTask}
                onClose={() => setCommentsTask(null)}
                onOpenTask={(tid) => {
                    setCommentsTask(null);
                    openTask(tid);
                }}
                onCountChange={(tid, nextCount) => {
                    const prevCount = commentsTask?._count?.comments;
                    updateBoardCache((prev) => {
                        const nextColumns: Record<string, BoardColumnData> = {};
                        for (const [colId, col] of Object.entries(prev.columns)) {
                            nextColumns[colId] = {
                                ...col,
                                tasks: col.tasks.map((t) =>
                                    t.id === tid
                                        ? { ...t, _count: { ...(t._count || { documents: 0, subtasks: 0 }), comments: nextCount } }
                                        : t
                                ),
                            };
                        }
                        return { ...prev, columns: nextColumns };
                    });
                    queryClient.setQueryData<any>(listQueryKey, (old: any) => {
                        if (!old || !Array.isArray(old.tasks)) return old;
                        return {
                            ...old,
                            tasks: old.tasks.map((t: BoardTask) =>
                                t.id === tid
                                    ? { ...t, _count: { ...(t._count || { documents: 0, subtasks: 0 }), comments: nextCount } }
                                    : t
                            ),
                        };
                    });
                    setCommentsTask((prev) =>
                        prev && prev.id === tid
                            ? { ...prev, _count: { ...(prev._count || { documents: 0, subtasks: 0 }), comments: nextCount } }
                            : prev
                    );
                    if (prevCount !== undefined && prevCount !== nextCount) {
                        scheduleRefresh();
                    }
                }}
            />

            <BulkTimeLogModal
                open={isBulkLogOpen}
                onClose={() => {
                    setIsBulkLogOpen(false);
                    setQuickLogTask(null);
                    invalidateTasks();
                }}
                defaultEntry={{
                    projectId: (quickLogTask as BoardTask | null)?.projectId || projectId || (selectedProjectId !== 'all' ? selectedProjectId : undefined),
                    taskId: quickLogTask?.id,
                    taskTitle: quickLogTask?.title,
                }}
            />

            <ImportDialog
                isOpen={isImportOpen}
                onClose={() => setIsImportOpen(false)}
                title="Import tasks from CSV"
                description={(
                    <p>
                        Required column: <strong>title</strong>. Optional: status, priority, type,
                        assignees (emails, separated by ; or ,), estimate, dueDate (YYYY-MM-DD) and
                        project (exact project name). Max 1,000 rows.
                    </p>
                )}
                upload={(file) => tasksApi.importCsv(file)}
                onSuccess={(outcome) => {
                    if (outcome.successCount > 0) invalidateTasks();
                }}
                resultNote={(
                    <>
                        Rows are imported one by one; failed rows are listed only. The exported
                        <code className="mx-1 rounded bg-slate-100 px-1">id</code>
                        column is ignored, so re-importing an exported file creates duplicate tasks.
                    </>
                )}
            />

            {/* Per-card dropdown menu */}
            {activeMenuId && (
                <Portal>
                    <div
                        role="menu"
                        className={`fixed z-[9999] rounded-xl shadow-[var(--shadow-modal)] w-44 overflow-hidden animate-fluent-popover p-1 ${isGlass ? 'glass-overlay' : 'bg-white/[0.97] border border-white'}`}
                        style={{ top: menuPosition.top, left: menuPosition.left }}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="space-y-0.5">
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => openTask(activeMenuId)}
                                className="w-full text-left px-3 py-2 text-[12.5px] font-medium text-[#334155] hover:bg-[#f1f5f9] hover:text-[#0f172a] rounded-xl flex items-center gap-2 transition-colors"
                            >
                                <Edit2 size={13} className="text-[#1d4ed8]" aria-hidden="true" /> Edit detail
                            </button>
                            {canCreate && (
                                <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                        const task = allLoadedTasks.find((t) => t.id === activeMenuId);
                                        if (task) void handleDuplicateTask(task);
                                    }}
                                    className="w-full text-left px-3 py-2 text-[12.5px] font-medium text-[#334155] hover:bg-[#f1f5f9] hover:text-[#0f172a] rounded-xl flex items-center gap-2 transition-colors"
                                >
                                    <Copy size={13} className="text-[#6d28d9]" aria-hidden="true" /> Duplicate
                                </button>
                            )}
                            <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    const task = allLoadedTasks.find((t) => t.id === activeMenuId);
                                    if (task) handleCopyLink(task);
                                }}
                                className="w-full text-left px-3 py-2 text-[12.5px] font-medium text-[#334155] hover:bg-[#f1f5f9] hover:text-[#0f172a] rounded-xl flex items-center gap-2 transition-colors"
                            >
                                <LinkIcon size={13} className="text-[#15803d]" aria-hidden="true" /> Copy link
                            </button>
                            {canDelete && (
                                <>
                                    <div className="h-px bg-slate-900/[0.06] my-1 mx-2" />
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
                                        className="w-full text-left px-3 py-2 text-[12.5px] font-medium text-[#be123c] hover:bg-[#fdecec] rounded-xl flex items-center gap-2 transition-colors"
                                    >
                                        <Trash2 size={13} aria-hidden="true" /> Delete issue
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
