'use client';

/**
 * Shared inline row controls for Task Board List view and Backlog.
 *
 * Uses body-portaled popovers so overflow-hidden cards/tables never clip menus,
 * stops click propagation so opening a menu never opens the task drawer, and
 * supports multi-assignee toggles plus a lightweight quick-comment popover.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
    AlertCircle, Bookmark, Bug, Check, CheckSquare, ChevronDown, Eye, Layout, Loader2, Lock, MessageSquare, Search, Send, UserPlus,
} from 'lucide-react';
import { tasksApi, type TaskComment } from '@/lib/api/tasks';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';

export interface TaskRowStatusOption {
    value: string;
    label: string;
    color?: string;
}

export interface TaskRowMemberOption {
    userId: string;
    firstName: string;
    lastName: string;
}

export interface TaskRowAssignee {
    id: string;
    firstName: string;
    lastName: string;
}

export interface TaskRowClientMemberOption {
    id: string;
    name: string;
    email?: string;
}

export interface TaskRowClientAssignee {
    clientTeamMemberId: string;
    clientTeamMember?: { id: string; name: string; email?: string } | null;
}

function getClientInitials(name?: string | null): string {
    const parts = (name || '').trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return '?';
    return parts.slice(0, 2).map((p) => p[0]).join('').toUpperCase();
}

export const LEGACY_TASK_STATUS_OPTIONS: TaskRowStatusOption[] = [
    { value: 'todo', label: 'To Do', color: '#94a3b8' },
    { value: 'in-progress', label: 'In Progress', color: '#3b82f6' },
    { value: 'review', label: 'Review', color: '#a855f7' },
    { value: 'done', label: 'Done', color: '#10b981' },
];

export const TASK_PRIORITY_OPTIONS = [
    { value: 'low', label: 'Low', dot: 'bg-slate-400', badge: 'bg-slate-50 text-slate-600 border-slate-200' },
    { value: 'medium', label: 'Medium', dot: 'bg-amber-500', badge: 'bg-amber-50 text-amber-700 border-amber-200' },
    { value: 'high', label: 'High', dot: 'bg-orange-500', badge: 'bg-orange-50 text-orange-700 border-orange-200' },
    { value: 'urgent', label: 'Urgent', dot: 'bg-rose-500', badge: 'bg-rose-50 text-rose-700 border-rose-200' },
] as const;

export const TASK_TYPE_OPTIONS = [
    { value: 'task', label: 'Task' },
    { value: 'bug', label: 'Bug' },
    { value: 'issue', label: 'Issue' },
    { value: 'story', label: 'Story' },
    { value: 'epic', label: 'Epic' },
] as const;

export function TaskTypeIcon({ type, size = 14 }: { type?: string | null; size?: number }) {
    switch ((type || '').toLowerCase()) {
        case 'bug':
            return <Bug size={size} className="text-rose-500 shrink-0" aria-hidden="true" />;
        case 'issue':
            return <AlertCircle size={size} className="text-amber-500 shrink-0" aria-hidden="true" />;
        case 'story':
            return <Bookmark size={size} className="text-emerald-500 shrink-0" aria-hidden="true" />;
        case 'epic':
            return <Layout size={size} className="text-purple-600 shrink-0" aria-hidden="true" />;
        default:
            return <CheckSquare size={size} className="text-blue-500 shrink-0" aria-hidden="true" />;
    }
}

const STATUS_FALLBACK_STYLE: Record<string, { badge: string; dot: string }> = {
    'todo': { badge: 'bg-slate-100 text-slate-600 border-slate-200', dot: 'bg-slate-400' },
    'in-progress': { badge: 'bg-blue-50 text-blue-700 border-blue-200', dot: 'bg-blue-500' },
    'review': { badge: 'bg-purple-50 text-purple-700 border-purple-200', dot: 'bg-purple-500' },
    'done': { badge: 'bg-emerald-50 text-emerald-700 border-emerald-200', dot: 'bg-emerald-500' },
};

/** Honest short ID derived from the task UUID (no fake sequential reset per sprint). */
export function formatShortTaskKey(taskId: string): string {
    const seg = String(taskId || '').split('-')[0].slice(0, 6).toUpperCase();
    return seg ? `#${seg}` : '#TASK';
}

export function extractTaskAssignees(task: {
    assignee?: { id?: string; firstName?: string; lastName?: string } | null;
    assignees?: { user?: { id?: string; firstName?: string; lastName?: string } | null }[];
}): TaskRowAssignee[] {
    const map = new Map<string, TaskRowAssignee>();
    for (const row of task.assignees || []) {
        const u = row?.user;
        if (u?.id) {
            map.set(u.id, { id: u.id, firstName: u.firstName || '', lastName: u.lastName || '' });
        }
    }
    if (task.assignee?.id && !map.has(task.assignee.id)) {
        map.set(task.assignee.id, {
            id: task.assignee.id,
            firstName: task.assignee.firstName || '',
            lastName: task.assignee.lastName || '',
        });
    }
    return Array.from(map.values());
}

