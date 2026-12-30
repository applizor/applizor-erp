'use client';

import { useCallback, useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import Link from 'next/link';
import { Clock, LifeBuoy, MessageSquare, Plus } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { ExportButton } from '@/components/import-export/ExportButton';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Textarea } from '@/components/ui/Textarea';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';
import {
    CompanyUserOption,
    helpdeskApi,
    TicketListParams,
    TicketListResponse,
    TicketPriority,
    TicketSummary,
} from '@/lib/api/helpdesk';
import {
    DEFAULT_HELPDESK_FILTERS,
    HelpdeskFilterBar,
    HelpdeskFilters,
} from '@/components/helpdesk/HelpdeskFilterBar';
import { SlaBadge, resolveSlaState } from '@/components/helpdesk/SlaBadge';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

const EMPTY_TICKET = {
    subject: '',
    category: 'IT',
    priority: 'medium' as TicketPriority,
    description: '',
};

// ---------------------------------------------------------------------------
// Badges: token background + dot + text label (never color-only).
// ---------------------------------------------------------------------------

type Tone = 'sky' | 'amber' | 'emerald' | 'slate' | 'rose' | 'violet';

const TONE_STYLES: Record<Tone, string> = {
    sky: 'border-sky-200 bg-sky-50 text-sky-700',
    amber: 'border-amber-200 bg-amber-50 text-amber-700',
    emerald: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    slate: 'border-slate-200 bg-slate-100 text-slate-600',
    rose: 'border-rose-200 bg-rose-50 text-rose-700',
    violet: 'border-violet-200 bg-violet-50 text-violet-700',
};

