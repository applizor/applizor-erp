'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import Link from 'next/link';
import { LifeBuoy, MessageSquare, Plus } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Textarea } from '@/components/ui/Textarea';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';
import api from '@/lib/api';

/**
 * D6-U5: portal support tickets list (spec §5.3 / §9.5).
 *
 * Data comes from `GET /api/portal/tickets` (envelope `{ data, total, page,
 * pageSize }`, item shape frozen in §5.3). Internal notes are never sent to
 * the portal by the API, so there is no internal UI to hide here. The portal
 * layout already gates auth (`portalType=client`), so this page has no RBAC
 * denied state: the C5 states that apply are loading, empty and error.
 */

interface PortalTicketSummary {
    id: string;
    subject: string;
    priority: string;
    status: string;
    source?: string;
    createdAt: string;
    updatedAt?: string;
    /** Public messages only (the portal API never counts internal notes). */
    messageCount?: number;
    lastMessageAt?: string | null;
    resolutionDueAt?: string | null;
    slaState?: string | null;
}

interface PortalTicketListResponse {
    data: PortalTicketSummary[];
    total: number;
    page: number;
    pageSize: number;
}

interface CreateTicketForm {
    subject: string;
    description: string;
    priority: string;
    category: string;
}

const EMPTY_FORM: CreateTicketForm = {
    subject: '',
    description: '',
    priority: 'medium',
    category: 'General',
};

const STATUS_OPTIONS = [
    { value: 'all', label: 'All statuses' },
    { value: 'open', label: 'Open' },
    { value: 'in-progress', label: 'In progress' },
    { value: 'resolved', label: 'Resolved' },
    { value: 'closed', label: 'Closed' },
];

const PRIORITY_OPTIONS = [
    { value: 'low', label: 'Low' },
    { value: 'medium', label: 'Medium' },
    { value: 'high', label: 'High' },
    { value: 'urgent', label: 'Urgent' },
];

/** Client-facing categories; the API accepts any string up to 50 chars. */
const CATEGORY_OPTIONS = ['General', 'Billing', 'Project', 'Account', 'Technical', 'Other'];

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

// ---------------------------------------------------------------------------
// Badges: token background + dot + text label (never color-only).
// ---------------------------------------------------------------------------

type Tone = 'sky' | 'amber' | 'emerald' | 'slate' | 'rose';

const TONE_STYLES: Record<Tone, string> = {
    sky: 'border-sky-200 bg-sky-50 text-sky-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-700',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    slate: 'border-slate-200 bg-slate-100 text-slate-600',
    rose: 'border-rose-200 bg-rose-50 text-rose-700',
};