function getInitials(firstName: string, lastName: string): string {
    const raw = `${firstName} ${lastName}`.trim();
    if (!raw) return '?';
    return raw.split(/\s+/).filter(Boolean).map((p) => p[0]).slice(0, 2).join('').toUpperCase();
}

function stripHtmlPreview(html?: string | null): string {
    if (!html) return '';
    return html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;/gi, "'")
        .replace(/\s+/g, ' ')
        .trim();
}

function shortTimeAgo(date?: string): string {
    if (!date) return '';
    const diffSec = Math.max(0, Math.floor((Date.now() - new Date(date).getTime()) / 1000));
    if (diffSec < 60) return 'just now';
    const min = Math.floor(diffSec / 60);
    if (min < 60) return `${min}m`;
    const hr = Math.floor(min / 60);
    if (hr < 24) return `${hr}h`;
    const d = Math.floor(hr / 24);
    if (d < 7) return `${d}d`;
    return formatDate(date, { month: 'short', day: 'numeric' });
}

interface PortalPopoverProps {
    ariaLabel: string;
    disabled?: boolean;
    width?: number;
    maxHeight?: number;
    align?: 'left' | 'right';
    role?: 'menu' | 'dialog';
    trigger: React.ReactNode;
    onOpenChange?: (open: boolean) => void;
    children: (close: () => void) => React.ReactNode;
}

function PortalPopover({
    ariaLabel,
    disabled = false,
    width = 200,
    maxHeight = 280,
    align = 'right',
    role = 'menu',
    trigger,
    onOpenChange,
    children,
}: PortalPopoverProps) {
    const [open, setOpen] = useState(false);
    const [style, setStyle] = useState<React.CSSProperties>({});
    const triggerRef = useRef<HTMLButtonElement>(null);
    const panelRef = useRef<HTMLDivElement>(null);

    const setOpenState = (next: boolean) => {
        setOpen(next);
        onOpenChange?.(next);
    };

    const toggle = (e: React.MouseEvent) => {
        e.stopPropagation();
        if (disabled) return;
        if (!open && triggerRef.current) {
            const rect = triggerRef.current.getBoundingClientRect();
            const clampedWidth = Math.min(width, window.innerWidth - 16);
            const rawLeft = align === 'left' ? rect.left : rect.right - clampedWidth;
            const left = Math.max(8, Math.min(rawLeft, window.innerWidth - clampedWidth - 8));
            const spaceBelow = window.innerHeight - rect.bottom;
            const openUp = spaceBelow < Math.min(maxHeight, 240) && rect.top > spaceBelow;
            setStyle(openUp
                ? {
                    position: 'fixed',
                    left,
                    width: clampedWidth,
                    bottom: window.innerHeight - rect.top + 4,
                    maxHeight: Math.min(maxHeight, Math.max(120, rect.top - 12)),
                    zIndex: 80,
                }
                : {
                    position: 'fixed',
                    left,
                    width: clampedWidth,
                    top: rect.bottom + 4,
                    maxHeight: Math.min(maxHeight, Math.max(120, spaceBelow - 12)),
                    zIndex: 80,
                });
        }
        setOpenState(!open);
    };

    useEffect(() => {
        if (!open) return;
        const onPointer = (event: MouseEvent) => {
            const target = event.target as Node;
            if (triggerRef.current?.contains(target) || panelRef.current?.contains(target)) return;
            setOpenState(false);
        };
        const onKey = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.stopPropagation();
                setOpenState(false);
            }
        };
        const onScroll = (event: Event) => {
            if (panelRef.current?.contains(event.target as Node)) return;
            setOpenState(false);
        };
        document.addEventListener('mousedown', onPointer);
        document.addEventListener('keydown', onKey);
        window.addEventListener('scroll', onScroll, true);
        return () => {
            document.removeEventListener('mousedown', onPointer);
            document.removeEventListener('keydown', onKey);
            window.removeEventListener('scroll', onScroll, true);
        };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [open]);

    if (disabled) {
        return <span onClick={(e) => e.stopPropagation()}>{trigger}</span>;
    }

    return (
        <span
            className="inline-flex"
            onClick={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onTouchStart={(e) => e.stopPropagation()}
        >
            <button
                ref={triggerRef}
                type="button"
                aria-haspopup={role === 'menu' ? 'menu' : 'dialog'}
                aria-expanded={open}
                aria-label={ariaLabel}
                onClick={toggle}
                onKeyDown={(e) => {
                    if (e.key === ' ' || e.key === 'Enter') e.stopPropagation();
                }}
                className="inline-flex items-center rounded transition-transform duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
            >
                {trigger}
            </button>
            {open && typeof document !== 'undefined' && createPortal(
                <div
                    ref={panelRef}
                    role={role}
                    aria-label={ariaLabel}
                    style={style}
                    onClick={(e) => e.stopPropagation()}
                    onKeyDown={(e) => e.stopPropagation()}
                    className="flex flex-col overflow-y-auto rounded-xl border border-[#e6e9ef] bg-white shadow-[0_12px_32px_-8px_rgb(16_24_40/0.14),0_2px_8px_-2px_rgb(16_24_40/0.06)] animate-fluent-popover origin-top"
                >
                    {children(() => setOpenState(false))}
                </div>,
                document.body
            )}
        </span>
    );
}

