'use client';

/**
 * TaskDrawer — right-side view/edit surface for a single task.
 *
 * Replaces the old full-screen TaskDetailModal: fields autosave (600ms debounce,
 * partial PUT /tasks/:id, optimistic UI, revert + toast on failure) and the
 * comments / history / worklog / attachments sections are shared panels.
 * Creating a task (`taskId === 'new'`) keeps the explicit submit flow.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import {
    CheckSquare, Clock, Loader2, MessageSquare,
    Pause, Play, Plus, Timer,
} from 'lucide-react';
import { Drawer } from '@/components/ui/Drawer';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { MultiSelect } from '@/components/ui/MultiSelect';
import { useToast } from '@/hooks/useToast';
import { useSocket } from '@/context/SocketContext';
import { useTheme } from '@/context/ThemeContext';
import api from '@/lib/api';
import { getProjectClientMembers, type ProjectClientMember } from '@/lib/api/portal-team';
import { tasksApi, type TaskPatch, type TaskRecord } from '@/lib/api/tasks';
import {
    fallbackStatusLabel, projectStatusesApi, type ProjectStatusRecord,
} from '@/lib/api/project-statuses';
import TaskCommentsPanel from '@/components/tasks/TaskCommentsPanel';
import TaskHistoryPanel from '@/components/tasks/TaskHistoryPanel';
import TaskAttachmentsPanel from '@/components/tasks/TaskAttachmentsPanel';
import TaskTimesheetList from '@/components/hrms/timesheets/TaskTimesheetList';
import BulkTimeLogModal from '@/components/hrms/timesheets/BulkTimeLogModal';
import { formatDate } from '@/lib/format';

const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
    ssr: false,
    loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

/** Debounce before an edited field is persisted. */
const SAVE_DEBOUNCE_MS = 600;

export interface TaskDrawerProps {
    taskId: string | null;
    /** Project context when opened from a project surface. */
    projectId?: string;
    onClose: () => void;
    onUpdate?: () => void;
    /** Task edit permission for the current surface (default true = legacy callers). */
    canUpdate?: boolean;
    /** Task create permission (gates the create submit and subtask quick-add). */
    canCreate?: boolean;
    /** Optional initial activity tab when opened from a quick-comment link. */
    initialTab?: 'comments' | 'history' | 'worklog';
    /** When true, auto-scroll the drawer to the activity section on open. */
    focusActivity?: boolean;
}

interface TaskFormState {
    title: string;
    description: string;
    status: string;
    priority: string;
    type: string;
    visibility: 'internal' | 'client';
    dueDate: string;
    storyPoints: string;
    sprintId: string;
    epicId: string;
    assigneeIds: string[];
    clientAssigneeIds: string[];
}

interface EmployeeOption {
    id: string;
    userId?: string;
    firstName: string;
    lastName: string;
}

const EMPTY_FORM: TaskFormState = {
    title: '',
    description: '',
    status: 'todo',
    priority: 'medium',
    type: 'task',
    visibility: 'internal',
    dueDate: '',
    storyPoints: '',
    sprintId: '',
    epicId: '',
    assigneeIds: [],
    clientAssigneeIds: [],
};

const STATUS_OPTIONS = [
    { label: 'To Do', value: 'todo' },
    { label: 'In Progress', value: 'in-progress' },
    { label: 'Review', value: 'review' },
    { label: 'Done', value: 'done' },
];

const PRIORITY_OPTIONS = [
    { label: 'Low', value: 'low' },
    { label: 'Medium', value: 'medium' },
    { label: 'High', value: 'high' },
    { label: 'Urgent', value: 'urgent' },
];

const TYPE_OPTIONS = [
    { label: 'Task', value: 'task' },
    { label: 'Bug', value: 'bug' },
    { label: 'Issue', value: 'issue' },
    { label: 'Story', value: 'story' },
    { label: 'Epic', value: 'epic' },
];