function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${TONE_STYLES[tone]}`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {children}
        </span>
    );
}

const STATUS_TONES: Record<string, Tone> = {
    open: 'sky',
    'in-progress': 'amber',
    resolved: 'emerald',
    closed: 'slate',
};

const STATUS_LABELS: Record<string, string> = {
    open: 'Open',
    'in-progress': 'In progress',
    resolved: 'Resolved',
    closed: 'Closed',
};

const PRIORITY_TONES: Record<string, Tone> = {
    low: 'slate',
    medium: 'sky',
    high: 'amber',
    urgent: 'rose',
};

/** Client-facing SLA wording: "Breached" se zyada soft "Overdue". */
const SLA_TONES: Record<string, Tone> = {
    breached: 'rose',
    on_track: 'slate',
    met: 'emerald',
};

const SLA_LABELS: Record<string, string> = {
    breached: 'Overdue',
    on_track: 'On track',
    met: 'Met',
};

function StatusBadge({ status }: { status?: string }) {
    if (!status) return <span className="text-slate-400">—</span>;
    return <Badge tone={STATUS_TONES[status] ?? 'slate'}>{STATUS_LABELS[status] ?? status}</Badge>;
}

function PriorityBadge({ priority }: { priority?: string }) {
    if (!priority) return <span className="text-slate-400">—</span>;
    return <Badge tone={PRIORITY_TONES[priority] ?? 'slate'}>{priority}</Badge>;
}

function SlaCell({ state }: { state?: string | null }) {
    if (!state || state === 'none' || !SLA_LABELS[state]) {
        return <span className="text-slate-400">—</span>;
    }
    return <Badge tone={SLA_TONES[state] ?? 'slate'}>{SLA_LABELS[state]}</Badge>;
}

const shortId = (id: string): string => id.slice(0, 8).toUpperCase();

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function PortalTicketsPage() {
    const toast = useToast();

    const [status, setStatus] = useState('all');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [result, setResult] = useState<PortalTicketListResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [creating, setCreating] = useState(false);
    const [formError, setFormError] = useState('');
    const [form, setForm] = useState<CreateTicketForm>(EMPTY_FORM);

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError('');
            try {
                const response = await api.get<PortalTicketListResponse>('/portal/tickets', {
                    params: {
                        status: status === 'all' ? undefined : status,
                        page,
                        pageSize,
                    },
                });
                if (cancelled) return;
                setResult(response.data);
                // Filter/pagination change can leave the page past the last result page.
                if (response.data.data.length === 0 && response.data.page > 1) setPage(1);
            } catch (err: any) {
                if (cancelled) return;
                setError(err?.response?.data?.error || 'Failed to load tickets');
                setResult(null);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [status, page, pageSize, reloadKey]);

    const openCreate = () => {
        setFormError('');
        setIsCreateOpen(true);
    };

    const handleCreate = async (event: FormEvent) => {
        event.preventDefault();
        const subject = form.subject.trim();
        const description = form.description.trim();

        if (subject.length < 3 || subject.length > 200) {
            setFormError('Subject must be 3-200 characters');
            return;
        }
        if (!description) {
            setFormError('Description is required');
            return;
        }
        if (description.length > 20000) {
            setFormError('Description must be at most 20000 characters');
            return;
        }

        setCreating(true);
        setFormError('');
        try {
            await api.post('/portal/tickets', {
                subject,
                description,
                priority: form.priority,
                category: form.category,
            });
            toast.success('Ticket submitted');
            setIsCreateOpen(false);
            setForm(EMPTY_FORM);
            setPage(1);
            reload();
        } catch (err: any) {
            const message = err?.response?.data?.error || 'Failed to create ticket';
            setFormError(message);
            toast.error(message);
        } finally {
            setCreating(false);
        }
    };

    const subjectInvalid = formError.startsWith('Subject');
    const descriptionInvalid = formError.startsWith('Description');

    const tickets = result?.data ?? [];
    const hasFilter = status !== 'all';

    return (
        <div className="animate-fade-in space-y-6">
            <PageHeader
                title="Support Tickets"
                subtitle="Raise and track support requests for your organization."
                icon={LifeBuoy}
                actions={
                    <button
                        type="button"
                        onClick={openCreate}
                        className="ent-button-primary inline-flex items-center gap-1.5"
                    >
                        <Plus size={14} aria-hidden="true" />
                        New Ticket
                    </button>
                }
            />

            {/* Status filter (the portal list API supports status + pagination only). */}
            <div className="flex flex-wrap items-end gap-3 rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
                <div className="w-full space-y-1.5 sm:w-56">
                    <label
                        htmlFor="portal-ticket-status"
                        className="block text-[10px] font-black uppercase tracking-widest text-slate-500"
                    >
                        Status
                    </label>
                    <select
                        id="portal-ticket-status"
                        className="ent-select w-full"
                        value={status}
                        onChange={(event) => {
                            setStatus(event.target.value);
                            setPage(1);
                        }}
                    >
                        {STATUS_OPTIONS.map((option) => (
                            <option key={option.value} value={option.value}>
                                {option.label}
                            </option>
                        ))}
                    </select>
                </div>
                {hasFilter && (
                    <button
                        type="button"
                        onClick={() => {
                            setStatus('all');
                            setPage(1);
                        }}
                        className="ent-button-secondary"
                    >
                        Clear
                    </button>
                )}
            </div>

            {error ? (
                <ErrorState title="Couldn't load tickets" message={error} onRetry={reload} />
            ) : !loading && tickets.length === 0 ? (
                <EmptyState
                    icon={LifeBuoy}
                    title={hasFilter ? 'No tickets found' : 'No support tickets yet'}
                    description={
                        hasFilter
                            ? 'No tickets match this status. Try another filter.'
                            : 'Tickets you raise from the portal appear here with their status and replies.'
                    }
                    action={
                        hasFilter ? (
                            <button
                                type="button"
                                onClick={() => {
                                    setStatus('all');
                                    setPage(1);
                                }}
                                className="ent-button-secondary"
                            >
                                Clear filter
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={openCreate}
                                className="ent-button-primary inline-flex items-center gap-1.5"
                            >
                                <Plus size={14} aria-hidden="true" />
                                New Ticket
                            </button>
                        )
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <caption className="sr-only">Support tickets</caption>
                            <thead>
                                <tr>
                                    <th scope="col" className="text-left">Subject</th>
                                    <th scope="col" className="text-left">Priority</th>
                                    <th scope="col" className="text-left">Status</th>
                                    <th scope="col" className="text-left">SLA</th>
                                    <th scope="col" className="text-right">Messages</th>
                                    <th scope="col" className="text-left">Created</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <TableRowSkeleton columns={6} rows={6} />
                                ) : (
                                    tickets.map((ticket) => (
                                        <tr key={ticket.id}>
                                            <td>
                                                <Link
                                                    href={`/portal/tickets/${ticket.id}`}
                                                    className="block max-w-[320px] truncate rounded text-[11px] font-bold text-slate-900 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                                >
                                                    {ticket.subject}
                                                </Link>
                                                <span className="font-mono text-[9px] font-bold text-slate-500">
                                                    #{shortId(ticket.id)}
                                                </span>
                                            </td>
                                            <td>
                                                <PriorityBadge priority={ticket.priority} />
                                            </td>
                                            <td>
                                                <StatusBadge status={ticket.status} />
                                            </td>
                                            <td>
                                                <SlaCell state={ticket.slaState} />
                                            </td>
                                            <td className="text-right font-mono tabular-nums text-slate-500">
                                                <span className="inline-flex items-center gap-1">
                                                    <MessageSquare size={11} aria-hidden="true" />
                                                    {ticket.messageCount ?? 0}
                                                </span>
                                            </td>
                                            <td className="whitespace-nowrap font-mono text-[10px] tabular-nums text-slate-500">
                                                {formatDate(ticket.createdAt)}
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    {loading ? (
                        <MobileCardSkeleton label="Loading tickets" rows={4} />
                    ) : (
                        <MobileCardList label="Support tickets">
                            {tickets.map((ticket) => (
                                <MobileCard key={ticket.id}>
                                    <MobileCardHeader
                                        primary={
                                            <Link
                                                href={`/portal/tickets/${ticket.id}`}
                                                className="rounded transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                            >
                                                {ticket.subject}
                                            </Link>
                                        }
                                        secondary={`#${shortId(ticket.id)} · ${formatDate(ticket.createdAt)}`}
                                        right={<StatusBadge status={ticket.status} />}
                                    />
                                    <MobileCardFields>
                                        <MobileCardField
                                            label="Priority"
                                            value={<PriorityBadge priority={ticket.priority} />}
                                        />
                                        <MobileCardField label="SLA" value={<SlaCell state={ticket.slaState} />} />
                                        <MobileCardField
                                            label="Messages"
                                            value={ticket.messageCount ?? 0}
                                            mono
                                            align="right"
                                        />
                                    </MobileCardFields>
                                </MobileCard>
                            ))}
                        </MobileCardList>
                    )}

                    {result && result.total > 0 && (
                        <Pagination
                            page={result.page}
                            pageSize={result.pageSize}
                            total={result.total}
                            onPageChange={setPage}
                            onPageSizeChange={(size) => {
                                setPageSize(size);
                                setPage(1);
                            }}
                            pageSizeOptions={PAGE_SIZE_OPTIONS}
                            disabled={loading}
                        />
                    )}
                </div>
            )}

            <Dialog isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="New Support Ticket">
                <form onSubmit={handleCreate} className="space-y-4" noValidate>
                    <div className="space-y-1.5">
                        <Label htmlFor="portal-ticket-subject">
                            Subject <span className="text-rose-500" aria-hidden="true">*</span>
                        </Label>
                        <Input
                            id="portal-ticket-subject"
                            required
                            minLength={3}
                            maxLength={200}
                            value={form.subject}
                            onChange={(event) => setForm({ ...form, subject: event.target.value })}
                            placeholder="Brief summary of the issue"
                            aria-invalid={subjectInvalid || undefined}
                            aria-describedby={subjectInvalid ? 'portal-ticket-form-error' : undefined}
                        />
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-1.5">
                            <Label htmlFor="portal-ticket-category">Category</Label>
                            <select
                                id="portal-ticket-category"
                                className="ent-select w-full"
                                value={form.category}
                                onChange={(event) => setForm({ ...form, category: event.target.value })}
                            >
                                {CATEGORY_OPTIONS.map((category) => (
                                    <option key={category} value={category}>
                                        {category}
                                    </option>
                                ))}
                            </select>
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="portal-ticket-priority">Priority</Label>
                            <select
                                id="portal-ticket-priority"
                                className="ent-select w-full"
                                value={form.priority}
                                onChange={(event) => setForm({ ...form, priority: event.target.value })}
                            >
                                {PRIORITY_OPTIONS.map((option) => (
                                    <option key={option.value} value={option.value}>
                                        {option.label}
                                    </option>
                                ))}
                            </select>
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="portal-ticket-description">
                            Description <span className="text-rose-500" aria-hidden="true">*</span>
                        </Label>
                        <Textarea
                            id="portal-ticket-description"
                            required
                            maxLength={20000}
                            rows={5}
                            value={form.description}
                            onChange={(event) => setForm({ ...form, description: event.target.value })}
                            placeholder="What happened, and what did you expect?"
                            aria-invalid={descriptionInvalid || undefined}
                            aria-describedby={descriptionInvalid ? 'portal-ticket-form-error' : undefined}
                        />
                        <p className="text-[10px] font-medium text-slate-400">
                            {form.description.length}/20000 characters
                        </p>
                    </div>

                    {formError && (
                        <p id="portal-ticket-form-error" role="alert" className="text-[11px] font-bold text-rose-600">
                            {formError}
                        </p>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                        <Button type="button" variant="outline" onClick={() => setIsCreateOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" isLoading={creating}>
                            Submit Ticket
                        </Button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