// ---------------------------------------------------------------------------
// 1. InlineStatusMenu
// ---------------------------------------------------------------------------

export function InlineStatusMenu({
    status,
    options,
    loadOptions,
    taskTitle,
    disabled = false,
    onChange,
}: {
    status: string;
    options: TaskRowStatusOption[];
    loadOptions?: () => Promise<TaskRowStatusOption[]>;
    taskTitle: string;
    disabled?: boolean;
    onChange: (nextStatus: string) => void;
}) {
    const [loadedOptions, setLoadedOptions] = useState<TaskRowStatusOption[] | null>(null);
    const [loadingOpts, setLoadingOpts] = useState(false);

    const handleOpenChange = (open: boolean) => {
        if (!open) return;
        if (loadOptions && !loadedOptions && !loadingOpts) {
            setLoadingOpts(true);
            loadOptions()
                .then((res) => setLoadedOptions(res))
                .catch(() => setLoadedOptions([]))
                .finally(() => setLoadingOpts(false));
        }
    };

    const resolvedList = loadedOptions && loadedOptions.length > 0
        ? loadedOptions
        : options;
    const list = resolvedList.length > 0 ? resolvedList : LEGACY_TASK_STATUS_OPTIONS;
    const current = list.find((o) => o.value === status);
    const style = STATUS_FALLBACK_STYLE[status] || {
        badge: 'bg-slate-100 text-slate-700 border-slate-200',
        dot: 'bg-slate-400',
    };
    const label = current?.label || status.replace(/[-_]/g, ' ');

    return (
        <PortalPopover
            ariaLabel={`Change status of ${taskTitle}`}
            disabled={disabled}
            width={196}
            align="left"
            onOpenChange={handleOpenChange}
            trigger={(
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md border text-[11.5px] font-medium whitespace-nowrap transition-colors ${disabled ? '' : 'hover:brightness-95 cursor-pointer'} ${style.badge}`}>
                    <span
                        className={`w-1.5 h-1.5 rounded-full shrink-0 ${current?.color ? '' : style.dot}`}
                        style={current?.color ? { backgroundColor: current.color } : undefined}
                        aria-hidden="true"
                    />
                    <span className="truncate max-w-[110px]">{label}</span>
                    {!disabled && <ChevronDown size={10} className="opacity-60 shrink-0" aria-hidden="true" />}
                </span>
            )}
        >
            {(close) => (
                <div className="py-1">
                    {loadingOpts ? (
                        <div className="flex items-center justify-center gap-2 py-3 text-xs text-slate-400">
                            <Loader2 size={12} className="animate-spin" /> Loading statuses…
                        </div>
                    ) : list.map((opt) => {
                        const optStyle = STATUS_FALLBACK_STYLE[opt.value];
                        const active = opt.value === status;
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    if (!active) onChange(opt.value);
                                    close();
                                }}
                                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${active ? 'bg-slate-900/[0.06] font-semibold text-[#0f172a]' : 'text-slate-700 hover:bg-slate-50 font-medium'}`}
                            >
                                <span
                                    className={`w-2 h-2 rounded-full shrink-0 ${opt.color ? '' : optStyle?.dot || 'bg-slate-400'}`}
                                    style={opt.color ? { backgroundColor: opt.color } : undefined}
                                    aria-hidden="true"
                                />
                                <span className="flex-1 truncate">{opt.label}</span>
                                {active && <Check size={12} className="text-[#111827] shrink-0" aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
            )}
        </PortalPopover>
    );
}

// ---------------------------------------------------------------------------
// 2. InlinePriorityMenu
// ---------------------------------------------------------------------------

