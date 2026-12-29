'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import axios from 'axios';
import {
    Activity as ActivityIcon,
    ArrowLeft,
    ArrowRightLeft,
    Briefcase,
    Building2,
    Calendar,
    CheckCircle2,
    CheckSquare,
    Clock,
    Edit,
    FileText,
    Mail,
    MessageSquare,
    Phone,
    Plus,
    Receipt,
    Trash2,
    User,
    Users,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';

import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { StageStepper } from '@/components/ui/DetailBentoPrimitives';
import { Select } from '@/components/ui/Select';
import { Textarea } from '@/components/ui/Textarea';
import { KanbanMoveSelect } from '@/components/ui/KanbanMoveSelect';
import {
    MobileCard,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
} from '@/components/ui/MobileCardList';
import DealFormDialog from '@/components/deals/DealFormDialog';
import type { DealFormSubmitPayload } from '@/components/deals/DealFormDialog';
import DealLostReasonDialog from '@/components/deals/DealLostReasonDialog';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useCurrency } from '@/context/CurrencyContext';
import api from '@/lib/api';
import { dealsApi } from '@/lib/api/deals';
import type {
    CreateDealActivityInput,
    DealActivity,
    DealActivityType,
    DealDetail,
    DealPriority,
    UpdateDealActivityInput,
} from '@/lib/api/deals';
import { DEAL_STAGES } from '@/lib/deal-stages';
import type { DealStage } from '@/lib/deal-stages';
import { formatCurrency as formatMoney, formatDate, formatDateTime } from '@/lib/format';

/**
 * D8-F5: Deal detail page (spec §5.4 of
 * docs/superpowers/specs/2026-12-19-crm-deals-pipeline.md).
 *
 * One route, one file: summary + stage control, activity timeline with CRUD and
 * complete, linked quotations/invoices, and the shared edit/lost-reason
 * dialogs from D8-F2. Every action is gated with `usePermission`; the server
 * enforces the same RBAC independently.
 */

const STAGE_OPTIONS = DEAL_STAGES.map((stage) => ({ value: stage.key, label: stage.label }));

const stageLabel = (stage: string): string =>
    DEAL_STAGES.find((entry) => entry.key === stage)?.label ?? stage;

const PRIORITY_META: Record<DealPriority, { label: string; badgeClass: string }> = {
    low: { label: 'Low', badgeClass: 'ent-badge ent-badge-neutral' },
    medium: { label: 'Medium', badgeClass: 'ent-badge ent-badge-info' },
    high: { label: 'High', badgeClass: 'ent-badge ent-badge-danger' },
};

const ACTIVITY_TYPES: { value: DealActivityType; label: string }[] = [
    { value: 'call', label: 'Call' },
    { value: 'email', label: 'Email' },
    { value: 'meeting', label: 'Meeting' },
    { value: 'note', label: 'Note' },
    { value: 'task', label: 'Task' },
];

const USER_ACTIVITY_TYPES: string[] = ACTIVITY_TYPES.map((type) => type.value);

/** System entries (`stage_change`, `created`) are read-only in the timeline. */
const isUserActivity = (type: string): boolean => USER_ACTIVITY_TYPES.includes(type);

const ACTIVITY_META: Record<string, { icon: LucideIcon; label: string }> = {
    call: { icon: Phone, label: 'Call' },
    email: { icon: Mail, label: 'Email' },
    meeting: { icon: Users, label: 'Meeting' },
    note: { icon: MessageSquare, label: 'Note' },
    task: { icon: CheckSquare, label: 'Task' },
    stage_change: { icon: ArrowRightLeft, label: 'Stage change' },
    created: { icon: Plus, label: 'Created' },
};

const activityMeta = (type: string): { icon: LucideIcon; label: string } =>
    ACTIVITY_META[type] ?? { icon: ActivityIcon, label: type.replace(/_/g, ' ') };

/** Server `{ error }` message when present, else a fallback (spec §3.9). */
const serverErrorMessage = (err: unknown, fallback: string): string => {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        if (data?.error) return data.error;
    }
    return fallback;
};

const isNotFoundError = (err: unknown): boolean =>
    axios.isAxiosError(err) && err.response?.status === 404;

/** `@db.Date` values must not shift a day across timezones. */
const formatDateOnly = (value: string | null | undefined): string => {
    if (!value) return '—';
    const datePart = value.slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(datePart)) return formatDate(value);
    const [year, month, day] = datePart.split('-').map(Number);
    return new Intl.DateTimeFormat('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
        timeZone: 'UTC',
    }).format(new Date(Date.UTC(year, month - 1, day)));
};

/** ISO timestamp → local `datetime-local` value (and back on submit). */
const toDateTimeLocal = (value: string | null | undefined): string => {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    const local = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
    return local.toISOString().slice(0, 16);
};

const fromDateTimeLocal = (value: string): string | null =>
    value ? new Date(value).toISOString() : null;