function Badge({ tone, children }: { tone: Tone; children: ReactNode }) {
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-[11.5px] font-medium ${TONE_STYLES[tone]}`}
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

function StatusBadge({ status }: { status?: string }) {
    if (!status) return <span className="text-slate-400">—</span>;
    return <Badge tone={STATUS_TONES[status] ?? 'slate'}>{STATUS_LABELS[status] ?? status}</Badge>;
}

function PriorityBadge({ priority }: { priority?: string }) {
    if (!priority) return <span className="text-slate-400">—</span>;
    return <Badge tone={PRIORITY_TONES[priority] ?? 'slate'}>{priority}</Badge>;
}

/** SLA cell: shared badge (§9.1), em dash placeholder when there is no SLA clock. */
function SlaCell({ ticket }: { ticket: TicketSummary }) {
    const state = resolveSlaState(ticket);
    if (state === 'none') return <span className="text-slate-400">—</span>;
    return <SlaBadge state={state} />;
}

function SourceBadge({ source }: { source?: string }) {
    if (source === 'portal') return <Badge tone="violet">Portal</Badge>;
    return (
        <span className="text-[10px] font-medium text-slate-500">
            Staff
        </span>
    );
}

// ---------------------------------------------------------------------------
// Formatting helpers
// ---------------------------------------------------------------------------

const fullName = (person: { firstName?: string; lastName?: string } | null): string =>
    person ? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() : '';

const creatorLabel = (ticket: TicketSummary): string =>
    ticket.creator
        ? fullName(ticket.creator)
        : ticket.client?.name ?? ticket.clientMember?.name ?? '—';

/** Contract field first; B3 rows still expose Prisma `_count` (see lib/api/helpdesk). */
const messageCount = (ticket: TicketSummary): number =>
    ticket.messageCount ?? ticket._count?.messages ?? 0;

const shortId = (id: string): string => id.slice(0, 8).toUpperCase();

/** List/export params; search only reaches the API at 0 or >= 2 characters (§9.1). */
const buildParams = (filters: HelpdeskFilters): TicketListParams => {
    const q = filters.q.trim();
    return {
        status: (filters.status || undefined) as TicketListParams['status'],
        priority: (filters.priority || undefined) as TicketListParams['priority'],
        assignedToId: filters.assignedToId || undefined,
        q: q.length >= 2 ? q : undefined,
        slaState: filters.breached ? 'breached' : undefined,
    };
};

function TicketsTableHead() {
    return (
        <thead>
            <tr>
                <th scope="col" className="text-left">Subject</th>
                <th scope="col" className="text-left">Priority</th>
                <th scope="col" className="text-left">Status</th>
                <th scope="col" className="text-left">SLA</th>
                <th scope="col" className="text-left">Source</th>
                <th scope="col" className="text-left">Assignee</th>
                <th scope="col" className="text-left">Creator</th>
                <th scope="col" className="text-left">Created</th>
                <th scope="col" className="text-right">Messages</th>
            </tr>
        </thead>
    );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function HelpdeskPage() {
    const { can } = usePermission();
    const canRead = can('Ticket', 'read');
    const canCreate = can('Ticket', 'create');
    const canUpdate = can('Ticket', 'update');
    const toast = useToast();

    const [filters, setFilters] = useState<HelpdeskFilters>(DEFAULT_HELPDESK_FILTERS);
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [result, setResult] = useState<TicketListResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    const [assignees, setAssignees] = useState<CompanyUserOption[]>([]);
    const [assigneesError, setAssigneesError] = useState('');

    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [creating, setCreating] = useState(false);
    const [formError, setFormError] = useState('');
    const [newTicket, setNewTicket] = useState(EMPTY_TICKET);

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    const handleFilterChange = useCallback((patch: Partial<HelpdeskFilters>) => {
        setFilters((prev) => ({ ...prev, ...patch }));
        setPage(1);
    }, []);

    const handleClearFilters = useCallback(() => {
        setFilters({ ...DEFAULT_HELPDESK_FILTERS });
        setPage(1);
    }, []);

    const openCreate = () => {
        setFormError('');
        setIsCreateOpen(true);
    };

    // Ticket list: envelope `{ data, total, page, pageSize }` (§5.0).
    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError('');
            try {
                const response = await helpdeskApi.listTickets({
                    ...buildParams(filters),
                    page,
                    pageSize,
                });
                if (!cancelled) {
                    setResult(response);
                    // Filters/pagination can leave the page past the last result page.
                    if (response.data.length === 0 && response.page > 1) setPage(1);
                }
            } catch (err: any) {
                if (!cancelled) {
                    setError(err?.response?.data?.error || 'Failed to load tickets');
                    setResult(null);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [filters, page, pageSize, reloadKey, canRead]);

    // Assignee options for the filter (existing company-user list endpoint).
    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;
        helpdeskApi
            .listAssignees()
            .then((users) => {
                if (!cancelled) setAssignees(users);
            })
            .catch(() => {
                if (!cancelled) setAssigneesError('Assignee list unavailable');
            });
        return () => {
            cancelled = true;
        };
    }, [canRead]);

    const handleCreate = async (event: FormEvent) => {
        event.preventDefault();
        const subject = newTicket.subject.trim();
        const description = newTicket.description.trim();
        if (subject.length < 3) {
            setFormError('Subject must be 3-200 characters');
            return;
        }
        if (!description) {
            setFormError('Description is required');
            return;
        }

        setCreating(true);
        setFormError('');
        try {
            await helpdeskApi.createTicket({
                subject,
                description,
                category: newTicket.category,
                priority: newTicket.priority,
            });
            toast.success('Ticket created');
            setIsCreateOpen(false);
            setNewTicket(EMPTY_TICKET);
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

    if (!canRead) return <AccessDenied />;

    const tickets = result?.data ?? [];

    return (
        <div className="space-y-4">
            <PageHeader
                title="Helpdesk"
                subtitle="Support tickets · track, assign and resolve"
                icon={LifeBuoy}
                actions={
                    <>
                        {canUpdate && (
                            <Link
                                href="/helpdesk/sla-policies"
                                className="ent-button-secondary inline-flex items-center gap-1.5"
                            >
                                <Clock size={14} aria-hidden="true" />
                                SLA Policies
                            </Link>
                        )}
                        {canRead && (
                            <ExportButton
                                label="Export CSV"
                                filename="tickets.csv"
                                title="Download the filtered tickets as CSV"
                                request={() => helpdeskApi.exportTickets(buildParams(filters))}
                            />
                        )}
                        {canCreate && (
                            <button
                                type="button"
                                onClick={openCreate}
                                className="ent-button-primary inline-flex items-center gap-1.5"
                            >
                                <Plus size={14} aria-hidden="true" />
                                New Ticket
                            </button>
                        )}
                    </>
                }
            />

            <HelpdeskFilterBar
                filters={filters}
                assignees={assignees}
                assigneesError={assigneesError}
                onChange={handleFilterChange}
                onClear={handleClearFilters}
            />

            {error ? (
                <ErrorState title="Couldn't load tickets" message={error} onRetry={reload} />
            ) : !loading && tickets.length === 0 ? (
                <EmptyState
                    icon={LifeBuoy}
                    title="No tickets found"
                    description="No tickets match these filters. Adjust the filters or create a new ticket."
                    action={
                        canCreate ? (
                            <button
                                type="button"
                                onClick={openCreate}
                                className="ent-button-primary inline-flex items-center gap-1.5"
                            >
                                <Plus size={14} aria-hidden="true" />
                                New Ticket
                            </button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <caption className="sr-only">Support tickets</caption>
                            <TicketsTableHead />
                            <tbody>
                                {loading ? (
                                    <TableRowSkeleton columns={9} rows={8} />
                                ) : (
                                    tickets.map((ticket) => (
                                        <tr key={ticket.id}>
                                            <td>
                                                <Link
                                                    href={`/helpdesk/${ticket.id}`}
                                                    className="block max-w-[280px] truncate text-[11px] font-bold text-slate-900 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 rounded"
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
                                                <SlaCell ticket={ticket} />
                                            </td>
                                            <td>
                                                <SourceBadge source={ticket.source} />
                                            </td>
                                            <td className="whitespace-nowrap">
                                                {ticket.assignee ? (
                                                    fullName(ticket.assignee)
                                                ) : (
                                                    <span className="text-slate-500">Unassigned</span>
                                                )}
                                            </td>
                                            <td className="max-w-[160px] truncate" title={creatorLabel(ticket)}>
                                                {creatorLabel(ticket)}
                                            </td>
                                            <td className="whitespace-nowrap font-mono text-[10px] tabular-nums text-slate-500">
                                                {formatDate(ticket.createdAt)}
                                            </td>
                                            <td className="text-right font-mono tabular-nums text-slate-500">
                                                <span className="inline-flex items-center gap-1">
                                                    <MessageSquare size={11} aria-hidden="true" />
                                                    {messageCount(ticket)}
                                                </span>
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
                                                href={`/helpdesk/${ticket.id}`}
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
                                        <MobileCardField label="SLA" value={<SlaCell ticket={ticket} />} />
                                        <MobileCardField
                                            label="Assignee"
                                            value={ticket.assignee ? fullName(ticket.assignee) : 'Unassigned'}
                                        />
                                        <MobileCardField label="Source" value={<SourceBadge source={ticket.source} />} />
                                        <MobileCardField label="Creator" value={creatorLabel(ticket)} />
                                        <MobileCardField
                                            label="Messages"
                                            value={messageCount(ticket)}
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

            <Dialog isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="New Support Ticket" maxWidth="lg">
                <form onSubmit={handleCreate} className="space-y-4" noValidate>
                    <div className="space-y-1.5">
                        <Label htmlFor="ticket-subject">
                            Subject <span className="text-rose-500" aria-hidden="true">*</span>
                        </Label>
                        <Input
                            id="ticket-subject"
                            required
                            minLength={3}
                            maxLength={200}
                            value={newTicket.subject}
                            onChange={(e) => setNewTicket({ ...newTicket, subject: e.target.value })}
                            placeholder="Brief summary of the issue"
                            aria-invalid={subjectInvalid || undefined}
                            aria-describedby={subjectInvalid ? 'ticket-form-error' : undefined}
                        />
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="space-y-1.5">
                            <Label>Category</Label>
                            <CustomSelect
                                searchable={false}
                                ariaLabel="Ticket category"
                                value={newTicket.category}
                                onChange={(val) => setNewTicket({ ...newTicket, category: val })}
                                options={[
                                    { label: 'IT Hardware/Software', value: 'IT' },
                                    { label: 'HR / Payroll', value: 'HR' },
                                    { label: 'Finance / Expense', value: 'Finance' },
                                    { label: 'Office Admin', value: 'Admin' },
                                    { label: 'Other', value: 'Other' },
                                ]}
                            />
                        </div>
                        <div className="space-y-1.5">
                            <Label>Priority</Label>
                            <CustomSelect
                                searchable={false}
                                ariaLabel="Ticket priority"
                                value={newTicket.priority}
                                onChange={(val) =>
                                    setNewTicket({ ...newTicket, priority: val as TicketPriority })
                                }
                                options={[
                                    { label: 'Low', value: 'low' },
                                    { label: 'Medium', value: 'medium' },
                                    { label: 'High', value: 'high' },
                                    { label: 'Urgent', value: 'urgent' },
                                ]}
                            />
                        </div>
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="ticket-description">
                            Description <span className="text-rose-500" aria-hidden="true">*</span>
                        </Label>
                        <Textarea
                            id="ticket-description"
                            required
                            maxLength={20000}
                            value={newTicket.description}
                            onChange={(e) => setNewTicket({ ...newTicket, description: e.target.value })}
                            placeholder="Detailed explanation..."
                            rows={4}
                            aria-invalid={descriptionInvalid || undefined}
                            aria-describedby={descriptionInvalid ? 'ticket-form-error' : undefined}
                        />
                    </div>

                    {formError && (
                        <p id="ticket-form-error" role="alert" className="text-[11px] font-bold text-rose-600">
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