function formatSeconds(seconds: number): string {
    const h = Math.floor(seconds / 3600);
    const m = Math.floor((seconds % 3600) / 60);
    const s = seconds % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}`;
}

/** Ticking timer label without re-rendering the whole drawer every second. */
function LiveTimerDisplay({ startTime, accumulatedTime = 0, isPaused = false, clockOffset = 0 }: {
    startTime: number;
    accumulatedTime?: number;
    isPaused?: boolean;
    clockOffset?: number;
}) {
    const [seconds, setSeconds] = useState(0);

    useEffect(() => {
        const calculateElapsed = () => {
            if (isPaused) return Math.min(accumulatedTime, 43200);
            const elapsedSinceStart = Math.floor((Date.now() + clockOffset - startTime) / 1000);
            const total = accumulatedTime + elapsedSinceStart;
            return total > 43200 ? 43200 : total < 0 ? 0 : total; // 12h cap
        };

        setSeconds(calculateElapsed());
        if (isPaused) return;

        const interval = setInterval(() => setSeconds(calculateElapsed()), 1000);
        return () => clearInterval(interval);
    }, [startTime, accumulatedTime, isPaused, clockOffset]);

    return <span>{formatSeconds(seconds)}</span>;
}

export default function TaskDrawer({
    taskId, projectId, onClose, onUpdate, canUpdate = true, canCreate = true, initialTab = 'comments', focusActivity = false,
}: TaskDrawerProps) {
    const isNew = taskId === 'new';
    const isOpen = taskId !== null;
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const toast = useToast();
    const { socket } = useSocket();

    // Latest task id for async guards: a response from a task we already left
    // must never write into the next task's state (dueDate overwrite bug).
    const currentTaskIdRef = useRef<string | null>(taskId);
    currentTaskIdRef.current = taskId;

    const [task, setTask] = useState<TaskRecord | null>(null);
    const [loading, setLoading] = useState(!isNew);
    const [loadError, setLoadError] = useState<string | null>(null);
    const [form, setForm] = useState<TaskFormState>(EMPTY_FORM);
    const titleRef = useRef<HTMLTextAreaElement>(null);
    const [saveState, setSaveState] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
    const [activeTab, setActiveTab] = useState<'comments' | 'history' | 'worklog'>(initialTab);
    const activitySectionRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (!taskId || taskId === 'new') return;
        setActiveTab(initialTab);
    }, [taskId, initialTab]);

    useEffect(() => {
        if (loading || !taskId || taskId === 'new' || !focusActivity) return;
        // Wait for TaskCommentsPanel render before scrolling when deep-linked from Quick Comment.
        const t = setTimeout(() => {
            activitySectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }, 120);
        return () => clearTimeout(t);
    }, [loading, taskId, focusActivity]);
    const [historyRefreshKey, setHistoryRefreshKey] = useState(0);
    const [commentCount, setCommentCount] = useState(0);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [isLogModalOpen, setIsLogModalOpen] = useState(false);

    const [activeProjectId, setActiveProjectId] = useState(projectId || '');
    const [employees, setEmployees] = useState<EmployeeOption[]>([]);
    const [clientMembers, setClientMembers] = useState<ProjectClientMember[]>([]);
    // null = unknown yet (no project selected/loaded); false = internal project (no client)
    const [projectHasClient, setProjectHasClient] = useState<boolean | null>(null);
    const [sprints, setSprints] = useState<{ id: string; name: string; status: string }[]>([]);
    const [epics, setEpics] = useState<{ id: string; title: string }[]>([]);
    const [projectStatuses, setProjectStatuses] = useState<ProjectStatusRecord[]>([]);
    const [globalProjects, setGlobalProjects] = useState<{ id: string; name: string }[]>([]);

    // --- Autosave plumbing -------------------------------------------------
    const formRef = useRef(form);
    useEffect(() => { formRef.current = form; }, [form]);
    const pendingRef = useRef<TaskPatch>({});
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const savingRef = useRef(false);
    const onUpdateRef = useRef(onUpdate);
    useEffect(() => { onUpdateRef.current = onUpdate; }, [onUpdate]);

    const resetForm = useCallback((data: TaskRecord) => {
        const assigneeIds = (data.assignees || [])
            .map((a) => a.user?.id)
            .filter((id): id is string => Boolean(id));
        if (data.assignee?.id && !assigneeIds.includes(data.assignee.id)) {
            assigneeIds.unshift(data.assignee.id);
        }
        setForm({
            title: data.title || '',
            description: data.description || '',
            status: data.status || 'todo',
            priority: data.priority || 'medium',
            type: data.type || 'task',
            visibility: data.visibility === 'client' ? 'client' : 'internal',
            dueDate: data.dueDate ? new Date(data.dueDate).toISOString().split('T')[0] : '',
            storyPoints: data.storyPoints != null ? String(data.storyPoints) : '',
            sprintId: data.sprintId || '',
            epicId: data.epicId || '',
            assigneeIds,
            clientAssigneeIds: (data.clientAssignees || [])
                .map((c) => c.clientTeamMemberId)
                .filter(Boolean),
        });
    }, []);

    const fetchTask = useCallback(async (): Promise<TaskRecord | null> => {
        if (!taskId || taskId === 'new') return null;
        const data = await tasksApi.get(taskId);
        setTask(data);
        resetForm(data);
        return data;
    }, [taskId, resetForm]);

    useEffect(() => {
        if (!taskId) return;
        pendingRef.current = {};
        setSaveState('idle');
        setCommentCount(0);
        setHistoryRefreshKey(0);
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        let cancelled = false;

        if (taskId === 'new') {
            setTask(null);
            setLoading(false);
            setLoadError(null);
            setForm(EMPTY_FORM);
            setActiveProjectId(projectId || '');
        } else {
            setLoading(true);
            setLoadError(null);
            tasksApi
                .get(taskId)
                .then((data) => {
                    if (cancelled) return;
                    setTask(data);
                    resetForm(data);
                    setActiveProjectId((prev) => data.projectId || projectId || prev);
                })
                .catch((error: { response?: { data?: { error?: string } } }) => {
                    if (!cancelled) setLoadError(error?.response?.data?.error || 'Failed to load task details');
                })
                .finally(() => {
                    if (!cancelled) setLoading(false);
                });
        }

        return () => {
            cancelled = true;
            // Task switch / unmount: persist edits still inside the debounce
            // window so they are not silently dropped. Fire-and-forget.
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
            }
            const pending = pendingRef.current;
            pendingRef.current = {};
            if (taskId !== 'new' && Object.keys(pending).length > 0) {
                void tasksApi.update(taskId, pending).catch(() => { });
            }
        };
        // projectId intentionally only seeds the first load.
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [taskId, resetForm]);

    // Keep the growing title textarea fully visible when a task loads.
    useEffect(() => {
        const el = titleRef.current;
        if (!el) return;
        el.style.height = 'auto';
        el.style.height = `${el.scrollHeight}px`;
    }, [task?.id]);

    const flush = useCallback(async () => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        if (!taskId || taskId === 'new') return;
        if (savingRef.current) return;

        const patch = pendingRef.current;
        if (Object.keys(patch).length === 0) return;
        const taskIdAtStart = taskId;
        pendingRef.current = {};
        savingRef.current = true;
        setSaveState('saving');
        try {
            const updated = await tasksApi.update(taskIdAtStart, patch);
            // A response for a task we already left is stale: applying it would
            // overwrite the newly opened task's form.
            if (currentTaskIdRef.current !== taskIdAtStart) return;
            setTask((prev) => (prev ? { ...prev, ...updated } : updated));
            // dueDate backend null accept nahi karta (null -> undefined). Server
            // jo rakhta hai wahi dikhao, warna UI jhoota clear dikhata rahega.
            if ('dueDate' in patch) {
                const serverDue = updated.dueDate ? new Date(updated.dueDate).toISOString().split('T')[0] : '';
                setForm((prev) => ({ ...prev, dueDate: serverDue }));
                if (patch.dueDate === null && updated.dueDate) {
                    toast.warning('Due date could not be removed');
                }
            }
            setSaveState('saved');
            setHistoryRefreshKey((key) => key + 1);
            onUpdateRef.current?.();
        } catch (error: any) {
            if (currentTaskIdRef.current !== taskIdAtStart) return;
            toast.error(error?.response?.data?.error || 'Failed to save changes');
            setSaveState('error');
            // Revert optimistic edits to the server copy.
            try {
                const fresh = await tasksApi.get(taskIdAtStart);
                if (currentTaskIdRef.current !== taskIdAtStart) return;
                setTask(fresh);
                resetForm(fresh);
            } catch {
                /* keep the local state; the user can retry by editing again */
            }
        } finally {
            savingRef.current = false;
            if (Object.keys(pendingRef.current).length > 0 && !saveTimerRef.current) {
                saveTimerRef.current = setTimeout(() => { void flushRef.current(); }, 300);
            }
        }
    }, [taskId, toast, resetForm]);

    const flushRef = useRef(flush);
    useEffect(() => { flushRef.current = flush; }, [flush]);

    const queuePatch = useCallback((patch: TaskPatch) => {
        if (!canUpdate) return;
        pendingRef.current = { ...pendingRef.current, ...patch };
        setSaveState('pending');
        if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
        saveTimerRef.current = setTimeout(() => { void flushRef.current(); }, SAVE_DEBOUNCE_MS);
    }, [canUpdate]);

    const handleClose = useCallback(async () => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        // Flush pending edits before dismissing (bounded wait for in-flight saves).
        for (let i = 0; i < 12; i++) {
            if (!savingRef.current && Object.keys(pendingRef.current).length === 0) break;
            if (!savingRef.current) await flushRef.current();
            else await new Promise((resolve) => setTimeout(resolve, 100));
        }
        onClose();
    }, [onClose]);

    // --- Field handlers (optimistic form + queued patch) --------------------
    const setField = useCallback(<K extends keyof TaskFormState>(key: K, value: TaskFormState[K]) => {
        setForm((prev) => ({ ...prev, [key]: value }));
    }, []);

    const handleTitleChange = (value: string) => {
        setField('title', value);
        if (value.trim()) queuePatch({ title: value });
    };

    const handleDescriptionChange = (value: string) => {
        setField('description', value);
        queuePatch({ description: value });
    };

    // --- Supporting data ----------------------------------------------------
    useEffect(() => {
        if (projectId || !isOpen) return;
        api.get('/projects')
            .then((res) => setGlobalProjects(Array.isArray(res.data) ? res.data : []))
            .catch(() => setGlobalProjects([]));
    }, [projectId, isOpen]);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;

        if (!activeProjectId) {
            api.get('/employees?status=active')
                .then((res) => {
                    if (cancelled) return;
                    const list = Array.isArray(res.data) ? res.data : [];
                    setEmployees(list.map((e: { id: string; userId?: string; firstName: string; lastName: string }) => ({
                        id: e.id, userId: e.userId, firstName: e.firstName, lastName: e.lastName,
                    })));
                })
                .catch(() => { if (!cancelled) setEmployees([]); });
            setSprints([]);
            setEpics([]);
            setClientMembers([]);
            setProjectHasClient(null);
            setProjectStatuses([]);
        } else {
            api.get(`/projects/${activeProjectId}`)
                .then((res) => {
                    if (cancelled) return;
                    setProjectHasClient(Boolean(res.data?.clientId || res.data?.client));
                    const members = Array.isArray(res.data?.members) ? res.data.members : [];
                    setEmployees(members
                        .filter((m: { employee?: unknown }) => m?.employee)
                        .map((m: { employeeId: string; employee: { userId?: string; firstName: string; lastName: string } }) => ({
                            id: m.employeeId,
                            userId: m.employee.userId,
                            firstName: m.employee.firstName,
                            lastName: m.employee.lastName,
                        })));
                })
                .catch(() => { if (!cancelled) setEmployees([]); });

            Promise.all([
                api.get(`/projects/${activeProjectId}/sprints`),
                api.get(`/projects/${activeProjectId}/epics`),
            ])
                .then(([sprintsRes, epicsRes]) => {
                    if (cancelled) return;
                    setSprints(Array.isArray(sprintsRes.data) ? sprintsRes.data : []);
                    setEpics(Array.isArray(epicsRes.data) ? epicsRes.data : []);
                })
                .catch(() => { if (!cancelled) { setSprints([]); setEpics([]); } });

            getProjectClientMembers(activeProjectId)
                .then((members) => { if (!cancelled) setClientMembers(members); })
                .catch(() => { if (!cancelled) setClientMembers([]); });

            // Project workflow statuses drive the Status dropdown (legacy
            // options remain the fallback when the project has none).
            projectStatusesApi.list(activeProjectId)
                .then((list) => { if (!cancelled) setProjectStatuses(Array.isArray(list) ? list : []); })
                .catch(() => { if (!cancelled) setProjectStatuses([]); });
        }

        return () => { cancelled = true; };
    }, [activeProjectId, isOpen]);

    // New tasks in a project with a custom workflow must start on a valid key:
    // the backend validates the submitted status against the project's statuses.
    useEffect(() => {
        if (!isNew || projectStatuses.length === 0) return;
        setForm((prev) => {
            if (projectStatuses.some((status) => status.key === prev.status)) return prev;
            const fallback = projectStatuses.find((status) => status.isDefault)?.key
                ?? projectStatuses.find((status) => status.category === 'todo')?.key
                ?? projectStatuses[0].key;
            return { ...prev, status: fallback };
        });
    }, [isNew, projectStatuses]);

    // Close if the task is deleted elsewhere.
    useEffect(() => {
        if (!socket || !taskId || taskId === 'new') return;
        const handleTaskDeleted = (data: { id?: string }) => {
            if (data?.id === taskId) onClose();
        };
        socket.on('TASK_DELETED', handleTaskDeleted);
        return () => { socket.off('TASK_DELETED', handleTaskDeleted); };
    }, [socket, taskId, onClose]);

    // --- Timer (carried over from the old modal) ----------------------------
    const [timerActive, setTimerActive] = useState(false);
    const [timerStartTime, setTimerStartTime] = useState<number | null>(null);
    const [isPaused, setIsPaused] = useState(false);
    const [accumulatedSeconds, setAccumulatedSeconds] = useState(0);
    const [activeTimerId, setActiveTimerId] = useState<string | null>(null);
    const [serverClientOffset, setServerClientOffset] = useState(0);

    const syncTimerWithServer = useCallback(async () => {
        if (!taskId || taskId === 'new') return;
        try {
            const res = await api.get(`/timesheets/timer/task/${taskId}`);
            if (res.data) {
                setTimerActive(true);
                setActiveTimerId(res.data.id);
                setIsPaused(res.data.isPaused);
                setAccumulatedSeconds(res.data.accumulatedTime);
                setTimerStartTime(new Date(res.data.startTime).getTime());
                if (res.data.serverTime) {
                    setServerClientOffset(new Date(res.data.serverTime).getTime() - Date.now());
                }
            } else {
                setTimerActive(false);
                setActiveTimerId(null);
                setTimerStartTime(null);
                setIsPaused(false);
                setAccumulatedSeconds(0);
                setServerClientOffset(0);
            }
        } catch {
            /* no running timer */
        }
    }, [taskId]);

    useEffect(() => { void syncTimerWithServer(); }, [syncTimerWithServer]);

    const toggleTimer = async () => {
        try {
            if (!timerActive) {
                const res = await api.post('/timesheets/timer/start', { projectId: activeProjectId || undefined, taskId });
                setTimerActive(true);
                setActiveTimerId(res.data.id);
                setTimerStartTime(new Date(res.data.startTime).getTime());
                setIsPaused(res.data.isPaused);
                setAccumulatedSeconds(res.data.accumulatedTime);
                if (res.data.serverTime) setServerClientOffset(new Date(res.data.serverTime).getTime() - Date.now());
            } else {
                const res = await api.post(`/timesheets/timer/stop/${activeTimerId}`);
                setTimerActive(false);
                setActiveTimerId(null);
                setTimerStartTime(null);
                setIsPaused(false);
                setAccumulatedSeconds(0);
                setServerClientOffset(0);
                toast.success(`Work logged: ${res.data.durationHours} h`);
                onUpdateRef.current?.();
            }
        } catch {
            toast.error('Failed to update timer');
        }
    };

    const handlePauseResume = async () => {
        if (!activeTimerId) return;
        try {
            const endpoint = isPaused ? 'resume' : 'pause';
            const res = await api.post(`/timesheets/timer/${endpoint}/${activeTimerId}`);
            setIsPaused(res.data.isPaused);
            setAccumulatedSeconds(res.data.accumulatedTime);
            setTimerStartTime(new Date(res.data.startTime).getTime());
            if (res.data.serverTime) setServerClientOffset(new Date(res.data.serverTime).getTime() - Date.now());
            toast.success(isPaused ? 'Timer resumed' : 'Timer paused');
        } catch {
            toast.error('Action failed');
        }
    };

    // --- Create flow --------------------------------------------------------
    const handleCreate = async () => {
        if (!form.title.trim()) {
            toast.error('Title is required');
            return;
        }
        setIsSubmitting(true);
        try {
            await tasksApi.create({
                ...(activeProjectId ? { projectId: activeProjectId } : {}),
                title: form.title.trim(),
                description: form.description || undefined,
                status: form.status,
                priority: form.priority,
                type: form.type,
                visibility: form.visibility,
                dueDate: form.dueDate || undefined,
                storyPoints: form.storyPoints ? Number(form.storyPoints) : undefined,
                assigneeIds: form.assigneeIds,
                clientAssigneeIds: form.clientAssigneeIds,
                sprintId: form.sprintId || undefined,
                epicId: form.epicId || undefined,
            });
            toast.success('Task created');
            onUpdateRef.current?.();
            onClose();
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to create task');
        } finally {
            setIsSubmitting(false);
        }
    };

    // --- Subtasks -----------------------------------------------------------
    const defaultTodoStatusKey = useMemo(() => {
        if (projectStatuses.length === 0) return 'todo';
        const sorted = [...projectStatuses].sort((a, b) => a.order - b.order);
        const def = sorted.find((s) => s.isDefault && s.category !== 'done' && s.category !== 'cancelled');
        return (
            def?.key ??
            sorted.find((s) => s.category === 'todo')?.key ??
            sorted.find((s) => s.category === 'backlog')?.key ??
            sorted.find((s) => s.category !== 'done' && s.category !== 'cancelled')?.key ??
            sorted[0].key
        );
    }, [projectStatuses]);

    const defaultDoneStatusKey = useMemo(() => {
        if (projectStatuses.length === 0) return 'done';
        const sorted = [...projectStatuses].sort((a, b) => a.order - b.order);
        return sorted.find((s) => s.category === 'done')?.key ?? 'done';
    }, [projectStatuses]);

    const doneStatusKeys = useMemo(
        () =>
            new Set<string>([
                'done',
                'completed',
                ...projectStatuses.filter((s) => s.category === 'done').map((s) => s.key),
            ]),
        [projectStatuses]
    );

    const statusMetaByKey = useMemo(() => {
        const map = new Map<string, ProjectStatusRecord>();
        for (const s of projectStatuses) map.set(s.key, s);
        return map;
    }, [projectStatuses]);

    const statusLabelsMap = useMemo(() => {
        const map: Record<string, string> = {};
        for (const s of projectStatuses) map[s.key] = s.name;
        return map;
    }, [projectStatuses]);

    const toggleSubtask = async (subtaskId: string, checked: boolean) => {
        const nextStatus = checked ? defaultDoneStatusKey : defaultTodoStatusKey;
        const previous = task;
        setTask((prev) => prev ? {
            ...prev,
            subtasks: prev.subtasks?.map((s) => s.id === subtaskId ? { ...s, status: nextStatus } : s),
        } : prev);
        try {
            await tasksApi.update(subtaskId, { status: nextStatus });
            onUpdateRef.current?.();
        } catch {
            setTask(previous);
            toast.error('Failed to update subtask');
        }
    };

    const [newSubtaskTitle, setNewSubtaskTitle] = useState('');
    const addSubtask = async () => {
        const title = newSubtaskTitle.trim();
        if (!title) return;
        setNewSubtaskTitle('');
        try {
            const created = await tasksApi.create({
                ...(activeProjectId ? { projectId: activeProjectId } : {}),
                parentId: taskId || undefined,
                title,
                type: 'task',
                status: defaultTodoStatusKey,
                priority: 'medium',
            });
            setTask((prev) => prev ? { ...prev, subtasks: [...(prev.subtasks || []), created] } : prev);
            toast.success('Subtask added');
            onUpdateRef.current?.();
        } catch {
            toast.error('Failed to add subtask');
        }
    };

    // --- Derived options ----------------------------------------------------
    const assigneeOptions = useMemo(
        () => employees.filter((e) => e.userId).map((e) => ({
            label: `${e.firstName} ${e.lastName}`.trim(),
            value: e.userId as string,
        })),
        [employees]
    );

    const mentionUsers = useMemo(() => {
        const staff = employees.filter((e) => e.userId).map((e) => ({
            id: e.userId as string,
            name: `${e.firstName} ${e.lastName}`.trim(),
            type: 'staff',
        }));
        const clients = clientMembers.map((member) => ({
            id: member.clientTeamMemberId,
            name: member.clientTeamMember?.name || 'Client member',
            type: 'client',
        }));
        return [...staff, ...clients];
    }, [employees, clientMembers]);

    const clientAssigneeOptions = useMemo(
        () => clientMembers.map((member) => ({
            label: member.clientTeamMember?.name || 'Client member',
            value: member.clientTeamMemberId,
            description: member.clientTeamMember?.email,
        })),
        [clientMembers]
    );

    const projectOptions = useMemo(
        () => [{ label: 'No project', value: '' }, ...globalProjects.map((p) => ({ label: p.name, value: p.id }))],
        [globalProjects]
    );

    // Project workflow statuses (order sorted) when the task belongs to a
    // project; legacy board options otherwise. The current value is kept as an
    // option even if the workflow no longer defines it, so the select never
    // silently hides the task's real status.
    const statusOptions = useMemo(() => {
        const base = projectStatuses.length > 0
            ? [...projectStatuses]
                .sort((a, b) => a.order - b.order || a.name.localeCompare(b.name))
                .map((status) => ({ label: status.name, value: status.key }))
            : STATUS_OPTIONS;
        if (form.status && !base.some((option) => option.value === form.status)) {
            return [{ label: fallbackStatusLabel(form.status), value: form.status }, ...base];
        }
        return base;
    }, [projectStatuses, form.status]);

    const saveLabel = saveState === 'saving'
        ? 'Saving…'
        : saveState === 'pending'
            ? 'Unsaved changes'
            : saveState === 'saved'
                ? 'Saved'
                : saveState === 'error'
                    ? 'Save failed'
                    : '';
    // Existing task in a read-only surface: every edit control is disabled.
    const fieldsReadOnly = !isNew && !canUpdate;

    const drawerTitle = isNew
        ? 'New task'
        : task
            ? `TASK-${task.id.split('-')[0].toUpperCase()}`
            : 'Task';

    return (
        <Drawer isOpen={isOpen} onClose={() => { void handleClose(); }} title={drawerTitle}>
            {loading ? (
                <div className="p-8 space-y-4" aria-busy="true" aria-label="Loading task">
                    <div className="h-8 w-2/3 shimmer rounded" />
                    <div className="h-4 w-1/3 shimmer rounded" />
                    <div className="h-40 w-full shimmer rounded-lg" />
                    <div className="h-24 w-full shimmer rounded-lg" />
                </div>
            ) : loadError ? (
                <div className="p-8 text-center">
                    <p role="alert" className="text-sm font-bold text-rose-600 mb-4">{loadError}</p>
                    <button
                        type="button"
                        className="btn-primary"
                        onClick={() => {
                            setLoading(true);
                            setLoadError(null);
                            fetchTask()
                                .catch((error: { response?: { data?: { error?: string } } }) => {
                                    setLoadError(error?.response?.data?.error || 'Failed to load task details');
                                })
                                .finally(() => setLoading(false));
                        }}
                    >
                        Retry
                    </button>
                </div>
            ) : (
                <div className="flex flex-col md:flex-row h-full overflow-y-auto md:overflow-hidden">
                    {/* Main content */}
                    <div className="flex-1 min-w-0 md:overflow-y-auto custom-scrollbar p-5 md:p-8">
                        <div className="flex items-center justify-between gap-4 mb-4 flex-wrap">
                            <div className="flex items-center gap-2 text-[11.5px] font-medium text-slate-400">
                                <span>Project</span>
                                <span className="text-slate-300" aria-hidden="true">/</span>
                                <span className="text-slate-600">{isNew ? 'New Issue' : drawerTitle}</span>
                            </div>
                            <div className="flex items-center gap-3">
                                <span
                                    aria-live="polite"
                                    className={`text-[11.5px] font-medium ${
                                        saveState === 'error' ? 'text-rose-600' : saveState === 'saved' ? 'text-emerald-600' : 'text-slate-400'
                                    }`}
                                >
                                    {saveLabel}
                                </span>
                                {!isNew && (
                                    <div className={`flex items-center gap-2 p-2 rounded-xl ${isGlass ? 'glass-panel' : 'bg-white/80 border border-slate-900/[0.08]'}`}>
                                        <div className={`p-1.5 rounded-lg ${timerActive && !isPaused ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-slate-100 text-slate-500'}`}>
                                            <Clock size={14} aria-hidden="true" />
                                        </div>
                                        <div className="text-xs font-semibold text-slate-900 flex items-center gap-2 min-w-[70px] tabular-nums">
                                            {timerActive && timerStartTime ? (
                                                <LiveTimerDisplay
                                                    startTime={timerStartTime}
                                                    accumulatedTime={accumulatedSeconds}
                                                    isPaused={isPaused}
                                                    clockOffset={serverClientOffset}
                                                />
                                            ) : '00:00:00'}
                                            {isPaused && <span className="text-[9px] bg-[#fff2e5] text-[#b45309] px-1.5 py-0.5 rounded font-medium">Paused</span>}
                                        </div>
                                        {timerActive && canUpdate && (
                                            <button
                                                type="button"
                                                onClick={handlePauseResume}
                                                aria-label={isPaused ? 'Resume timer' : 'Pause timer'}
                                                className={`p-1.5 rounded-lg transition-colors ${isPaused ? 'bg-[#e6f7ee] text-[#15803d] hover:bg-emerald-100' : 'bg-[#fff2e5] text-[#b45309] hover:bg-amber-100'}`}
                                            >
                                                {isPaused ? <Play size={12} aria-hidden="true" /> : <Pause size={12} aria-hidden="true" />}
                                            </button>
                                        )}
                                        {canUpdate && (
                                            <button
                                                type="button"
                                                onClick={toggleTimer}
                                                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium transition-colors ${timerActive ? 'bg-[#be123c] text-white hover:bg-rose-700' : 'bg-[#111827] text-white hover:bg-slate-800'}`}
                                            >
                                                {timerActive ? 'Stop' : 'Start'}
                                            </button>
                                        )}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Title */}
                        <label htmlFor="task-drawer-title" className="sr-only">Task title</label>
                        <textarea
                            id="task-drawer-title"
                            ref={titleRef}
                            value={form.title}
                            rows={1}
                            readOnly={!canUpdate}
                            aria-readonly={!canUpdate}
                            onChange={(e) => handleTitleChange(e.target.value)}
                            onBlur={() => {
                                if (!canUpdate) return;
                                if (!form.title.trim()) {
                                    setField('title', task?.title || '');
                                    toast.error('Title cannot be empty');
                                }
                            }}
                            onInput={(e) => {
                                const target = e.currentTarget;
                                target.style.height = 'auto';
                                target.style.height = `${target.scrollHeight}px`;
                            }}
                            placeholder="Task title"
                            className="w-full text-lg md:text-2xl font-semibold tracking-tight text-slate-900 placeholder:text-slate-300 border-none focus:ring-0 p-0 bg-transparent leading-tight resize-none mb-6"
                        />

                        {/* Description */}
                        <div className="group mb-8">
                            <span className="flex items-center gap-2 text-xs font-medium text-slate-500 mb-2 select-none">
                                <span className="w-1.5 h-1.5 rounded-full bg-[#111827]" aria-hidden="true" />
                                Description
                            </span>
                            <div className="prose-editor-wrapper border border-slate-200/80 rounded-xl overflow-hidden focus-within:ring-2 focus-within:ring-slate-900/10 focus-within:border-slate-400 transition-all shadow-sm">
                                {canUpdate ? (
                                    <RichTextEditor
                                        value={form.description}
                                        onChange={handleDescriptionChange}
                                        placeholder="Describe the task details, acceptance criteria, and technical notes..."
                                        className="min-h-[160px] border-none"
                                    />
                                ) : (
                                    <div className="min-h-[80px] p-4 text-sm text-slate-600 whitespace-pre-wrap break-words">
                                        {form.description
                                            ? form.description.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim()
                                            : <span className="text-slate-400 italic">No description.</span>}
                                    </div>
                                )}
                            </div>
                        </div>

                        {/* Attachments (existing tasks only) */}
                        {!isNew && task && (
                            <div className="mb-8">
                                <TaskAttachmentsPanel
                                    task={task}
                                    canEdit={canUpdate}
                                    onRefresh={async () => {
                                        const fresh = await tasksApi.get(task.id);
                                        setTask(fresh);
                                    }}
                                />
                            </div>
                        )}

                        {/* Subtasks */}
                        {!isNew && (
                            <div className="space-y-4 mb-8">
                                <div className="flex justify-between items-center">
                                    <h4 className="flex items-center gap-2 text-[11.5px] font-medium text-slate-400">
                                        <CheckSquare size={12} aria-hidden="true" /> Subtasks ({task?.subtasks?.length || 0})
                                    </h4>
                                    <div className="h-[1px] flex-1 bg-slate-100 mx-4" />
                                    {(task?.subtasks?.length || 0) > 0 && (
                                        <span className="ent-badge ent-badge-success tabular-nums">
                                            {task?.subtasks?.filter((s) => doneStatusKeys.has(s.status)).length} / {task?.subtasks?.length} completed
                                        </span>
                                    )}
                                </div>
                                <div className="space-y-2">
                                    {task?.subtasks?.map((sub) => {
                                        const subDone = doneStatusKeys.has(sub.status);
                                        const subMeta = statusMetaByKey.get(sub.status);
                                        return (
                                        <div key={sub.id} className={`flex items-center gap-3 p-3 rounded-xl ${isGlass ? 'glass-panel' : 'bg-white/75 border border-slate-900/[0.08]'} hover:border-slate-300 transition-colors`}>
                                            <input
                                                type="checkbox"
                                                checked={subDone}
                                                onChange={(e) => toggleSubtask(sub.id, e.target.checked)}
                                                disabled={!canUpdate}
                                                aria-label={`Mark ${sub.title} as ${subDone ? defaultTodoStatusKey : defaultDoneStatusKey}`}
                                                className="w-4 h-4 rounded text-[#111827] focus:ring-slate-900 border-slate-300 cursor-pointer disabled:cursor-not-allowed"
                                            />
                                            <div className="flex-1 flex items-center justify-between gap-4 overflow-hidden">
                                                <span className={`text-xs font-medium truncate ${subDone ? 'text-slate-400 line-through' : 'text-slate-800'}`}>
                                                    {sub.title}
                                                </span>
                                                <div className="flex items-center gap-2.5 shrink-0">
                                                    {sub.assignee && (
                                                        <div className="w-6 h-6 rounded-full bg-[#111827] text-white flex items-center justify-center text-[10px] font-semibold" title={sub.assignee.firstName}>
                                                            {sub.assignee.firstName?.[0]}
                                                        </div>
                                                    )}
                                                    <span className={`ent-badge gap-1.5 ${subDone ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                                        {subMeta?.color && (
                                                            <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: subMeta.color }} aria-hidden="true" />
                                                        )}
                                                        {subMeta?.name || fallbackStatusLabel(sub.status)}
                                                    </span>
                                                </div>
                                            </div>
                                        </div>
                                        );
                                    })}
                                    {canCreate && (
                                        <div className={`flex items-center gap-3 p-3 rounded-xl ${isGlass ? 'glass-panel' : 'bg-white/60 border border-dashed border-slate-900/[0.14]'}`}>
                                            <Plus size={14} className="text-slate-400" aria-hidden="true" />
                                            <input
                                                value={newSubtaskTitle}
                                                onChange={(e) => setNewSubtaskTitle(e.target.value)}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') { e.preventDefault(); void addSubtask(); }
                                                }}
                                                placeholder="Add a subtask..."
                                                aria-label="Add a subtask"
                                                className="flex-1 text-xs font-medium outline-none bg-transparent placeholder:text-slate-400"
                                            />
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {/* Activity tabs */}
                        {!isNew && taskId && (
                            <div ref={activitySectionRef} className="mt-10 pt-6 border-t border-slate-100">
                                <div className="flex flex-wrap justify-between items-center gap-3 mb-5">
                                    <div className="ent-seg-tabs">
                                        <button
                                            type="button"
                                            onClick={() => setActiveTab('comments')}
                                            data-active={activeTab === 'comments' ? 'true' : 'false'}
                                            aria-pressed={activeTab === 'comments'}
                                            className="ent-seg-tab inline-flex items-center gap-1.5"
                                        >
                                            <MessageSquare size={13} aria-hidden="true" /> Comments
                                            {commentCount > 0 && <span className="opacity-75 text-[11px] tabular-nums">({commentCount})</span>}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setActiveTab('history')}
                                            data-active={activeTab === 'history' ? 'true' : 'false'}
                                            aria-pressed={activeTab === 'history'}
                                            className="ent-seg-tab inline-flex items-center gap-1.5"
                                        >
                                            <Clock size={13} aria-hidden="true" /> History
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setActiveTab('worklog')}
                                            data-active={activeTab === 'worklog' ? 'true' : 'false'}
                                            aria-pressed={activeTab === 'worklog'}
                                            className="ent-seg-tab inline-flex items-center gap-1.5"
                                        >
                                            <Timer size={13} aria-hidden="true" /> Work log
                                        </button>
                                    </div>
                                    {activeTab === 'worklog' && (
                                        <button
                                            type="button"
                                            onClick={() => setIsLogModalOpen(true)}
                                            className="btn-secondary !py-1.5 !px-3 text-xs inline-flex items-center gap-1.5 whitespace-nowrap"
                                        >
                                            <Plus size={13} aria-hidden="true" /> Log time
                                        </button>
                                    )}
                                </div>

                                <div role="tabpanel" aria-label={activeTab}>
                                    {activeTab === 'comments' && (
                                        <TaskCommentsPanel
                                            taskId={taskId}
                                            onCountChange={setCommentCount}
                                            mentionUsers={mentionUsers}
                                            allowClientVisibility={
                                                projectHasClient !== false ||
                                                form.visibility === 'client' ||
                                                Boolean(task?.createdClientId || task?.clientCreator)
                                            }
                                        />
                                    )}
                                    {activeTab === 'history' && (
                                        <TaskHistoryPanel taskId={taskId} refreshKey={historyRefreshKey} statusLabels={statusLabelsMap} />
                                    )}
                                    {activeTab === 'worklog' && (
                                        <div className="mb-8 py-4 px-1">
                                            <TaskTimesheetList taskId={taskId} projectId={activeProjectId} taskTitle={task?.title} />
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Meta sidebar */}
                    <aside className={`w-full md:w-80 shrink-0 p-5 flex flex-col gap-5 md:overflow-y-auto md:h-full ${isGlass ? 'glass-panel border-t md:border-t-0 md:border-l' : 'bg-white/70 border-t md:border-t-0 md:border-l border-slate-900/[0.08]'}`}>
                        {!projectId && (
                            <div className={`ent-card p-4 shadow-sm border ${isGlass ? 'glass-card' : 'bg-white border-slate-200'}`}>
                                <span className="text-[11.5px] font-medium text-slate-400 block mb-2">Project</span>
                                <div>
                                    <CustomSelect
                                        value={activeProjectId}
                                        onChange={(val) => setActiveProjectId(val)}
                                        options={projectOptions}
                                        className="w-full"
                                        disabled={!isNew}
                                    />
                                </div>
                            </div>
                        )}

                        <div className={`ent-card p-4 shadow-sm border ${isGlass ? 'glass-card' : 'bg-white border-slate-200'}`}>
                            <span className="text-[11.5px] font-medium text-slate-400 block mb-2">Status</span>
                            <div>
                                <CustomSelect
                                    value={form.status}
                                    onChange={(value) => {
                                        setField('status', value);
                                        if (!isNew) queuePatch({ status: value });
                                    }}
                                    options={statusOptions}
                                    className="w-full"
                                    disabled={fieldsReadOnly}
                                />
                            </div>
                        </div>

                        <div className={`ent-card p-4 shadow-sm border ${isGlass ? 'glass-card' : 'bg-white border-slate-200'}`}>
                            <span className="text-[11.5px] font-medium text-slate-400 block mb-2">Priority</span>
                            <div>
                                <CustomSelect
                                    value={form.priority}
                                    onChange={(value) => {
                                        setField('priority', value);
                                        if (!isNew) queuePatch({ priority: value });
                                    }}
                                    options={PRIORITY_OPTIONS}
                                    className="w-full"
                                    disabled={fieldsReadOnly}
                                />
                            </div>
                        </div>

                        <div>
                            <label htmlFor="task-due-date" className="text-[11.5px] font-medium text-slate-400 block mb-1.5">Due Date</label>
                            <input
                                id="task-due-date"
                                type="date"
                                value={form.dueDate}
                                disabled={fieldsReadOnly}
                                onChange={(e) => {
                                    setField('dueDate', e.target.value);
                                    if (!isNew) queuePatch({ dueDate: e.target.value || null });
                                }}
                                className={`ent-input text-xs font-medium ${isGlass ? 'glass-input text-[color:var(--glass-text)]' : ''}`}
                            />
                        </div>

                        <div>
                            <span className="text-[11.5px] font-medium text-slate-400 block mb-1.5">Issue Type</span>
                            <div>
                                <CustomSelect
                                    value={form.type}
                                    onChange={(value) => {
                                        setField('type', value);
                                        if (!isNew) queuePatch({ type: value });
                                    }}
                                    options={TYPE_OPTIONS}
                                    className="w-full"
                                    disabled={fieldsReadOnly}
                                />
                            </div>
                        </div>

                        {(() => {
                            const isClientCreated = Boolean(!isNew && (task?.createdClientId || task?.clientCreator));
                            // Internal projects have no client portal — don't show the toggle.
                            if (projectHasClient === false && !isClientCreated) return null;
                            const isPortalShown = isClientCreated || form.visibility === 'client';
                            return (
                                <div className={`rounded-lg p-3 border ${isPortalShown ? 'bg-emerald-50/70 border-emerald-200' : isGlass ? 'glass-panel' : 'bg-white border-slate-200'}`}>
                                    <label className={`flex items-start gap-2.5 ${isClientCreated || fieldsReadOnly ? 'cursor-default' : 'cursor-pointer'}`}>
                                        <input
                                            type="checkbox"
                                            checked={isPortalShown}
                                            disabled={fieldsReadOnly || isClientCreated}
                                            onChange={(e) => {
                                                const nextVis = e.target.checked ? 'client' : 'internal';
                                                setField('visibility', nextVis);
                                                if (!isNew) queuePatch({ visibility: nextVis });
                                            }}
                                            className="mt-0.5 rounded border-slate-300 text-emerald-600 focus:ring-emerald-500 disabled:cursor-not-allowed"
                                        />
                                        <div>
                                            <span className="text-xs font-semibold text-slate-800 block">Visible to Client Portal</span>
                                            <span className="text-[11px] text-slate-500 block leading-snug mt-0.5">
                                                {isClientCreated
                                                    ? 'Created by client — always visible on Client Portal.'
                                                    : form.visibility === 'client'
                                                        ? 'Shown on the client project board.'
                                                        : 'Hidden from the client (internal only).'}
                                            </span>
                                        </div>
                                    </label>
                                </div>
                            );
                        })()}

                        <div>
                            <label htmlFor="task-points" className="text-[11.5px] font-medium text-slate-400 block mb-1.5">Story Points</label>
                            <input
                                id="task-points"
                                type="number"
                                min={0}
                                value={form.storyPoints}
                                disabled={fieldsReadOnly}
                                onChange={(e) => {
                                    setField('storyPoints', e.target.value);
                                    if (!isNew) {
                                        const points = e.target.value === '' ? 0 : Number(e.target.value);
                                        if (!Number.isNaN(points)) queuePatch({ storyPoints: points });
                                    }
                                }}
                                className={`ent-input text-xs font-medium ${isGlass ? 'glass-input text-[color:var(--glass-text)]' : ''}`}
                                placeholder="0"
                            />
                        </div>

                        {activeProjectId && (
                            <>
                                <div>
                                    <span className="text-[11.5px] font-medium text-slate-400 block mb-1.5">Epic</span>
                                    <div>
                                        <CustomSelect
                                            value={form.epicId}
                                            onChange={(value) => {
                                                setField('epicId', value);
                                                if (!isNew) queuePatch({ epicId: value || null });
                                            }}
                                            options={[{ label: 'No Epic', value: '' }, ...epics.map((epic) => ({ label: epic.title, value: epic.id }))]}
                                            placeholder="Select Epic"
                                            className="w-full"
                                            disabled={fieldsReadOnly}
                                        />
                                    </div>
                                </div>

                                <div>
                                    <span className="text-[11.5px] font-medium text-slate-400 block mb-1.5">Sprint</span>
                                    <div>
                                        <CustomSelect
                                            value={form.sprintId}
                                            onChange={(value) => {
                                                setField('sprintId', value);
                                                if (!isNew) queuePatch({ sprintId: value || null });
                                            }}
                                            options={[{ label: 'Backlog', value: '' }, ...sprints.map((s) => ({ label: `${s.name} (${s.status})`, value: s.id }))]}
                                            placeholder="Select Sprint"
                                            className="w-full"
                                            disabled={fieldsReadOnly}
                                        />
                                    </div>
                                </div>
                            </>
                        )}

                        <div>
                            <span className="text-[11.5px] font-medium text-slate-400 block mb-1.5">Assignees</span>
                            <div>
                                <MultiSelect
                                    value={form.assigneeIds}
                                    onChange={(ids) => {
                                        setField('assigneeIds', ids);
                                        if (!isNew) queuePatch({ assigneeIds: ids });
                                    }}
                                    options={assigneeOptions}
                                    placeholder="Select assignees"
                                    disabled={fieldsReadOnly}
                                />
                            </div>
                        </div>

                        {clientAssigneeOptions.length > 0 && (
                            <div>
                                <span className="text-[11.5px] font-medium text-slate-400 block mb-1.5">Client Assignees</span>
                                <div>
                                    <MultiSelect
                                        value={form.clientAssigneeIds}
                                        onChange={(ids) => {
                                            setField('clientAssigneeIds', ids);
                                            if (!isNew) queuePatch({ clientAssigneeIds: ids });
                                        }}
                                        options={clientAssigneeOptions}
                                        placeholder="Select client members"
                                        disabled={fieldsReadOnly}
                                    />
                                </div>
                            </div>
                        )}

                        {!isNew && task && (
                            <div className={`mt-auto rounded-xl p-3.5 space-y-2 border ${isGlass ? 'glass-panel' : 'bg-white/75 border-slate-900/[0.08]'}`}>
                                <div className="flex justify-between items-center text-xs text-slate-500">
                                    <span>Reporter</span>
                                    <span className="text-slate-900 font-semibold">
                                        {task.creator ? `${task.creator.firstName} ${task.creator.lastName}` : task.clientCreator?.name || 'System'}
                                    </span>
                                </div>
                                <div className="flex justify-between text-xs text-slate-500 border-t border-slate-900/[0.06] pt-2">
                                    <span>Created</span>
                                    <span className="tabular-nums font-medium">{task.createdAt ? formatDate(task.createdAt) : '—'}</span>
                                </div>
                                <div className="flex justify-between text-xs text-slate-500">
                                    <span>Updated</span>
                                    <span className="tabular-nums font-medium">{task.updatedAt ? formatDate(task.updatedAt) : '—'}</span>
                                </div>
                            </div>
                        )}

                        {isNew && (
                            <button
                                type="button"
                                onClick={handleCreate}
                                disabled={isSubmitting || !form.title.trim() || !canCreate}
                                title={!canCreate ? "You don't have permission to create tasks" : undefined}
                                className="w-full btn-primary !py-2.5 flex items-center justify-center gap-2"
                            >
                                {isSubmitting ? <Loader2 size={14} className="animate-spin" aria-hidden="true" /> : 'Create Issue'}
                            </button>
                        )}
                    </aside>
                </div>
            )}

            {!isNew && taskId && (
                <BulkTimeLogModal
                    open={isLogModalOpen}
                    onClose={() => setIsLogModalOpen(false)}
                    defaultEntry={{
                        projectId: activeProjectId,
                        taskId,
                        taskTitle: task?.title,
                    }}
                />
            )}
        </Drawer>
    );
}