function StageBadge({ stage }: { stage: string }) {
    const meta = DEAL_STAGES.find((entry) => entry.key === stage);
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-medium ${
                meta?.chipClass ?? 'border-slate-200 bg-slate-100 text-slate-600'
            }`}
        >
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {meta?.label ?? stage}
        </span>
    );
}

function PriorityBadge({ priority }: { priority: DealPriority }) {
    const meta = PRIORITY_META[priority] || PRIORITY_META.medium;
    return (
        <span className={`${meta.badgeClass} inline-flex items-center gap-1.5`}>
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {meta.label}
        </span>
    );
}

function DocumentStatusBadge({ status }: { status: string }) {
    return (
        <span className="ent-badge ent-badge-neutral inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
            {status}
        </span>
    );
}

function Field({ label, children, mono = false }: { label: string; children: ReactNode; mono?: boolean }) {
    return (
        <div className="min-w-0">
            <dt className="text-[11.5px] font-medium text-slate-400">{label}</dt>
            <dd className={`mt-0.5 truncate text-xs font-bold text-slate-900 ${mono ? 'font-mono tabular-nums' : ''}`}>
                {children}
            </dd>
        </div>
    );
}

function DealDetailSkeleton() {
    return (
        <div className="space-y-4" role="status" aria-label="Loading deal">
            <div className="ent-card space-y-3 p-5">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-4 w-1/2" />
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    {Array.from({ length: 6 }).map((_, index) => (
                        <Skeleton key={index} className="h-10 w-full" />
                    ))}
                </div>
            </div>
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="ent-card space-y-3 p-5 lg:col-span-2">
                    <Skeleton className="h-4 w-1/4" />
                    {Array.from({ length: 4 }).map((_, index) => (
                        <Skeleton key={index} className="h-12 w-full" />
                    ))}
                </div>
                <div className="ent-card space-y-3 p-5">
                    <Skeleton className="h-4 w-1/3" />
                    {Array.from({ length: 3 }).map((_, index) => (
                        <Skeleton key={index} className="h-10 w-full" />
                    ))}
                </div>
            </div>
        </div>
    );
}

// ---------------------------------------------------------------------------
// Activity create/edit dialog (§3.6)
// ---------------------------------------------------------------------------

interface ActivityFormState {
    type: DealActivityType;
    title: string;
    description: string;
    outcome: string;
    scheduledAt: string;
    dueDate: string;
    assignedTo: string;
}

const EMPTY_ACTIVITY_FORM: ActivityFormState = {
    type: 'note',
    title: '',
    description: '',
    outcome: '',
    scheduledAt: '',
    dueDate: '',
    assignedTo: '',
};

const activityToForm = (activity: DealActivity): ActivityFormState => ({
    type: (isUserActivity(activity.type) ? activity.type : 'note') as DealActivityType,
    title: activity.title,
    description: activity.description ?? '',
    outcome: activity.outcome ?? '',
    scheduledAt: toDateTimeLocal(activity.scheduledAt),
    dueDate: toDateTimeLocal(activity.dueDate),
    assignedTo: activity.assignedTo ?? '',
});

interface ActivityFormDialogProps {
    isOpen: boolean;
    dealId: string;
    /** `null` = create mode. */
    activity: DealActivity | null;
    onClose: () => void;
    /** Called after a successful save; the page closes the dialog and refreshes. */
    onSaved: () => Promise<void>;
}

function ActivityFormDialog({ isOpen, dealId, activity, onClose, onSaved }: ActivityFormDialogProps) {
    const toast = useToast();
    const [form, setForm] = useState<ActivityFormState>(EMPTY_ACTIVITY_FORM);
    const [assignees, setAssignees] = useState<{ id: string; name: string }[]>([]);
    const [assigneesLoading, setAssigneesLoading] = useState(false);
    const [assigneesError, setAssigneesError] = useState('');
    const [formError, setFormError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        if (!isOpen) return;
        setForm(activity ? activityToForm(activity) : EMPTY_ACTIVITY_FORM);
        setFormError('');
        setSubmitting(false);
    }, [isOpen, activity]);

    // Company users for the assignee select (same source as DealFormDialog).
    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        setAssigneesLoading(true);
        setAssigneesError('');

        (async () => {
            try {
                const response = await api.get('/auth');
                if (cancelled) return;
                const users: Array<{ id: string; name?: string }> = Array.isArray(response.data)
                    ? response.data
                    : [];
                setAssignees(users.map((user) => ({ id: user.id, name: user.name || user.id })));
            } catch {
                if (!cancelled) setAssigneesError('Could not load company users.');
            } finally {
                if (!cancelled) setAssigneesLoading(false);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [isOpen]);

    const update = (patch: Partial<ActivityFormState>) => {
        setForm((prev) => ({ ...prev, ...patch }));
        setFormError('');
    };

    const assigneeOptions = useMemo(() => {
        if (form.assignedTo && !assignees.some((assignee) => assignee.id === form.assignedTo)) {
            return [...assignees, { id: form.assignedTo, name: form.assignedTo }];
        }
        return assignees;
    }, [assignees, form.assignedTo]);

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (!form.title.trim() || submitting) return;

        setSubmitting(true);
        setFormError('');
        try {
            const payload = {
                type: form.type,
                title: form.title.trim(),
                description: form.description.trim() || null,
                outcome: form.outcome.trim() || null,
                scheduledAt: fromDateTimeLocal(form.scheduledAt),
                dueDate: fromDateTimeLocal(form.dueDate),
                assignedTo: form.assignedTo || null,
            };
            const response = activity
                ? await dealsApi.updateActivity(
                      dealId,
                      activity.id,
                      payload satisfies UpdateDealActivityInput
                  )
                : await dealsApi.createActivity(dealId, payload satisfies CreateDealActivityInput);
            toast.success(response.message);
            await onSaved();
        } catch (err: unknown) {
            setFormError(serverErrorMessage(err, 'Failed to save activity'));
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <Dialog
            isOpen={isOpen}
            onClose={onClose}
            title={activity ? 'Edit Activity' : 'New Activity'}
            maxWidth="lg"
        >
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                    <Label htmlFor="activity-title">
                        Title{' '}
                        <span className="text-rose-500" aria-hidden="true">
                            *
                        </span>
                    </Label>
                    <Input
                        id="activity-title"
                        value={form.title}
                        onChange={(event) => update({ title: event.target.value })}
                        placeholder="e.g. Discovery call with Acme"
                        disabled={submitting}
                        required
                    />
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <Label htmlFor="activity-type">Type</Label>
                        <Select
                            id="activity-type"
                            value={form.type}
                            onChange={(event) =>
                                update({ type: event.target.value as DealActivityType })
                            }
                            disabled={submitting}
                        >
                            {ACTIVITY_TYPES.map((type) => (
                                <option key={type.value} value={type.value}>
                                    {type.label}
                                </option>
                            ))}
                        </Select>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="activity-assignee">Assignee</Label>
                        <Select
                            id="activity-assignee"
                            value={form.assignedTo}
                            onChange={(event) => update({ assignedTo: event.target.value })}
                            disabled={submitting || assigneesLoading}
                        >
                            <option value="">Unassigned</option>
                            {assigneeOptions.map((assignee) => (
                                <option key={assignee.id} value={assignee.id}>
                                    {assignee.name}
                                </option>
                            ))}
                        </Select>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="activity-scheduled">Scheduled at</Label>
                        <Input
                            id="activity-scheduled"
                            type="datetime-local"
                            value={form.scheduledAt}
                            onChange={(event) => update({ scheduledAt: event.target.value })}
                            disabled={submitting}
                        />
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="activity-due">Due date</Label>
                        <Input
                            id="activity-due"
                            type="datetime-local"
                            value={form.dueDate}
                            onChange={(event) => update({ dueDate: event.target.value })}
                            disabled={submitting}
                        />
                    </div>
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor="activity-description">Description</Label>
                    <Textarea
                        id="activity-description"
                        rows={2}
                        value={form.description}
                        onChange={(event) => update({ description: event.target.value })}
                        placeholder="What was discussed or planned"
                        disabled={submitting}
                    />
                </div>

                <div className="space-y-1.5">
                    <Label htmlFor="activity-outcome">Outcome</Label>
                    <Textarea
                        id="activity-outcome"
                        rows={2}
                        value={form.outcome}
                        onChange={(event) => update({ outcome: event.target.value })}
                        placeholder="What came out of it"
                        disabled={submitting}
                    />
                </div>

                {assigneesError && (
                    <p role="alert" className="text-[10px] font-bold text-amber-600">
                        {assigneesError}
                    </p>
                )}

                {formError && (
                    <p role="alert" className="text-[11px] font-bold text-rose-600">
                        {formError}
                    </p>
                )}

                <div className="flex justify-end gap-2 pt-2">
                    <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
                        Cancel
                    </Button>
                    <Button
                        type="submit"
                        isLoading={submitting}
                        disabled={!form.title.trim()}
                    >
                        {activity ? 'Save Activity' : 'Create Activity'}
                    </Button>
                </div>
            </form>
        </Dialog>
    );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function DealDetailPage() {
    const params = useParams();
    const router = useRouter();
    const toast = useToast();
    const { confirm } = useConfirm();
    const { can, user } = usePermission();
    const { formatCurrency } = useCurrency();

    const dealId = typeof params.id === 'string' ? params.id : '';

    const canRead = can('Deal', 'read');
    const canUpdate = can('Deal', 'update');
    const canDelete = can('Deal', 'delete');
    const canCreateQuotation = can('Quotation', 'create');
    const canCreateActivity = can('DealActivity', 'create');
    const canUpdateActivity = can('DealActivity', 'update');
    const canDeleteActivity = can('DealActivity', 'delete');

    const [deal, setDeal] = useState<DealDetail | null>(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState('');
    const [notFound, setNotFound] = useState(false);
    const [movingStage, setMovingStage] = useState(false);
    const [editOpen, setEditOpen] = useState(false);
    const [lostOpen, setLostOpen] = useState(false);
    const [deleting, setDeleting] = useState(false);
    const [activityDialogOpen, setActivityDialogOpen] = useState(false);
    const [editingActivity, setEditingActivity] = useState<DealActivity | null>(null);
    const [completingId, setCompletingId] = useState<string | null>(null);

    const load = useCallback(
        async (silent = false) => {
            if (!dealId) return;
            if (!silent) {
                setIsLoading(true);
                setError('');
            }
            try {
                const response = await dealsApi.get(dealId);
                setDeal(response.deal);
                setNotFound(false);
            } catch (err: unknown) {
                if (isNotFoundError(err)) {
                    toast.error(serverErrorMessage(err, 'Deal not found'));
                    setNotFound(true);
                    router.push('/deals');
                } else if (silent) {
                    toast.error(serverErrorMessage(err, 'Failed to refresh deal'));
                } else {
                    setError(serverErrorMessage(err, 'Failed to load deal'));
                }
            } finally {
                if (!silent) setIsLoading(false);
            }
        },
        [dealId, router, toast]
    );

    useEffect(() => {
        if (!canRead) return;
        if (!dealId) {
            setIsLoading(false);
            setNotFound(true);
            return;
        }
        void load();
    }, [canRead, dealId, load]);

    const activities = useMemo(
        () =>
            [...(deal?.activities ?? [])].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
        [deal]
    );

    // Auth hydrates from localStorage in an effect; show the skeleton for that
    // first paint instead of flashing AccessDenied at a permitted user.
    if (!user) return <DealDetailSkeleton />;

    if (!canRead) return <AccessDenied />;

    if (isLoading) return <DealDetailSkeleton />;

    if (notFound) {
        return (
            <EmptyState
                icon={Briefcase}
                title="Deal not found"
                description="It may have been deleted, or you may not have access to it. You are being taken back to the deals page."
                action={
                    <Link href="/deals" className="ent-button-primary">
                        Back to deals
                    </Link>
                }
            />
        );
    }

    if (error || !deal) {
        return (
            <ErrorState
                title="Deal unavailable"
                message={error || 'Deal not found'}
                onRetry={() => void load()}
            />
        );
    }

    const handleStageMove = async (stage: DealStage) => {
        if (!deal || movingStage) return;
        setMovingStage(true);
        try {
            const response = await dealsApi.moveStage(deal.id, { stage });
            toast.success(response.message);
            await load(true);
        } catch (err: unknown) {
            toast.error(serverErrorMessage(err, 'Failed to update deal stage'));
        } finally {
            setMovingStage(false);
        }
    };

    const handleStageChange = (next: string) => {
        const stage = DEAL_STAGES.find((entry) => entry.key === next)?.key;
        if (!stage) return;
        if (stage === 'lost') {
            setLostOpen(true);
            return;
        }
        void handleStageMove(stage);
    };

    // Rejects on failure so DealLostReasonDialog can show the server error inline.
    const handleLostConfirm = async (lostReason: string | null) => {
        if (!deal) return;
        setMovingStage(true);
        try {
            const response = await dealsApi.moveStage(deal.id, {
                stage: 'lost',
                ...(lostReason ? { lostReason } : {}),
            });
            toast.success(response.message);
            setLostOpen(false);
            await load(true);
        } finally {
            setMovingStage(false);
        }
    };

    const handleDealSubmit = async (payload: DealFormSubmitPayload) => {
        if (payload.mode !== 'edit') return;
        const response = await dealsApi.update(payload.dealId, payload.values);
        toast.success(response.message);
        setEditOpen(false);
        await load(true);
    };

    const handleDelete = async () => {
        if (!deal || deleting) return;
        const ok = await confirm({
            title: 'Delete deal',
            message: `Delete "${deal.name}"? Its activities are removed as well.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;

        setDeleting(true);
        try {
            const response = await dealsApi.delete(deal.id);
            toast.success(response.message);
            router.push('/deals');
        } catch (err: unknown) {
            // A 409 (linked quotations) keeps the page open so the user can unlink first.
            toast.error(serverErrorMessage(err, 'Failed to delete deal'));
            setDeleting(false);
        }
    };

    const handleComplete = async (activity: DealActivity) => {
        if (!deal || completingId) return;
        setCompletingId(activity.id);
        try {
            const response = await dealsApi.completeActivity(deal.id, activity.id);
            toast.success(response.message);
            await load(true);
        } catch (err: unknown) {
            toast.error(serverErrorMessage(err, 'Failed to complete activity'));
        } finally {
            setCompletingId(null);
        }
    };

    const handleDeleteActivity = async (activity: DealActivity) => {
        if (!deal) return;
        const ok = await confirm({
            title: 'Delete activity',
            message: `Delete "${activity.title}"?`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;

        try {
            const response = await dealsApi.deleteActivity(deal.id, activity.id);
            toast.success(response.message);
            await load(true);
        } catch (err: unknown) {
            toast.error(serverErrorMessage(err, 'Failed to delete activity'));
        }
    };

    const openCreateActivity = () => {
        setEditingActivity(null);
        setActivityDialogOpen(true);
    };

    const openEditActivity = (activity: DealActivity) => {
        setEditingActivity(activity);
        setActivityDialogOpen(true);
    };

    return (
        <div className="space-y-4">
            <PageHeader
                title={deal.name}
                subtitle={`Owner: ${deal.owner?.name ?? 'Unassigned'} · Created ${formatDate(deal.createdAt)}`}
                icon={Briefcase}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <StageBadge stage={deal.stage} />
                        <Link
                            href="/deals"
                            className="ent-button-secondary inline-flex items-center gap-2"
                        >
                            <ArrowLeft size={14} aria-hidden="true" />
                            Back
                        </Link>
                        {canUpdate && (
                            <button
                                type="button"
                                onClick={() => setEditOpen(true)}
                                className="ent-button-secondary inline-flex items-center gap-2"
                            >
                                <Edit size={14} aria-hidden="true" />
                                Edit
                            </button>
                        )}
                        {canCreateQuotation && (
                            <Link
                                href={`/quotations/create?dealId=${deal.id}`}
                                className="ent-button-secondary inline-flex items-center gap-2"
                            >
                                <FileText size={14} aria-hidden="true" />
                                New Quotation
                            </Link>
                        )}
                        {canDelete && (
                            <button
                                type="button"
                                onClick={() => void handleDelete()}
                                disabled={deleting}
                                className="ent-button-danger inline-flex items-center gap-2 disabled:pointer-events-none disabled:opacity-50"
                            >
                                <Trash2 size={14} aria-hidden="true" />
                                {deleting ? 'Deleting…' : 'Delete'}
                            </button>
                        )}
                    </div>
                }
            />

            <div className="ent-card ent-hero-tint p-5">
                <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-4">
                    <div className="flex flex-wrap items-center gap-2">
                        <PriorityBadge priority={deal.priority} />
                        {deal.owner && (
                            <span className="inline-flex items-center gap-1.5 text-[11.5px] font-medium text-slate-400">
                                <User size={11} aria-hidden="true" />
                                {deal.owner.name}
                            </span>
                        )}
                    </div>
                    <div className="flex items-center gap-2">
                        {movingStage && (
                            <span role="status" className="text-[11.5px] font-medium text-slate-400">
                                Updating…
                            </span>
                        )}
                        <span className="text-[11.5px] font-medium text-slate-400">
                            Stage
                        </span>
                        <KanbanMoveSelect
                            label={`Move "${deal.name}" to stage`}
                            value={deal.stage}
                            options={STAGE_OPTIONS}
                            onChange={handleStageChange}
                            disabled={!canUpdate || movingStage}
                        />
                    </div>
                </div>

                <div className="mt-4 pb-4 border-b border-slate-900/[0.06] flex flex-wrap items-center justify-between gap-3">
                    <StageStepper
                        stages={DEAL_STAGES.filter((s) => s.key !== 'lost').map((s) => ({
                            key: s.key,
                            label: s.label,
                        }))}
                        currentStage={deal.stage}
                        terminalLostKey="lost"
                        onSelectStage={(nextStage) => {
                            if (!canUpdate || movingStage) return;
                            handleStageChange(nextStage as DealStage);
                        }}
                        disabled={!canUpdate || movingStage}
                    />
                    {canUpdate && deal.stage !== 'lost' && (
                        <button
                            type="button"
                            disabled={movingStage}
                            onClick={() => handleStageChange('lost')}
                            className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200/80 bg-[#fdecec]/70 px-3 py-1.5 text-[11.5px] font-medium text-[#be123c] hover:bg-[#fdecec] transition-colors disabled:opacity-50"
                        >
                            Mark lost
                        </button>
                    )}
                </div>

                <div className="mt-4 flex flex-wrap items-end justify-between gap-4">
                    <div className="min-w-0">
                        <p className="text-[12px] font-medium text-[#64748b]">
                            Deal value
                        </p>
                        <p className="mt-1 break-words text-[26px] font-semibold tabular-nums tracking-[-0.025em] text-[#0f172a]">
                            {deal.value == null ? '—' : formatCurrency(deal.value)}
                        </p>
                        <p className="mt-0.5 text-[11.5px] font-normal text-[#64748b]">
                            {deal.probability}% probability · {deal.currency}
                        </p>
                    </div>

                    {(deal.lead || deal.client) && (
                        <div className="flex flex-wrap gap-2">
                            {deal.lead && (
                                <Link
                                    href={`/leads/${deal.lead.id}`}
                                    className="ent-button-secondary inline-flex min-w-0 max-w-full items-center gap-2"
                                >
                                    <User size={13} className="shrink-0" aria-hidden="true" />
                                    <span className="truncate">Lead: {deal.lead.name}</span>
                                </Link>
                            )}
                            {deal.client && (
                                <Link
                                    href={`/clients/${deal.client.id}`}
                                    className="ent-button-secondary inline-flex min-w-0 max-w-full items-center gap-2"
                                >
                                    <Building2 size={13} className="shrink-0" aria-hidden="true" />
                                    <span className="truncate">Client: {deal.client.name}</span>
                                </Link>
                            )}
                        </div>
                    )}
                </div>

                <dl className="mt-4 grid grid-cols-1 gap-4 border-t border-slate-100 pt-4 sm:grid-cols-2 xl:grid-cols-3">
                    <Field label="Currency">{deal.currency}</Field>
                    <Field label="Probability" mono>
                        {deal.probability}%
                    </Field>
                    <Field label="Expected close">
                        <span className="inline-flex items-center gap-1.5">
                            <Calendar size={11} className="text-slate-400" aria-hidden="true" />
                            {formatDateOnly(deal.expectedCloseDate)}
                        </span>
                    </Field>
                    <Field label="Source">{deal.source || '—'}</Field>
                    <Field label="Priority">
                        <PriorityBadge priority={deal.priority} />
                    </Field>
                    <Field label="Owner">{deal.owner?.name ?? 'Unassigned'}</Field>
                    <Field label="Created">{formatDateTime(deal.createdAt)}</Field>
                    <Field label="Closed">{deal.closedAt ? formatDateTime(deal.closedAt) : '—'}</Field>
                    {deal.stage === 'lost' && (
                        <div className="min-w-0">
                            <dt className="text-[11.5px] font-medium text-slate-400">
                                Lost reason
                            </dt>
                            <dd className="mt-0.5 whitespace-pre-wrap text-xs font-bold text-slate-900">
                                {deal.lostReason || '—'}
                            </dd>
                        </div>
                    )}
                    <div className="min-w-0 sm:col-span-2 xl:col-span-3">
                        <dt className="text-[11.5px] font-medium text-slate-400">
                            Tags
                        </dt>
                        <dd className="mt-1 flex flex-wrap gap-1.5">
                            {deal.tags.length === 0 ? (
                                <span className="text-xs font-bold text-slate-900">—</span>
                            ) : (
                                deal.tags.map((tag) => (
                                    <span
                                        key={tag}
                                        className="ent-badge ent-badge-neutral max-w-full truncate"
                                        title={tag}
                                    >
                                        {tag}
                                    </span>
                                ))
                            )}
                        </dd>
                    </div>
                </dl>

                {deal.description && (
                    <div className="mt-4 border-t border-slate-100 pt-4">
                        <p className="text-[11.5px] font-medium text-slate-400">
                            Description
                        </p>
                        <p className="mt-1 whitespace-pre-wrap break-words text-xs font-medium text-slate-600">
                            {deal.description}
                        </p>
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <section className="space-y-4 lg:col-span-2" aria-label="Activities">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <h2 className="text-[12.5px] font-semibold text-slate-900">
                            Activities
                        </h2>
                        {canCreateActivity && (
                            <Button
                                size="sm"
                                variant="secondary"
                                icon={Plus}
                                onClick={openCreateActivity}
                            >
                                Add activity
                            </Button>
                        )}
                    </div>

                    {activities.length === 0 ? (
                        <EmptyState
                            icon={ActivityIcon}
                            title="No activities yet"
                            description="Log calls, emails, meetings and notes against this deal."
                            action={
                                canCreateActivity ? (
                                    <Button size="sm" onClick={openCreateActivity}>
                                        Add activity
                                    </Button>
                                ) : undefined
                            }
                        />
                    ) : (
                        <div className="ent-card overflow-hidden">
                            <ol className="divide-y divide-slate-100">
                                {activities.map((activity) => {
                                    const meta = activityMeta(activity.type);
                                    const Icon = meta.icon;
                                    const system = !isUserActivity(activity.type);
                                    const completed = activity.status === 'completed';
                                    return (
                                        <li key={activity.id} className="flex gap-3 px-5 py-3">
                                            <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-slate-100 text-slate-500">
                                                <Icon size={13} aria-hidden="true" />
                                            </span>
                                            <div className="min-w-0 flex-1">
                                                <div className="flex flex-wrap items-start justify-between gap-2">
                                                    <div className="min-w-0">
                                                        <p
                                                            className="truncate text-xs font-bold text-slate-900"
                                                            title={activity.title}
                                                        >
                                                            {activity.title}
                                                        </p>
                                                        <p className="text-[9px] font-medium text-slate-400">
                                                            {meta.label} · {formatDateTime(activity.createdAt)}
                                                        </p>
                                                    </div>
                                                    {!system && (
                                                        <span
                                                            className={
                                                                completed
                                                                    ? 'ent-badge ent-badge-success'
                                                                    : 'ent-badge ent-badge-warning'
                                                            }
                                                        >
                                                            {completed ? 'Completed' : 'Pending'}
                                                        </span>
                                                    )}
                                                </div>

                                                {activity.description && (
                                                    <p className="mt-1 whitespace-pre-wrap break-words text-[11px] font-medium text-slate-600">
                                                        {activity.description}
                                                    </p>
                                                )}
                                                {activity.outcome && (
                                                    <p className="mt-1 break-words text-[11px] font-medium text-slate-600">
                                                        <span className="font-bold text-slate-500">Outcome:</span>{' '}
                                                        {activity.outcome}
                                                    </p>
                                                )}

                                                <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] font-medium text-slate-400">
                                                    {activity.scheduledAt && (
                                                        <span className="inline-flex items-center gap-1">
                                                            <Clock size={10} aria-hidden="true" />
                                                            Scheduled {formatDateTime(activity.scheduledAt)}
                                                        </span>
                                                    )}
                                                    {activity.dueDate && (
                                                        <span className="inline-flex items-center gap-1">
                                                            <Calendar size={10} aria-hidden="true" />
                                                            Due {formatDate(activity.dueDate)}
                                                        </span>
                                                    )}
                                                    {activity.completedAt && (
                                                        <span className="inline-flex items-center gap-1">
                                                            <CheckCircle2 size={10} aria-hidden="true" />
                                                            Completed {formatDateTime(activity.completedAt)}
                                                        </span>
                                                    )}
                                                </div>

                                                {!system && (canUpdateActivity || canDeleteActivity) && (
                                                    <div className="mt-2.5 flex flex-wrap items-center gap-2">
                                                        {canUpdateActivity && !completed && (
                                                            <button
                                                                type="button"
                                                                onClick={() => void handleComplete(activity)}
                                                                disabled={completingId === activity.id}
                                                                className="inline-flex items-center rounded-lg bg-[#e6f7ee] px-3 py-1 text-[11.5px] font-medium text-[#15803d] transition-colors hover:bg-[#d1f2e0] disabled:opacity-50 whitespace-nowrap"
                                                            >
                                                                <CheckCircle2
                                                                    size={11}
                                                                    className="mr-1"
                                                                    aria-hidden="true"
                                                                />
                                                                {completingId === activity.id
                                                                    ? 'Completing…'
                                                                    : 'Complete'}
                                                            </button>
                                                        )}
                                                        {canUpdateActivity && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openEditActivity(activity)}
                                                                className="inline-flex items-center rounded-lg bg-white/85 border border-slate-900/[0.08] px-3 py-1 text-[11.5px] font-medium text-[#475569] transition-colors hover:bg-white hover:text-[#0f172a] whitespace-nowrap"
                                                            >
                                                                Edit
                                                            </button>
                                                        )}
                                                        {canDeleteActivity && (
                                                            <button
                                                                type="button"
                                                                onClick={() =>
                                                                    void handleDeleteActivity(activity)
                                                                }
                                                                className="inline-flex items-center rounded-lg bg-[#fdecec] px-3 py-1 text-[11.5px] font-medium text-[#be123c] transition-colors hover:bg-[#fbdada] whitespace-nowrap"
                                                            >
                                                                Delete
                                                            </button>
                                                        )}
                                                    </div>
                                                )}
                                            </div>
                                        </li>
                                    );
                                })}
                            </ol>
                        </div>
                    )}
                </section>

                <aside className="space-y-4" aria-label="Linked documents">
                    <div className="ent-card overflow-hidden">
                        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
                            <FileText size={14} className="text-slate-400" aria-hidden="true" />
                            <h2 className="text-[12.5px] font-semibold text-slate-900">
                                Linked quotations
                            </h2>
                        </div>
                        {deal.quotations.length === 0 ? (
                            <p className="px-5 py-6 text-center text-[10px] font-medium text-slate-400">
                                No linked quotations
                            </p>
                        ) : (
                            <>
                                <div className="ent-table-container hidden md:block">
                                    <table className="ent-table">
                                        <caption className="sr-only">Linked quotations</caption>
                                        <thead>
                                            <tr>
                                                <th scope="col">Number</th>
                                                <th scope="col">Title</th>
                                                <th scope="col">Status</th>
                                                <th scope="col" className="text-right">
                                                    Total
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {deal.quotations.map((quotation) => (
                                                <tr key={quotation.id}>
                                                    <td className="font-bold">
                                                        <Link
                                                            href={`/quotations/${quotation.id}`}
                                                            className="text-primary-600 hover:text-primary-700"
                                                        >
                                                            {quotation.quotationNumber}
                                                        </Link>
                                                    </td>
                                                    <td
                                                        className="max-w-[160px] truncate font-medium text-slate-600"
                                                        title={quotation.title}
                                                    >
                                                        {quotation.title}
                                                    </td>
                                                    <td>
                                                        <DocumentStatusBadge status={quotation.status} />
                                                    </td>
                                                    <td className="text-right font-mono font-bold tabular-nums text-slate-900">
                                                        {formatMoney(quotation.total, quotation.currency)}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <MobileCardList label="Linked quotations">
                                    {deal.quotations.map((quotation) => (
                                        <MobileCard key={quotation.id}>
                                            <MobileCardHeader
                                                primary={
                                                    <Link
                                                        href={`/quotations/${quotation.id}`}
                                                        className="text-primary-600 hover:text-primary-700"
                                                    >
                                                        {quotation.quotationNumber}
                                                    </Link>
                                                }
                                                secondary={quotation.title}
                                                right={
                                                    <span className="font-mono text-[12px] font-semibold tabular-nums text-[#0f172a]">
                                                        {formatMoney(quotation.total, quotation.currency)}
                                                    </span>
                                                }
                                            />
                                            <MobileCardFields>
                                                <MobileCardField
                                                    label="Status"
                                                    value={
                                                        <DocumentStatusBadge status={quotation.status} />
                                                    }
                                                />
                                            </MobileCardFields>
                                        </MobileCard>
                                    ))}
                                </MobileCardList>
                            </>
                        )}
                    </div>

                    <div className="ent-card overflow-hidden">
                        <div className="flex items-center gap-2 border-b border-slate-100 px-5 py-3">
                            <Receipt size={14} className="text-slate-400" aria-hidden="true" />
                            <h2 className="text-[12.5px] font-semibold text-slate-900">
                                Linked invoices
                            </h2>
                        </div>
                        {deal.invoices.length === 0 ? (
                            <p className="px-5 py-6 text-center text-[10px] font-medium text-slate-400">
                                No linked invoices
                            </p>
                        ) : (
                            <>
                                <div className="ent-table-container hidden md:block">
                                    <table className="ent-table">
                                        <caption className="sr-only">Linked invoices</caption>
                                        <thead>
                                            <tr>
                                                <th scope="col">Number</th>
                                                <th scope="col">Status</th>
                                                <th scope="col" className="text-right">
                                                    Total
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {deal.invoices.map((invoice) => (
                                                <tr key={invoice.id}>
                                                    <td className="font-bold">
                                                        <Link
                                                            href={`/invoices/${invoice.id}`}
                                                            className="text-primary-600 hover:text-primary-700"
                                                        >
                                                            {invoice.invoiceNumber}
                                                        </Link>
                                                    </td>
                                                    <td>
                                                        <DocumentStatusBadge status={invoice.status} />
                                                    </td>
                                                    <td className="text-right font-mono font-bold tabular-nums text-slate-900">
                                                        {formatMoney(invoice.total, invoice.currency)}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                                <MobileCardList label="Linked invoices">
                                    {deal.invoices.map((invoice) => (
                                        <MobileCard key={invoice.id}>
                                            <MobileCardHeader
                                                primary={
                                                    <Link
                                                        href={`/invoices/${invoice.id}`}
                                                        className="text-primary-600 hover:text-primary-700"
                                                    >
                                                        {invoice.invoiceNumber}
                                                    </Link>
                                                }
                                                right={
                                                    <span className="font-mono text-[12px] font-semibold tabular-nums text-[#0f172a]">
                                                        {formatMoney(invoice.total, invoice.currency)}
                                                    </span>
                                                }
                                            />
                                            <MobileCardFields>
                                                <MobileCardField
                                                    label="Status"
                                                    value={<DocumentStatusBadge status={invoice.status} />}
                                                />
                                            </MobileCardFields>
                                        </MobileCard>
                                    ))}
                                </MobileCardList>
                            </>
                        )}
                    </div>
                </aside>
            </div>

            <DealFormDialog
                isOpen={editOpen}
                onClose={() => setEditOpen(false)}
                deal={deal}
                onSubmit={handleDealSubmit}
            />

            <DealLostReasonDialog
                isOpen={lostOpen}
                onClose={() => setLostOpen(false)}
                dealName={deal.name}
                onConfirm={handleLostConfirm}
            />

            <ActivityFormDialog
                isOpen={activityDialogOpen}
                dealId={deal.id}
                activity={editingActivity}
                onClose={() => {
                    setActivityDialogOpen(false);
                    setEditingActivity(null);
                }}
                onSaved={async () => {
                    setActivityDialogOpen(false);
                    setEditingActivity(null);
                    await load(true);
                }}
            />
        </div>
    );
}
