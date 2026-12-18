'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import PageHeader from '@/components/ui/PageHeader';
import { Switch } from '@/components/ui/Switch';
import { Skeleton } from '@/components/ui/Skeleton';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { usePermission } from '@/hooks/usePermission';
import {
    AlertTriangle,
    Bell,
    CalendarCheck,
    CalendarClock,
    CalendarDays,
    CheckSquare,
    FileSpreadsheet,
    FileText,
    LifeBuoy,
    Loader2,
    Mail,
    MessageSquare,
    RefreshCw,
    RotateCcw,
    Send,
    ShieldCheck,
} from 'lucide-react';

// ── Contract (frozen by the notification-preferences design spec) ──────────
// GET /api/settings/notifications
//   → { email: Record<eventKey, boolean>, inApp: Record<eventKey, boolean> }
// PUT /api/settings/notifications
//   body { email?: Record<eventKey, boolean>, inApp?: Record<eventKey, boolean> }

const EVENT_KEYS = [
    'leave_requested',
    'leave_status',
    'task_assigned',
    'invoice_sent',
    'invoice_paid',
    'ticket_created',
    'ticket_reply',
    'interview_scheduled',
    'offer_created',
    'payslip_ready',
] as const;

type EventKey = (typeof EVENT_KEYS)[number];
type Channel = 'email' | 'inApp';
type ChannelMap = Record<EventKey, boolean>;
type Preferences = Record<Channel, ChannelMap>;

interface EventMeta {
    key: EventKey;
    label: string;
    description: string;
    icon: typeof Bell;
}

// Order follows EVENT_KEYS (the contract order).
const EVENTS: EventMeta[] = [
    { key: 'leave_requested', label: 'Leave requested', description: 'A leave request is submitted for approval', icon: CalendarClock },
    { key: 'leave_status', label: 'Leave status updates', description: 'Your leave request is approved or rejected', icon: CalendarCheck },
    { key: 'task_assigned', label: 'Task assigned', description: 'A task is assigned to you', icon: CheckSquare },
    { key: 'invoice_sent', label: 'Invoice sent', description: 'An invoice is emailed to a client', icon: Send },
    { key: 'invoice_paid', label: 'Invoice paid', description: 'A payment is recorded against an invoice', icon: FileText },
    { key: 'ticket_created', label: 'Ticket created', description: 'A new helpdesk ticket is raised', icon: LifeBuoy },
    { key: 'ticket_reply', label: 'Ticket reply', description: 'Someone replies on a support ticket', icon: MessageSquare },
    { key: 'interview_scheduled', label: 'Interview scheduled', description: 'An interview is scheduled', icon: CalendarDays },
    { key: 'offer_created', label: 'Offer created', description: 'An offer is created for a candidate', icon: FileText },
    { key: 'payslip_ready', label: 'Payslip ready', description: 'A payslip is published to you', icon: FileSpreadsheet },
];

const CHANNELS: { key: Channel; label: string; icon: typeof Mail }[] = [
    { key: 'email', label: 'Email', icon: Mail },
    { key: 'inApp', label: 'In-app', icon: Bell },
];

// The contract does not define per-event defaults; until the backend does,
// "reset to defaults" switches every event on for both channels (opt-out).
const EVENT_DEFAULT_ENABLED = true;

function buildChannelMap(enabled: boolean): ChannelMap {
    return EVENT_KEYS.reduce((acc, key) => {
        acc[key] = enabled;
        return acc;
    }, {} as ChannelMap);
}

function buildDefaults(): Preferences {
    return { email: buildChannelMap(EVENT_DEFAULT_ENABLED), inApp: buildChannelMap(EVENT_DEFAULT_ENABLED) };
}

// Fill anything the backend omits with the default so the matrix is always
// complete and every switch has a boolean value.
function normalizePreferences(payload: unknown): Preferences {
    const prefs = buildDefaults();
    if (!payload || typeof payload !== 'object') return prefs;
    const record = payload as Record<string, unknown>;
    (['email', 'inApp'] as Channel[]).forEach((channel) => {
        const map = record[channel];
        if (!map || typeof map !== 'object') return;
        const values = map as Record<string, unknown>;
        EVENT_KEYS.forEach((key) => {
            if (typeof values[key] === 'boolean') prefs[channel][key] = values[key] as boolean;
        });
    });
    return prefs;
}

function errorMessage(err: unknown, fallback: string): string {
    const e = err as { response?: { data?: { error?: string; message?: string } } };
    return e?.response?.data?.error || e?.response?.data?.message || fallback;
}

