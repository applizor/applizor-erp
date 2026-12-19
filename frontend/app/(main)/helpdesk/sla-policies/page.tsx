'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Clock } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Switch } from '@/components/ui/Switch';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { helpdeskApi, SlaPolicy, TicketPriority } from '@/lib/api/helpdesk';

// Same bounds as the backend (`SLA_MAX_MINUTES`, §5.1); no client-side invention.
const MIN_MINUTES = 1;
const MAX_MINUTES = 525600;

const PRIORITY_ORDER: TicketPriority[] = ['urgent', 'high', 'medium', 'low'];

const PRIORITY_META: Record<TicketPriority, { label: string; badge: string }> = {
    urgent: { label: 'Urgent', badge: 'ent-badge ent-badge-danger' },
    high: { label: 'High', badge: 'ent-badge ent-badge-warning' },
    medium: { label: 'Medium', badge: 'ent-badge ent-badge-info' },
    low: { label: 'Low', badge: 'ent-badge ent-badge-neutral' },
};

interface DraftRow {
    firstResponseMinutes: string;
    resolutionMinutes: string;
    isActive: boolean;
}

type FieldErrors = {
    firstResponseMinutes?: string;
    resolutionMinutes?: string;
};

const toDraft = (policy: SlaPolicy): DraftRow => ({
    firstResponseMinutes: String(policy.firstResponseMinutes),
    resolutionMinutes: String(policy.resolutionMinutes),
    isActive: policy.isActive,
});

/** Human-readable duration for the hint under each input (`480` → `8h`). */
const formatDuration = (minutes: number): string => {
    const days = Math.floor(minutes / 1440);
    const hours = Math.floor((minutes % 1440) / 60);
    const mins = minutes % 60;
    const parts: string[] = [];
    if (days) parts.push(`${days}d`);
    if (hours) parts.push(`${hours}h`);
    if (mins) parts.push(`${mins}m`);
    return parts.join(' ') || '0m';
};

/** Whole minutes only, 1-525600; anything else is invalid. */
const parseMinutes = (raw: string): number | null => {
    const trimmed = raw.trim();
    if (!/^\d+$/.test(trimmed)) return null;
    const value = Number(trimmed);
    return value >= MIN_MINUTES && value <= MAX_MINUTES ? value : null;
};

const validateDraft = (draft: DraftRow): FieldErrors => {
    const errors: FieldErrors = {};
    if (parseMinutes(draft.firstResponseMinutes) === null) {
        errors.firstResponseMinutes = `Must be a whole number between ${MIN_MINUTES} and ${MAX_MINUTES} minutes`;
    }
    if (parseMinutes(draft.resolutionMinutes) === null) {
        errors.resolutionMinutes = `Must be a whole number between ${MIN_MINUTES} and ${MAX_MINUTES} minutes`;
    }
    return errors;
};

const minutesHint = (raw: string): string => {
    const value = parseMinutes(raw);
    return value === null ? `${MIN_MINUTES}–${MAX_MINUTES} minutes` : `= ${formatDuration(value)}`;
};

/**
 * `/helpdesk/sla-policies` (spec §9.3, D6-U3): one editable row per priority
 * with first-response/resolution minutes and an active switch. Every row is
 * saved individually via `PUT /tickets/sla-policies/:priority`; the backend
 * is the only source of truth for the stored values.
 */