export function InlinePriorityMenu({
    priority,
    taskTitle,
    disabled = false,
    onChange,
}: {
    priority: string;
    taskTitle: string;
    disabled?: boolean;
    onChange: (nextPriority: string) => void;
}) {
    const current = TASK_PRIORITY_OPTIONS.find((p) => p.value === priority) || TASK_PRIORITY_OPTIONS[1];

    return (
        <PortalPopover
            ariaLabel={`Change priority of ${taskTitle}`}
            disabled={disabled}
            width={156}
            align="left"
            trigger={(
                <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] border text-[11.5px] font-medium whitespace-nowrap transition-colors ${disabled ? '' : 'hover:brightness-95 cursor-pointer'} ${current.badge}`}>
                    <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${current.dot}`} aria-hidden="true" />
                    {current.label}
                    {!disabled && <ChevronDown size={10} className="opacity-60 shrink-0" aria-hidden="true" />}
                </span>
            )}
        >
            {(close) => (
                <div className="py-1">
                    {TASK_PRIORITY_OPTIONS.map((opt) => {
                        const active = opt.value === priority;
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    if (!active) onChange(opt.value);
                                    close();
                                }}
                                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${active ? 'bg-slate-900/[0.06] font-semibold text-[#0f172a]' : 'text-slate-700 hover:bg-slate-50 font-medium'}`}
                            >
                                <span className={`w-2 h-2 rounded-full shrink-0 ${opt.dot}`} aria-hidden="true" />
                                <span className="flex-1">{opt.label}</span>
                                {active && <Check size={12} className="text-[#111827] shrink-0" aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
            )}
        </PortalPopover>
    );
}

// ---------------------------------------------------------------------------
// 2b. InlineTypeMenu
// ---------------------------------------------------------------------------

export function InlineTypeMenu({
    type,
    taskTitle,
    disabled = false,
    compact = false,
    onChange,
}: {
    type: string;
    taskTitle: string;
    disabled?: boolean;
    compact?: boolean;
    onChange: (nextType: string) => void;
}) {
    const normalized = (type || 'task').toLowerCase();
    const current = TASK_TYPE_OPTIONS.find((t) => t.value === normalized);
    const label = current?.label || (type ? type.charAt(0).toUpperCase() + type.slice(1) : 'Task');

    return (
        <PortalPopover
            ariaLabel={`Change issue type of ${taskTitle}`}
            disabled={disabled}
            width={152}
            align="left"
            trigger={
                compact ? (
                    <span
                        title={disabled ? `Type: ${label}` : `Type: ${label} (click to change)`}
                        className={`inline-flex items-center justify-center rounded-md p-1 -m-1 transition-colors ${
                            disabled ? '' : 'hover:bg-slate-100 cursor-pointer'
                        }`}
                    >
                        <TaskTypeIcon type={normalized} size={14} />
                    </span>
                ) : (
                    <span className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-[6px] border border-slate-200 bg-white text-slate-700 text-[11.5px] font-medium whitespace-nowrap transition-colors ${disabled ? '' : 'hover:bg-slate-50 cursor-pointer'}`}>
                        <TaskTypeIcon type={normalized} size={13} />
                        {label}
                        {!disabled && <ChevronDown size={10} className="opacity-60 shrink-0" aria-hidden="true" />}
                    </span>
                )
            }
        >
            {(close) => (
                <div className="py-1">
                    {TASK_TYPE_OPTIONS.map((opt) => {
                        const active = opt.value === normalized;
                        return (
                            <button
                                key={opt.value}
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                    if (!active) onChange(opt.value);
                                    close();
                                }}
                                className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${active ? 'bg-slate-900/[0.06] font-semibold text-[#0f172a]' : 'text-slate-700 hover:bg-slate-50 font-medium'}`}
                            >
                                <TaskTypeIcon type={opt.value} size={13} />
                                <span className="flex-1">{opt.label}</span>
                                {active && <Check size={12} className="text-[#111827] shrink-0" aria-hidden="true" />}
                            </button>
                        );
                    })}
                </div>
            )}
        </PortalPopover>
    );
}

// ---------------------------------------------------------------------------
// 3. InlineAssigneeMenu (Multi-select without wiping existing assignees!)
// ---------------------------------------------------------------------------

export function InlineAssigneeMenu({
    assignees,
    members,
    loadMembers,
    clientAssignees = [],
    clientMembers = [],
    loadClientMembers,
    taskTitle,
    compact = false,
    disabled = false,
    onChange,
    onClientAssigneesChange,
}: {
    assignees: TaskRowAssignee[];
    members: TaskRowMemberOption[];
    loadMembers?: () => Promise<TaskRowMemberOption[]>;
    clientAssignees?: TaskRowClientAssignee[];
    clientMembers?: TaskRowClientMemberOption[];
    loadClientMembers?: () => Promise<TaskRowClientMemberOption[]>;
    taskTitle: string;
    compact?: boolean;
    disabled?: boolean;
    onChange: (nextIds: string[], nextAssignees: TaskRowAssignee[]) => void;
    onClientAssigneesChange?: (nextIds: string[], nextClientAssignees: TaskRowClientAssignee[]) => void;
}) {
    const [loadedMembers, setLoadedMembers] = useState<TaskRowMemberOption[] | null>(null);
    const [loadedClientMembers, setLoadedClientMembers] = useState<TaskRowClientMemberOption[] | null>(null);
    const [loadingMembers, setLoadingMembers] = useState(false);
    const [search, setSearch] = useState('');

    const available = loadedMembers ?? members;
    const availableClients = loadedClientMembers ?? clientMembers;
    const selectedIds = useMemo(() => new Set(assignees.map((a) => a.id)), [assignees]);
    const selectedClientIds = useMemo(
        () => new Set(clientAssignees.map((ca) => ca.clientTeamMemberId)),
        [clientAssignees]
    );

    const fullNames = [
        ...assignees.map((a) => `${a.firstName} ${a.lastName}`.trim()).filter(Boolean),
        ...clientAssignees.map((ca) => (ca.clientTeamMember?.name ? `${ca.clientTeamMember.name} (Client)` : 'Client member')),
    ];
    const tooltip = fullNames.length > 0 ? fullNames.join(', ') : 'Unassigned';

    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return available;
        return available.filter((m) => `${m.firstName} ${m.lastName}`.toLowerCase().includes(q));
    }, [available, search]);

    const filteredClients = useMemo(() => {
        const q = search.trim().toLowerCase();
        if (!q) return availableClients;
        return availableClients.filter((cm) =>
            `${cm.name} ${cm.email || ''}`.toLowerCase().includes(q)
        );
    }, [availableClients, search]);

    const handleOpenChange = (open: boolean) => {
        if (!open) {
            setSearch('');
            return;
        }
        const needStaff = Boolean(loadMembers && members.length === 0 && !loadedMembers);
        const needClients = Boolean(loadClientMembers && clientMembers.length === 0 && !loadedClientMembers);
        if ((needStaff || needClients) && !loadingMembers) {
            setLoadingMembers(true);
            Promise.all([
                needStaff && loadMembers
                    ? loadMembers().then((list) => setLoadedMembers(list)).catch(() => setLoadedMembers([]))
                    : Promise.resolve(),
                needClients && loadClientMembers
                    ? loadClientMembers().then((list) => setLoadedClientMembers(list)).catch(() => setLoadedClientMembers([]))
                    : Promise.resolve(),
            ]).finally(() => setLoadingMembers(false));
        }
    };

    const toggleMember = (m: TaskRowMemberOption) => {
        const nextMap = new Map(assignees.map((a) => [a.id, a]));
        if (nextMap.has(m.userId)) {
            nextMap.delete(m.userId);
        } else {
            nextMap.set(m.userId, { id: m.userId, firstName: m.firstName, lastName: m.lastName });
        }
        const nextList = Array.from(nextMap.values());
        onChange(nextList.map((a) => a.id), nextList);
    };

    const toggleClientMember = (cm: TaskRowClientMemberOption) => {
        if (!onClientAssigneesChange) return;
        const nextMap = new Map(clientAssignees.map((ca) => [ca.clientTeamMemberId, ca]));
        if (nextMap.has(cm.id)) {
            nextMap.delete(cm.id);
        } else {
            nextMap.set(cm.id, {
                clientTeamMemberId: cm.id,
                clientTeamMember: { id: cm.id, name: cm.name, email: cm.email },
            });
        }
        const nextList = Array.from(nextMap.values());
        onClientAssigneesChange(nextList.map((ca) => ca.clientTeamMemberId), nextList);
    };

    const totalAssignedCount = assignees.length + clientAssignees.length;

    const triggerContent = compact ? (
        <span
            title={tooltip}
            className={`inline-flex items-center -space-x-1.5 ${disabled ? '' : 'cursor-pointer hover:opacity-90'}`}
        >
            {totalAssignedCount > 0 ? (
                <>
                    {assignees.slice(0, 2).map((a) => (
                        <span
                            key={a.id}
                            className="w-6 h-6 rounded-full bg-slate-800 text-white text-[9px] font-semibold border-2 border-white flex items-center justify-center shadow-sm"
                        >
                            {getInitials(a.firstName, a.lastName)}
                        </span>
                    ))}
                    {clientAssignees.slice(0, Math.max(0, 2 - assignees.slice(0, 2).length)).map((ca) => (
                        <span
                            key={ca.clientTeamMemberId}
                            className="w-6 h-6 rounded-full bg-[#1d4ed8] text-white text-[9px] font-semibold border-2 border-white flex items-center justify-center shadow-sm"
                        >
                            {getClientInitials(ca.clientTeamMember?.name)}
                        </span>
                    ))}
                    {totalAssignedCount > 2 && (
                        <span className="w-6 h-6 rounded-full bg-slate-200 text-slate-700 text-[9px] font-semibold border-2 border-white flex items-center justify-center">
                            +{totalAssignedCount - 2}
                        </span>
                    )}
                </>
            ) : (
                <span className="w-6 h-6 rounded-full bg-slate-100 border border-dashed border-slate-300 text-slate-400 flex items-center justify-center">
                    <UserPlus size={11} aria-hidden="true" />
                </span>
            )}
        </span>
    ) : (
        <span
            title={tooltip}
            className={`inline-flex items-center gap-1.5 max-w-[200px] rounded px-1.5 py-0.5 transition-colors ${disabled ? '' : 'hover:bg-slate-100 cursor-pointer'}`}
        >
            {totalAssignedCount > 0 ? (
                <>
                    <span className="inline-flex -space-x-1.5 shrink-0">
                        {assignees.slice(0, 2).map((a) => (
                            <span
                                key={a.id}
                                className="w-5 h-5 rounded-full bg-slate-800 text-white text-[9px] font-semibold border border-white flex items-center justify-center"
                            >
                                {getInitials(a.firstName, a.lastName)}
                            </span>
                        ))}
                        {clientAssignees.slice(0, Math.max(0, 3 - assignees.slice(0, 2).length)).map((ca) => (
                            <span
                                key={ca.clientTeamMemberId}
                                className="w-5 h-5 rounded-full bg-[#1d4ed8] text-white text-[9px] font-semibold border border-white flex items-center justify-center"
                            >
                                {getClientInitials(ca.clientTeamMember?.name)}
                            </span>
                        ))}
                        {totalAssignedCount > 3 && (
                            <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 text-[9px] font-semibold border border-white flex items-center justify-center">
                                +{totalAssignedCount - 3}
                            </span>
                        )}
                    </span>
                    <span className="text-[11px] font-medium text-slate-700 truncate">
                        {totalAssignedCount === 1
                            ? (assignees[0]
                                ? `${assignees[0].firstName} ${assignees[0].lastName}`.trim()
                                : (clientAssignees[0]?.clientTeamMember?.name || 'Client member'))
                            : assignees[0]
                                ? `${assignees[0].firstName} +${totalAssignedCount - 1}`
                                : `${clientAssignees[0]?.clientTeamMember?.name || 'Client'} +${totalAssignedCount - 1}`}
                    </span>
                </>
            ) : (
                <span className="inline-flex items-center gap-1 text-[11px] font-medium text-slate-400">
                    <UserPlus size={12} aria-hidden="true" /> Unassigned
                </span>
            )}
        </span>
    );

    return (
        <PortalPopover
            ariaLabel={`Assign ${taskTitle}`}
            disabled={disabled}
            width={256}
            maxHeight={340}
            onOpenChange={handleOpenChange}
            trigger={triggerContent}
        >
            {(close) => (
                <div className="flex flex-col">
                    {(available.length + availableClients.length) > 5 && (
                        <div className="p-2 border-b border-slate-100">
                            <div className="relative">
                                <Search size={12} className="absolute left-2 top-1/2 -translate-y-1/2 text-slate-400" aria-hidden="true" />
                                <input
                                    type="text"
                                    value={search}
                                    onChange={(e) => setSearch(e.target.value)}
                                    placeholder="Search members..."
                                    className="w-full rounded-lg border border-slate-900/[0.08] pl-7 pr-2 py-1 text-xs outline-none focus:border-[#111827]"
                                />
                            </div>
                        </div>
                    )}
                    <div className="py-1">
                        {loadingMembers ? (
                            <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-400">
                                <Loader2 size={13} className="animate-spin" /> Loading members…
                            </div>
                        ) : (
                            <>
                                {totalAssignedCount > 0 && (
                                    <button
                                        type="button"
                                        role="menuitem"
                                        onClick={() => {
                                            onChange([], []);
                                            onClientAssigneesChange?.([], []);
                                            close();
                                        }}
                                        className="w-full px-3 py-1.5 text-left text-[11px] font-medium text-rose-600 hover:bg-rose-50 border-b border-slate-100"
                                    >
                                        Clear all assignees
                                    </button>
                                )}
                                {filtered.length > 0 && filteredClients.length > 0 && (
                                    <p className="px-3 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                                        Team
                                    </p>
                                )}
                                {filtered.map((m) => {
                                    const active = selectedIds.has(m.userId);
                                    const name = `${m.firstName} ${m.lastName}`.trim();
                                    return (
                                        <button
                                            key={m.userId}
                                            type="button"
                                            role="menuitemcheckbox"
                                            aria-checked={active}
                                            onClick={() => toggleMember(m)}
                                            className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${active ? 'bg-slate-900/[0.06] text-[#0f172a] font-medium' : 'text-slate-700 hover:bg-slate-50'}`}
                                        >
                                            <span className="w-5 h-5 rounded-full bg-slate-200 text-slate-700 text-[9px] font-semibold flex items-center justify-center shrink-0">
                                                {getInitials(m.firstName, m.lastName)}
                                            </span>
                                            <span className="flex-1 truncate">{name}</span>
                                            <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${active ? 'bg-[#111827] border-[#111827] text-white' : 'border-slate-300 bg-white'}`}>
                                                {active && <Check size={10} aria-hidden="true" />}
                                            </span>
                                        </button>
                                    );
                                })}
                                {filteredClients.length > 0 && (
                                    <>
                                        <p className="px-3 pt-2 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-[#1d4ed8] border-t border-slate-100 mt-1">
                                            Client Team
                                        </p>
                                        {filteredClients.map((cm) => {
                                            const active = selectedClientIds.has(cm.id);
                                            return (
                                                <button
                                                    key={cm.id}
                                                    type="button"
                                                    role="menuitemcheckbox"
                                                    aria-checked={active}
                                                    onClick={() => toggleClientMember(cm)}
                                                    className={`flex w-full items-center gap-2 px-3 py-1.5 text-left text-xs transition-colors ${active ? 'bg-sky-500/10 text-[#0f172a] font-medium' : 'text-slate-700 hover:bg-slate-50'}`}
                                                >
                                                    <span className="w-5 h-5 rounded-full bg-[#1d4ed8] text-white text-[9px] font-semibold flex items-center justify-center shrink-0">
                                                        {getClientInitials(cm.name)}
                                                    </span>
                                                    <span className="flex-1 min-w-0">
                                                        <span className="block truncate">{cm.name}</span>
                                                        {cm.email && (
                                                            <span className="block text-[10px] text-slate-400 truncate">{cm.email}</span>
                                                        )}
                                                    </span>
                                                    <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${active ? 'bg-[#1d4ed8] border-[#1d4ed8] text-white' : 'border-slate-300 bg-white'}`}>
                                                        {active && <Check size={10} aria-hidden="true" />}
                                                    </span>
                                                </button>
                                            );
                                        })}
                                    </>
                                )}
                                {filtered.length === 0 && filteredClients.length === 0 && (
                                    <p className="px-3 py-3 text-center text-xs text-slate-400">
                                        {available.length === 0 && availableClients.length === 0
                                            ? 'No project members found'
                                            : 'No matching members'}
                                    </p>
                                )}
                            </>
                        )}
                    </div>
                </div>
            )}
        </PortalPopover>
    );
}