export default function NotificationSettingsPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const { can } = usePermission();
    const canUpdate = can('Company', 'update');

    const [prefs, setPrefs] = useState<Preferences | null>(null);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [saving, setSaving] = useState(false);
    const [resetting, setResetting] = useState(false);

    // Refs keep the debounced save loop correct without stale closures.
    const prefsRef = useRef<Preferences | null>(null);
    const savedRef = useRef<Preferences | null>(null);
    const dirtyRef = useRef<Set<Channel>>(new Set());
    const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const runningRef = useRef(false);

    const applyPrefs = useCallback((next: Preferences) => {
        prefsRef.current = next;
        setPrefs(next);
    }, []);

    const loadPreferences = useCallback(async () => {
        setLoading(true);
        setLoadError('');
        try {
            const res = await api.get('/settings/notifications');
            const next = normalizePreferences(res.data);
            savedRef.current = next;
            applyPrefs(next);
        } catch (err) {
            setLoadError(errorMessage(err, 'Failed to load notification settings'));
        } finally {
            setLoading(false);
        }
    }, [applyPrefs]);

    useEffect(() => {
        loadPreferences();
    }, [loadPreferences]);

    // Serialized save loop: one PUT at a time, always sending the complete map
    // for every dirty channel (PUT replaces a channel map, never a single key).
    const runSave = useCallback(async () => {
        if (runningRef.current) return;
        runningRef.current = true;
        setSaving(true);
        try {
            while (dirtyRef.current.size > 0) {
                const dirty = Array.from(dirtyRef.current);
                dirtyRef.current.clear();
                const snapshot = prefsRef.current;
                const saved = savedRef.current;
                if (!snapshot || !saved) break;

                const body: Partial<Record<Channel, ChannelMap>> = {};
                dirty.forEach((channel) => {
                    body[channel] = snapshot[channel];
                });

                try {
                    await api.put('/settings/notifications', body);
                    savedRef.current = snapshot;
                } catch (err) {
                    // Revert only the channels this save touched, back to the
                    // last server-confirmed values.
                    const reverted: Preferences = { ...snapshot };
                    dirty.forEach((channel) => {
                        reverted[channel] = saved[channel];
                    });
                    applyPrefs(reverted);
                    dirtyRef.current.clear();
                    toast.error(errorMessage(err, 'Could not save notification settings'));
                    break;
                }
            }
        } finally {
            runningRef.current = false;
            setSaving(false);
        }
    }, [applyPrefs, toast]);

    const scheduleSave = useCallback(() => {
        if (timerRef.current) clearTimeout(timerRef.current);
        timerRef.current = setTimeout(() => {
            timerRef.current = null;
            void runSave();
        }, 400);
    }, [runSave]);

    const handleToggle = (channel: Channel, key: EventKey, value: boolean) => {
        const current = prefsRef.current;
        if (!current || !canUpdate) return;
        applyPrefs({ ...current, [channel]: { ...current[channel], [key]: value } });
        dirtyRef.current.add(channel);
        scheduleSave();
    };

    const handleReset = async () => {
        const ok = await confirm({
            title: 'Reset notification settings',
            message:
                'Every event will be switched back on for both email and in-app notifications. You can turn individual ones off again afterwards.',
            type: 'warning',
            confirmText: 'Reset to defaults',
        });
        if (!ok) return;

        // Defaults replace everything — drop any pending toggle save first.
        if (timerRef.current) {
            clearTimeout(timerRef.current);
            timerRef.current = null;
        }
        dirtyRef.current.clear();

        const previous = prefsRef.current;
        const defaults = buildDefaults();
        applyPrefs(defaults);
        setResetting(true);
        try {
            await api.put('/settings/notifications', defaults);
            savedRef.current = defaults;
            toast.success('Notification settings reset to defaults');
        } catch (err) {
            if (previous) applyPrefs(previous);
            toast.error(errorMessage(err, 'Could not reset notification settings'));
        } finally {
            setResetting(false);
        }
    };

    // Best-effort flush of a pending debounce when navigating away.
    useEffect(() => {
        const dirty = dirtyRef.current;
        return () => {
            if (timerRef.current) clearTimeout(timerRef.current);
            const snapshot = prefsRef.current;
            if (dirty.size > 0 && snapshot) {
                const body: Partial<Record<Channel, ChannelMap>> = {};
                dirty.forEach((channel) => {
                    body[channel] = snapshot[channel];
                });
                api.put('/settings/notifications', body).catch(() => {});
            }
            dirty.clear();
        };
    }, []);

    const resetDisabled = loading || !!loadError || saving || resetting || !canUpdate;

    return (
        <div className="space-y-6 pb-12">
            <PageHeader
                title="Notifications"
                subtitle="Choose which events reach you by email and in-app"
                icon={Bell}
            />

            {loading ? (
                <div className="ent-card overflow-hidden" role="status" aria-live="polite">
                    <span className="sr-only">Loading notification settings…</span>
                    <div className="px-5 py-4 border-b border-slate-50 bg-slate-50/30 flex items-center justify-between gap-3">
                        <Skeleton className="h-3 w-36" />
                        <Skeleton className="h-7 w-28" />
                    </div>
                    <div className="divide-y divide-slate-50">
                        {Array.from({ length: 6 }).map((_, i) => (
                            <div key={i} className="px-5 py-4 flex items-center justify-between gap-6">
                                <div className="flex items-center gap-3 flex-1 min-w-0">
                                    <Skeleton className="h-7 w-7 rounded-md shrink-0" />
                                    <div className="space-y-1.5 flex-1 min-w-0">
                                        <Skeleton className="h-3 w-40 max-w-full" />
                                        <Skeleton className="h-2.5 w-64 max-w-full" />
                                    </div>
                                </div>
                                <div className="flex gap-8 shrink-0">
                                    <Skeleton className="h-6 w-10 rounded-full" />
                                    <Skeleton className="h-6 w-10 rounded-full" />
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            ) : loadError ? (
                <div
                    role="alert"
                    className="ent-card p-6 flex flex-wrap items-center justify-between gap-3 text-[11px] font-bold text-rose-700"
                >
                    <span className="flex items-center gap-2">
                        <AlertTriangle size={14} aria-hidden="true" />
                        {loadError}
                    </span>
                    <button
                        type="button"
                        onClick={loadPreferences}
                        className="btn-secondary px-3 py-1.5 text-[10px] flex items-center gap-1.5"
                    >
                        <RefreshCw size={12} aria-hidden="true" />
                        Retry
                    </button>
                </div>
            ) : prefs ? (
                <div className="ent-card overflow-hidden" aria-busy={saving}>
                    <div className="px-5 py-4 border-b border-slate-50 bg-slate-50/30 flex flex-wrap items-center justify-between gap-3">
                        <div>
                            <h2 className="text-[10px] font-black text-slate-400 uppercase tracking-[0.2em]">
                                Event notifications
                            </h2>
                            <p className="text-[10px] text-slate-500 font-bold mt-1">
                                Changes save automatically.
                            </p>
                        </div>
                        <div className="flex items-center gap-3">
                            <span
                                role="status"
                                aria-live="polite"
                                className="inline-flex items-center gap-1.5 min-w-[64px] text-[9px] font-black uppercase tracking-widest text-primary-600"
                            >
                                {saving && (
                                    <>
                                        <Loader2
                                            size={12}
                                            aria-hidden="true"
                                            className="animate-spin motion-reduce:animate-none"
                                        />
                                        Saving…
                                    </>
                                )}
                            </span>
                            <button
                                type="button"
                                onClick={handleReset}
                                disabled={resetDisabled}
                                className="btn-secondary px-3 py-1.5 text-[10px] flex items-center gap-1.5"
                            >
                                <RotateCcw size={12} aria-hidden="true" />
                                {resetting ? 'Resetting…' : 'Reset to defaults'}
                            </button>
                        </div>
                    </div>

                    {!canUpdate && (
                        <div className="px-5 py-2.5 border-b border-slate-50 bg-slate-50/30 flex items-center gap-2 text-[10px] font-bold text-slate-500">
                            <ShieldCheck size={12} aria-hidden="true" />
                            Read-only: your role can view but not change notification settings.
                        </div>
                    )}

                    <div className="ent-table-container">
                        <table className="ent-table">
                            <caption className="sr-only">
                                Notification preferences by event and delivery channel
                            </caption>
                            <thead>
                                <tr>
                                    <th scope="col">Event</th>
                                    {CHANNELS.map((channel) => {
                                        const Icon = channel.icon;
                                        return (
                                            <th key={channel.key} scope="col" className="w-20 text-center">
                                                <span className="inline-flex items-center gap-1.5">
                                                    <Icon size={10} aria-hidden="true" />
                                                    {channel.label}
                                                </span>
                                            </th>
                                        );
                                    })}
                                </tr>
                            </thead>
                            <tbody>
                                {EVENTS.map((event) => {
                                    const Icon = event.icon;
                                    return (
                                        <tr key={event.key}>
                                            <td className="px-4 py-3">
                                                <div className="flex items-center gap-3">
                                                    <span className="h-7 w-7 shrink-0 rounded-md bg-primary-50 border border-primary-100 flex items-center justify-center text-primary-600">
                                                        <Icon size={14} aria-hidden="true" />
                                                    </span>
                                                    <div className="min-w-0">
                                                        <div className="text-xs font-black text-slate-900 tracking-tight">
                                                            {event.label}
                                                        </div>
                                                        <div className="text-[10px] font-medium text-slate-500">
                                                            {event.description}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            {CHANNELS.map((channel) => (
                                                <td key={channel.key} className="text-center">
                                                    <Switch
                                                        checked={prefs[channel.key][event.key]}
                                                        onCheckedChange={(checked) =>
                                                            handleToggle(channel.key, event.key, checked)
                                                        }
                                                        disabled={!canUpdate || resetting}
                                                        ariaLabel={`${channel.label} notifications for ${event.label}`}
                                                    />
                                                </td>
                                            ))}
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    <div className="px-5 py-3 border-t border-slate-50 bg-slate-50/30 flex flex-wrap items-center gap-x-6 gap-y-1 text-[10px] font-bold text-slate-500">
                        <span className="flex items-center gap-1.5">
                            <Mail size={11} aria-hidden="true" />
                            Email goes to your account address.
                        </span>
                        <span className="flex items-center gap-1.5">
                            <Bell size={11} aria-hidden="true" />
                            In-app alerts appear under the bell in the top bar.
                        </span>
                    </div>
                </div>
            ) : null}
        </div>
    );
}