export default function SlaPoliciesPage() {
    const { can } = usePermission();
    const canUpdate = can('Ticket', 'update');
    const toast = useToast();

    const [policies, setPolicies] = useState<SlaPolicy[] | null>(null);
    const [drafts, setDrafts] = useState<Record<string, DraftRow>>({});
    const [fieldErrors, setFieldErrors] = useState<Record<string, FieldErrors>>({});
    const [saving, setSaving] = useState<Record<string, boolean>>({});
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    // Load the four policies (the backend seeds the default matrix on first GET).
    useEffect(() => {
        if (!canUpdate) return;
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError('');
            try {
                const rows = await helpdeskApi.listSlaPolicies();
                if (cancelled) return;
                const ordered = [...rows].sort(
                    (a, b) => PRIORITY_ORDER.indexOf(a.priority) - PRIORITY_ORDER.indexOf(b.priority)
                );
                setPolicies(ordered);
                setDrafts(Object.fromEntries(ordered.map((policy) => [policy.priority, toDraft(policy)])));
                setFieldErrors({});
            } catch (err: any) {
                if (cancelled) return;
                setPolicies(null);
                setError(err?.response?.data?.error || 'Failed to load SLA policies');
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [reloadKey, canUpdate]);

    const isDirty = (policy: SlaPolicy): boolean => {
        const draft = drafts[policy.priority];
        if (!draft) return false;
        return (
            draft.firstResponseMinutes !== String(policy.firstResponseMinutes) ||
            draft.resolutionMinutes !== String(policy.resolutionMinutes) ||
            draft.isActive !== policy.isActive
        );
    };

    const handleDraftChange = (priority: TicketPriority, patch: Partial<DraftRow>) => {
        setDrafts((prev) => ({ ...prev, [priority]: { ...prev[priority], ...patch } }));
        // A field being edited drops its stale error; it re-validates on blur or save.
        setFieldErrors((prev) => {
            const next: FieldErrors = { ...prev[priority] };
            if (patch.firstResponseMinutes !== undefined) delete next.firstResponseMinutes;
            if (patch.resolutionMinutes !== undefined) delete next.resolutionMinutes;
            return { ...prev, [priority]: next };
        });
    };

    const handleFieldBlur = (priority: TicketPriority, field: keyof FieldErrors) => {
        const errors = validateDraft(drafts[priority]);
        setFieldErrors((prev) => ({ ...prev, [priority]: { ...prev[priority], [field]: errors[field] } }));
    };

    const handleSave = async (policy: SlaPolicy) => {
        const priority = policy.priority;
        const draft = drafts[priority];
        if (!draft) return;

        const errors = validateDraft(draft);
        if (errors.firstResponseMinutes || errors.resolutionMinutes) {
            setFieldErrors((prev) => ({ ...prev, [priority]: errors }));
            const firstInvalid = errors.firstResponseMinutes
                ? `sla-${priority}-first-response`
                : `sla-${priority}-resolution`;
            document.getElementById(firstInvalid)?.focus();
            return;
        }

        setSaving((prev) => ({ ...prev, [priority]: true }));
        try {
            const updated = await helpdeskApi.updateSlaPolicy(priority, {
                firstResponseMinutes: Number(draft.firstResponseMinutes),
                resolutionMinutes: Number(draft.resolutionMinutes),
                isActive: draft.isActive,
            });
            setPolicies((prev) =>
                prev ? prev.map((row) => (row.priority === priority ? updated : row)) : prev
            );
            setDrafts((prev) => ({ ...prev, [priority]: toDraft(updated) }));
            setFieldErrors((prev) => ({ ...prev, [priority]: {} }));
            toast.success(`${PRIORITY_META[priority].label} SLA policy saved`);
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to save SLA policy');
        } finally {
            setSaving((prev) => ({ ...prev, [priority]: false }));
        }
    };

    // Page-level gate first: no data UI (or fetch) before this (§9.3).
    if (!canUpdate) return <AccessDenied />;

    return (
        <div className="space-y-4">
            <PageHeader
                title="SLA Policies"
                subtitle="First response and resolution targets per priority"
                icon={Clock}
                actions={
                    <Link
                        href="/helpdesk"
                        className="ent-button-secondary inline-flex items-center gap-1.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                    >
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to Helpdesk
                    </Link>
                }
            />

            <div className="ent-card p-4 md:p-5">
                <p className="text-[11px] font-bold text-slate-800">
                    SLA clocks run on calendar time (24×7) and are measured in minutes from ticket
                    creation.
                </p>
                <p className="mt-1 text-[10px] font-medium text-slate-500">
                    Changes apply to new tickets, and to unresolved tickets when their priority
                    changes.
                </p>
            </div>

            {error ? (
                <ErrorState title="Couldn't load SLA policies" message={error} onRetry={reload} />
            ) : loading ? (
                <div className="space-y-3" role="status" aria-label="Loading SLA policies">
                    {Array.from({ length: 4 }).map((_, index) => (
                        <div key={index} className="ent-card p-4 md:p-5">
                            <div className="flex flex-col gap-4 lg:flex-row lg:items-center">
                                <Skeleton className="h-6 w-24" />
                                <div className="grid flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                                    <Skeleton className="h-10 w-full" />
                                    <Skeleton className="h-10 w-full" />
                                </div>
                                <Skeleton className="h-9 w-40" />
                            </div>
                        </div>
                    ))}
                </div>
            ) : !policies || policies.length === 0 ? (
                <EmptyState
                    icon={Clock}
                    title="No SLA policies"
                    description="Policies are created automatically for each priority. Reload to fetch them."
                    action={
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={reload}
                            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                        >
                            Reload
                        </Button>
                    }
                />
            ) : (
                <div className="space-y-3">
                    {policies.map((policy) => {
                        const meta = PRIORITY_META[policy.priority] ?? {
                            label: policy.priority,
                            badge: 'ent-badge ent-badge-neutral',
                        };
                        const draft = drafts[policy.priority];
                        if (!draft) return null;

                        const errors = fieldErrors[policy.priority] ?? {};
                        const isSaving = Boolean(saving[policy.priority]);
                        const dirty = isDirty(policy);
                        const firstId = `sla-${policy.priority}-first-response`;
                        const resolutionId = `sla-${policy.priority}-resolution`;
                        const labelId = `sla-${policy.priority}-label`;

                        return (
                            <div
                                key={policy.priority}
                                role="group"
                                aria-labelledby={labelId}
                                className="ent-card p-4 md:p-5"
                            >
                                <div className="flex flex-col gap-4 lg:flex-row lg:items-start">
                                    <div className="flex items-center gap-2 lg:w-44 lg:shrink-0 lg:pt-5">
                                        <span
                                            id={labelId}
                                            className={`${meta.badge} inline-flex items-center gap-1.5`}
                                        >
                                            <span
                                                className="h-1.5 w-1.5 shrink-0 rounded-full bg-current"
                                                aria-hidden="true"
                                            />
                                            {meta.label}
                                        </span>
                                        {!draft.isActive && (
                                            <span className="ent-badge ent-badge-neutral">Inactive</span>
                                        )}
                                    </div>

                                    <div className="grid min-w-0 flex-1 grid-cols-1 gap-3 sm:grid-cols-2">
                                        <div className="min-w-0 space-y-1.5">
                                            <Label
                                                htmlFor={firstId}
                                                className="ent-label"
                                            >
                                                First response (minutes)
                                            </Label>
                                            <Input
                                                id={firstId}
                                                type="number"
                                                inputMode="numeric"
                                                min={MIN_MINUTES}
                                                max={MAX_MINUTES}
                                                step={1}
                                                value={draft.firstResponseMinutes}
                                                onChange={(e) =>
                                                    handleDraftChange(policy.priority, {
                                                        firstResponseMinutes: e.target.value,
                                                    })
                                                }
                                                onBlur={() =>
                                                    handleFieldBlur(policy.priority, 'firstResponseMinutes')
                                                }
                                                disabled={isSaving}
                                                aria-invalid={errors.firstResponseMinutes ? true : undefined}
                                                aria-describedby={
                                                    errors.firstResponseMinutes
                                                        ? `${firstId}-error`
                                                        : `${firstId}-hint`
                                                }
                                                className={errors.firstResponseMinutes ? 'ent-input-error' : ''}
                                            />
                                            {errors.firstResponseMinutes ? (
                                                <p
                                                    id={`${firstId}-error`}
                                                    className="text-[10px] font-bold text-rose-600"
                                                >
                                                    {errors.firstResponseMinutes}
                                                </p>
                                            ) : (
                                                <p
                                                    id={`${firstId}-hint`}
                                                    className="text-[10px] font-medium text-slate-500"
                                                >
                                                    {minutesHint(draft.firstResponseMinutes)}
                                                </p>
                                            )}
                                        </div>

                                        <div className="min-w-0 space-y-1.5">
                                            <Label
                                                htmlFor={resolutionId}
                                                className="ent-label"
                                            >
                                                Resolution (minutes)
                                            </Label>
                                            <Input
                                                id={resolutionId}
                                                type="number"
                                                inputMode="numeric"
                                                min={MIN_MINUTES}
                                                max={MAX_MINUTES}
                                                step={1}
                                                value={draft.resolutionMinutes}
                                                onChange={(e) =>
                                                    handleDraftChange(policy.priority, {
                                                        resolutionMinutes: e.target.value,
                                                    })
                                                }
                                                onBlur={() =>
                                                    handleFieldBlur(policy.priority, 'resolutionMinutes')
                                                }
                                                disabled={isSaving}
                                                aria-invalid={errors.resolutionMinutes ? true : undefined}
                                                aria-describedby={
                                                    errors.resolutionMinutes
                                                        ? `${resolutionId}-error`
                                                        : `${resolutionId}-hint`
                                                }
                                                className={errors.resolutionMinutes ? 'ent-input-error' : ''}
                                            />
                                            {errors.resolutionMinutes ? (
                                                <p
                                                    id={`${resolutionId}-error`}
                                                    className="text-[10px] font-bold text-rose-600"
                                                >
                                                    {errors.resolutionMinutes}
                                                </p>
                                            ) : (
                                                <p
                                                    id={`${resolutionId}-hint`}
                                                    className="text-[10px] font-medium text-slate-500"
                                                >
                                                    {minutesHint(draft.resolutionMinutes)}
                                                </p>
                                            )}
                                        </div>
                                    </div>

                                    <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 lg:w-48 lg:shrink-0 lg:flex-col lg:items-end lg:border-t-0 lg:pt-5">
                                        <div className="flex items-center gap-2">
                                            <span className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                                                Active
                                            </span>
                                            <Switch
                                                checked={draft.isActive}
                                                onCheckedChange={(checked) =>
                                                    handleDraftChange(policy.priority, { isActive: checked })
                                                }
                                                disabled={isSaving}
                                                ariaLabel={`${meta.label} SLA policy active`}
                                            />
                                        </div>
                                        <Button
                                            type="button"
                                            size="sm"
                                            onClick={() => handleSave(policy)}
                                            disabled={!dirty || isSaving}
                                            isLoading={isSaving}
                                            aria-label={`Save ${meta.label} SLA policy`}
                                            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                        >
                                            Save
                                        </Button>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}
        </div>
    );
}