// ---------------------------------------------------------------------------
// 4. InlineQuickComment
// ---------------------------------------------------------------------------

export function InlineQuickComment({
    taskId,
    taskTitle,
    count = 0,
    hasUnanswered = false,
    onCommentAdded,
    onOpenFullThread,
}: {
    taskId: string;
    taskTitle: string;
    count?: number;
    hasUnanswered?: boolean;
    onCommentAdded?: () => void;
    onOpenFullThread: () => void;
}) {
    const toast = useToast();
    const [comments, setComments] = useState<TaskComment[]>([]);
    const [loading, setLoading] = useState(false);
    const [draft, setDraft] = useState('');
    const [isInternal, setIsInternal] = useState(true);
    const [posting, setPosting] = useState(false);
    const [localDelta, setLocalDelta] = useState(0);

    const shownCount = count + localDelta;

    const loadRecent = async () => {
        setLoading(true);
        try {
            const list = await tasksApi.comments(taskId);
            setComments(Array.isArray(list) ? list : []);
        } catch {
            setComments([]);
        } finally {
            setLoading(false);
        }
    };

    const submit = async () => {
        const text = draft.trim();
        if (!text || posting) return;
        setPosting(true);
        try {
            const html = `<p>${text
                .replace(/&/g, '&amp;')
                .replace(/</g, '&lt;')
                .replace(/>/g, '&gt;')
                .replace(/\n/g, '<br />')}</p>`;
            await tasksApi.addComment(taskId, { content: html, isInternal });
            setDraft('');
            setLocalDelta((d) => d + 1);
            toast.success('Comment posted');
            onCommentAdded?.();
            await loadRecent();
        } catch {
            toast.error('Failed to post comment');
        } finally {
            setPosting(false);
        }
    };

    const recent = comments.slice(-3);

    return (
        <PortalPopover
            ariaLabel={`Comments for ${taskTitle}`}
            role="dialog"
            width={320}
            maxHeight={420}
            align="right"
            onOpenChange={(open) => {
                if (open) void loadRecent();
            }}
            trigger={(
                <span
                    title="Quick comment"
                    className={`relative inline-flex items-center gap-1 px-2 py-1 rounded border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap ${
                        hasUnanswered
                            ? 'bg-amber-50 text-amber-700 border-amber-200 hover:bg-amber-100'
                            : shownCount > 0
                                ? 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50 hover:text-primary-700'
                                : 'bg-transparent text-slate-400 border-transparent hover:border-slate-200 hover:bg-slate-50 hover:text-slate-700'
                    }`}
                >
                    <MessageSquare size={12} aria-hidden="true" />
                    <span className="tabular-nums">{shownCount}</span>
                    {hasUnanswered && (
                        <span className="w-1.5 h-1.5 rounded-full bg-amber-500" aria-label="Unanswered client comment" />
                    )}
                </span>
            )}
        >
            {(close) => (
                <div className="flex flex-col">
                    <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-900/[0.06] bg-white/80">
                        <span className="text-xs font-semibold text-slate-800 truncate">Comments · {taskTitle}</span>
                        <button
                            type="button"
                            onClick={() => { close(); onOpenFullThread(); }}
                            className="text-[11px] font-medium text-[#0f172a] hover:underline whitespace-nowrap shrink-0"
                        >
                            Full thread
                        </button>
                    </div>

                    <div className="max-h-44 overflow-y-auto px-3 py-2 space-y-2">
                        {loading ? (
                            <div className="flex items-center justify-center gap-2 py-4 text-xs text-slate-400">
                                <Loader2 size={13} className="animate-spin" /> Loading comments…
                            </div>
                        ) : recent.length === 0 ? (
                            <p className="py-4 text-center text-xs text-slate-400">No comments yet.</p>
                        ) : (
                            recent.map((c) => {
                                const author = c.user
                                    ? `${c.user.firstName} ${c.user.lastName}`.trim()
                                    : c.clientMember?.name || c.client?.name || 'System';
                                const isClient = Boolean(c.clientId || c.clientMemberId || c.clientMember);
                                return (
                                    <div key={c.id} className={`rounded-lg border px-2.5 py-2 text-xs ${c.isInternal ? 'bg-white/70 border-slate-900/[0.08]' : isClient ? 'bg-[#fff2e5]/65 border-[#fed7aa]/70' : 'bg-white border-slate-900/[0.08]'}`}>
                                        <div className="flex items-center justify-between gap-2 mb-0.5">
                                            <span className="font-semibold text-slate-800 truncate">{author}</span>
                                            <span className="text-[10px] text-slate-400 shrink-0">{shortTimeAgo(c.createdAt)}</span>
                                        </div>
                                        <p className="text-slate-600 line-clamp-2 break-words">{stripHtmlPreview(c.content)}</p>
                                    </div>
                                );
                            })
                        )}
                    </div>

                    <div className="border-t border-slate-900/[0.06] p-2.5 space-y-2 bg-white">
                        <textarea
                            value={draft}
                            onChange={(e) => setDraft(e.target.value)}
                            onKeyDown={(e) => {
                                if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                                    e.preventDefault();
                                    void submit();
                                }
                            }}
                            rows={2}
                            placeholder="Write a quick comment… (Ctrl+Enter)"
                            className="ent-textarea w-full !px-2.5 !py-1.5 text-xs resize-none"
                        />
                        <div className="flex items-center justify-between gap-2">
                            <div className="inline-flex rounded-[10px] border border-slate-900/[0.08] bg-slate-100/80 p-0.5" role="group" aria-label="Comment visibility">
                                <button
                                    type="button"
                                    onClick={() => setIsInternal(true)}
                                    aria-pressed={isInternal}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium transition-colors ${isInternal ? 'bg-[#111827] text-white shadow-sm' : 'text-slate-600'}`}
                                >
                                    <Lock size={9} /> Internal
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsInternal(false)}
                                    aria-pressed={!isInternal}
                                    className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-medium transition-colors ${!isInternal ? 'bg-[#b45309] text-white shadow-sm' : 'text-slate-600'}`}
                                >
                                    <Eye size={9} /> Client
                                </button>
                            </div>
                            <button
                                type="button"
                                onClick={() => void submit()}
                                disabled={!draft.trim() || posting}
                                className={`inline-flex items-center gap-1 px-3 py-1 rounded-lg text-[11px] font-semibold text-white disabled:opacity-40 ${isInternal ? 'bg-[#111827] hover:bg-slate-800' : 'bg-[#b45309] hover:bg-amber-800'}`}
                            >
                                <Send size={10} /> {posting ? '…' : 'Send'}
                            </button>
                        </div>
                    </div>
                </div>
            )}
        </PortalPopover>
    );
}
