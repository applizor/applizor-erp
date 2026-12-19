'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
    ArrowLeft,
    Building2,
    CheckCircle2,
    LifeBuoy,
    Lock,
    Paperclip,
    RotateCcw,
    Send,
    Timer,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Textarea';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { EmptyState } from '@/components/ui/EmptyState';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { formatDateTime } from '@/lib/format';
import api from '@/lib/api';
import {
    AttachmentList,
    apiErrorMessage,
    type TicketAttachment,
} from '@/components/helpdesk/AttachmentList';
import {
    AttachmentUploader,
    type AttachmentUploaderHandle,
} from '@/components/helpdesk/AttachmentUploader';
import { SlaBadge, resolveSlaState } from '@/components/helpdesk/SlaBadge';
import { CompanyUserOption, SlaPolicy, helpdeskApi } from '@/lib/api/helpdesk';

/**
 * D6-U2a: staff ticket detail (spec §9.2) - thread, attachments and the
 * internal-note toggle.
 *
 * Internal notes are filtered server-side (§3.2 / §6.2): this page renders
 * exactly what the API returned and only styles internal ones distinctly.
 * Attachments are private; every download goes through the authorized ticket
 * endpoint via the shared axios client.
 */

interface TicketPerson {
    id: string;
    firstName: string;
    lastName: string;
    email?: string;
}

interface TicketMessage {
    id: string;
    senderId?: string | null;
    sender?: TicketPerson | null;
    content: string;
    isInternal?: boolean;
    createdAt: string;
    /** Portal fields (§5.5) - absent until the portal-ticket migration lands. */
    senderType?: string;
    clientSender?: { id: string; name: string } | null;
    memberSender?: { id: string; name: string } | null;
    attachments?: TicketAttachment[];
}

/**
 * SLA block as frozen in §5.5 of the spec. The detail serializer may not send
 * it yet; every field is optional and the page falls back to the flat SLA
 * timestamp columns that are part of the ticket payload.
 */
interface TicketSlaBlock {
    policy?: { firstResponseMinutes: number; resolutionMinutes: number } | null;
    firstResponseDueAt?: string | null;
    resolutionDueAt?: string | null;
    firstRespondedAt?: string | null;
    firstResponseBreachedAt?: string | null;
    resolutionBreachedAt?: string | null;
    state?: string | null;
}

interface TicketDetail {
    id: string;
    subject: string;
    description: string;
    category?: string | null;
    priority?: string | null;
    status?: string | null;
    source?: string;
    createdAt: string;
    updatedAt?: string;
    resolvedAt?: string | null;
    createdById?: string | null;
    creator?: TicketPerson | null;
    // Portal tickets (D6-B7): §5.5 freezes the block to { id, name }; `email`
    // stays optional so the panel shows it the moment the serializer adds it.
    client?: { id: string; name: string; email?: string | null } | null;
    clientMember?: { id: string; name: string; email?: string | null } | null;
    assignedToId?: string | null;
    assignee?: TicketPerson | null;
    messages?: TicketMessage[];
    attachments?: TicketAttachment[];
    // SLA (§5.5 / §6.3): flat columns plus the optional server block.
    firstResponseDueAt?: string | null;
    resolutionDueAt?: string | null;
    firstRespondedAt?: string | null;
    firstResponseBreachedAt?: string | null;
    resolutionBreachedAt?: string | null;
    slaState?: string | null;
    sla?: TicketSlaBlock | null;
}

const STATUS_LABELS: Record<string, string> = {
    open: 'Open',
    'in-progress': 'In progress',
    resolved: 'Resolved',
    closed: 'Closed',
};

const STATUS_STYLES: Record<string, string> = {
    open: 'border-sky-200 bg-sky-50 text-sky-700',
    'in-progress': 'border-amber-200 bg-amber-50 text-amber-700',
    resolved: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    closed: 'border-slate-200 bg-slate-100 text-slate-600',
};

const shortId = (id: string): string => id.slice(0, 8).toUpperCase();

const personName = (person: { firstName?: string; lastName?: string } | null): string =>
    person ? `${person.firstName ?? ''} ${person.lastName ?? ''}`.trim() : '';

function StatusBadge({ status }: { status?: string | null }) {
    if (!status) return null;
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${
                STATUS_STYLES[status] ?? STATUS_STYLES.closed
            }`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {STATUS_LABELS[status] ?? status}
        </span>
    );
}

const PRIORITIES = ['low', 'medium', 'high', 'urgent'] as const;

const PRIORITY_LABELS: Record<string, string> = {
    low: 'Low',
    medium: 'Medium',
    high: 'High',
    urgent: 'Urgent',
};

const PRIORITY_STYLES: Record<string, string> = {
    low: 'border-slate-200 bg-slate-100 text-slate-600',
    medium: 'border-sky-200 bg-sky-50 text-sky-700',
    high: 'border-amber-200 bg-amber-50 text-amber-700',
    urgent: 'border-rose-200 bg-rose-50 text-rose-700',
};

function PriorityBadge({ priority }: { priority?: string | null }) {
    if (!priority) return null;
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${
                PRIORITY_STYLES[priority] ?? PRIORITY_STYLES.medium
            }`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {PRIORITY_LABELS[priority] ?? priority}
        </span>
    );
}

/**
 * Portal source badge (D6-U4): same token treatment as the list page. Staff
 * tickets have no badge (staff is the default source); only `portal` earns one.
 */
function SourceBadge({ source }: { source?: string | null }) {
    if (source !== 'portal') return null;
    return (
        <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-200 bg-violet-50 px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-violet-700">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            Portal
        </span>
    );
}

function TicketDetailSkeleton() {
    return (
        <div className="space-y-4" role="status" aria-label="Loading ticket">
            <div className="ent-card flex items-center gap-3 p-4">
                <Skeleton className="h-10 w-10 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-3 w-1/5" />
                </div>
            </div>
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
                <div className="ent-card space-y-4 p-4">
                    <Skeleton className="h-4 w-24" />
                    {[0, 1, 2].map((index) => (
                        <div key={index} className="space-y-2">
                            <Skeleton className="h-3 w-32" />
                            <Skeleton className="h-16 w-full" />
                        </div>
                    ))}
                </div>
                <div className="ent-card space-y-3 p-5">
                    <Skeleton className="h-3 w-24" />
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-8 w-full" />
                </div>
            </div>
        </div>
    );
}

interface MessageBubbleProps {
    message: TicketMessage;
    ticketId: string;
    creatorId?: string | null;
    canDelete: (attachment: TicketAttachment) => boolean;
    onAttachmentDeleted: (attachmentId: string) => void;
}

function MessageBubble({ message, ticketId, creatorId, canDelete, onAttachmentDeleted }: MessageBubbleProps) {
    const isCreator = Boolean(message.senderId) && message.senderId === creatorId;
    const sender = message.sender
        ? personName(message.sender)
        : message.clientSender?.name ?? message.memberSender?.name ?? 'System';
    const initial = sender.charAt(0).toUpperCase() || 'S';
    const attachments = message.attachments ?? [];

    // Internal note (§6.2): server ne diya tab hi render hota hai; staff-only styling.
    if (message.isInternal) {
        return (
            <article aria-label="Internal note" className="rounded-md border border-dashed border-amber-300 bg-amber-50/70 p-3">
                <div className="mb-1.5 flex flex-wrap items-baseline gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-[9px] font-black uppercase tracking-widest text-amber-800">
                        <Lock size={10} aria-hidden="true" /> Internal note
                    </span>
                    <span className="text-xs font-bold text-amber-900">{sender}</span>
                    <span className="text-[10px] text-amber-700/80">{formatDateTime(message.createdAt)}</span>
                </div>
                <p className="whitespace-pre-wrap text-sm text-amber-950">{message.content}</p>
                {attachments.length > 0 && (
                    <div className="mt-2">
                        <AttachmentList
                            ticketId={ticketId}
                            attachments={attachments}
                            canDelete={canDelete}
                            onDeleted={onAttachmentDeleted}
                            compact
                            emptyLabel={null}
                            heading="Internal attachments"
                        />
                    </div>
                )}
            </article>
        );
    }

    return (
        <article className={`flex gap-3 ${isCreator ? '' : 'flex-row-reverse'}`}>
            <div
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                    isCreator ? 'bg-primary-100 text-primary-700' : 'bg-slate-800 text-white'
                }`}
                aria-hidden="true"
            >
                {initial}
            </div>
            <div className={`flex min-w-0 max-w-[85%] flex-col gap-1 ${isCreator ? 'items-start' : 'items-end'}`}>
                <div className="flex flex-wrap items-baseline gap-2">
                    <span className="text-xs font-bold text-slate-900">{sender}</span>
                    <span className="text-[10px] text-slate-400">{formatDateTime(message.createdAt)}</span>
                </div>
                <div
                    className={`w-full rounded-md border p-3 text-sm shadow-sm ${
                        isCreator
                            ? 'rounded-tl-none border-slate-200 bg-white text-slate-700'
                            : 'rounded-tr-none border-primary-100 bg-primary-50 text-slate-800'
                    }`}
                >
                    <p className="whitespace-pre-wrap break-words">{message.content}</p>
                    {attachments.length > 0 && (
                        <div className="mt-2 border-t border-slate-200/70 pt-2">
                            <AttachmentList
                                ticketId={ticketId}
                                attachments={attachments}
                                canDelete={canDelete}
                                onDeleted={onAttachmentDeleted}
                                compact
                                emptyLabel={null}
                                heading="Message attachments"
                            />
                        </div>
                    )}
                </div>
            </div>
        </article>
    );
}

export default function TicketDetailPage() {
    const params = useParams();
    const ticketId = String(params?.id ?? '');
    const { can } = usePermission();
    const canRead = can('Ticket', 'read');
    const canUpdate = can('Ticket', 'update');
    const toast = useToast();

    const [ticket, setTicket] = useState<TicketDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<{ message: string; status?: number } | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    const [reply, setReply] = useState('');
    const [isInternal, setIsInternal] = useState(false);
    const [sending, setSending] = useState(false);
    const [replyError, setReplyError] = useState('');
    const [updatingStatus, setUpdatingStatus] = useState(false);
    const [updatingPriority, setUpdatingPriority] = useState(false);
    const [updatingAssignee, setUpdatingAssignee] = useState(false);

    // Header controls (D6-U2b): same company-user list as the list filter bar.
    const [assignees, setAssignees] = useState<CompanyUserOption[]>([]);
    const [assigneesLoading, setAssigneesLoading] = useState(false);
    const [assigneesError, setAssigneesError] = useState('');
    // Policy minutes for the SLA card (§9.2); due times/state come from the ticket.
    const [slaPolicies, setSlaPolicies] = useState<SlaPolicy[]>([]);

    // Session-uploaded ids: the API does not expose uploadedById, so "uploader"
    // deletes are only known for files uploaded in this visit; Ticket.update
    // covers the rest (same rule as the server).
    const [myUploadIds, setMyUploadIds] = useState<Set<string>>(new Set());
    const replyUploaderRef = useRef<AttachmentUploaderHandle>(null);
    const threadRef = useRef<HTMLDivElement>(null);
    const previousMessageCount = useRef<number | null>(null);

    useEffect(() => {
        if (!ticketId || !canRead) return;
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError(null);
            try {
                const res = await api.get(`/tickets/${ticketId}`);
                if (!cancelled) setTicket(res.data);
            } catch (err) {
                if (!cancelled) {
                    const response = (err as { response?: { status?: number; data?: { error?: string } } })?.response;
                    setTicket(null);
                    setError({
                        message: response?.data?.error || 'Failed to load ticket',
                        status: response?.status,
                    });
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [ticketId, canRead, reloadKey]);

    // Assignee options for the header control (D6-U2b; same endpoint as the filter bar).
    useEffect(() => {
        if (!canUpdate) return;
        let cancelled = false;
        setAssigneesLoading(true);
        setAssigneesError('');
        helpdeskApi
            .listAssignees()
            .then((users) => {
                if (!cancelled) setAssignees(users);
            })
            .catch(() => {
                if (!cancelled) setAssigneesError('Assignee list unavailable');
            })
            .finally(() => {
                if (!cancelled) setAssigneesLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [canUpdate]);

    // SLA policy minutes for the card (§9.2). Failure is non-fatal: the card
    // still shows the due times and state carried by the ticket itself.
    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;
        helpdeskApi
            .listSlaPolicies()
            .then((policies) => {
                if (!cancelled) setSlaPolicies(policies);
            })
            .catch(() => {
                /* card falls back to due times only */
            });
        return () => {
            cancelled = true;
        };
    }, [canRead]);

    // New message aane par thread ko neeche le chalo (reduced-motion respect karta hai).
    const messageCount = ticket?.messages?.length ?? 0;
    useEffect(() => {
        if (!ticket) return;
        const previous = previousMessageCount.current;
        previousMessageCount.current = messageCount;
        if (previous === null || messageCount <= previous) return;
        const reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
        threadRef.current?.scrollTo({
            top: threadRef.current.scrollHeight,
            behavior: reducedMotion ? 'auto' : 'smooth',
        });
    }, [ticket, messageCount]);

    const rememberUploads = useCallback((uploaded: TicketAttachment[]) => {
        if (uploaded.length === 0) return;
        setMyUploadIds((prev) => {
            const next = new Set(prev);
            uploaded.forEach((attachment) => next.add(attachment.id));
            return next;
        });
    }, []);

    const canDeleteAttachment = useCallback(
        (attachment: TicketAttachment) => canUpdate || myUploadIds.has(attachment.id),
        [canUpdate, myUploadIds]
    );

    const handleAttachmentDeleted = useCallback((attachmentId: string) => {
        setTicket((prev) => {
            if (!prev) return prev;
            return {
                ...prev,
                attachments: (prev.attachments ?? []).filter((attachment) => attachment.id !== attachmentId),
                messages: (prev.messages ?? []).map((message) =>
                    message.attachments
                        ? { ...message, attachments: message.attachments.filter((a) => a.id !== attachmentId) }
                        : message
                ),
            };
        });
    }, []);

    const handleTicketLevelUploaded = useCallback(
        (uploaded: TicketAttachment[]) => {
            rememberUploads(uploaded);
            setTicket((prev) =>
                prev ? { ...prev, attachments: [...(prev.attachments ?? []), ...uploaded] } : prev
            );
        },
        [rememberUploads]
    );

    const handleReply = async (event: FormEvent) => {
        event.preventDefault();
        const content = reply.trim();
        if (!content || sending) return;

        setSending(true);
        setReplyError('');
        const internal = isInternal && canUpdate;
        try {
            const res = await api.post(`/tickets/${ticketId}/reply`, { content, isInternal: internal });
            const created: TicketMessage = { ...res.data, attachments: [] };

            // Picked files reply ke message par upload hoti hain (messageId, §5.2).
            if (replyUploaderRef.current?.hasFiles()) {
                const uploaded = await replyUploaderRef.current.upload(created.id);
                if (uploaded && uploaded.length > 0) {
                    created.attachments = uploaded;
                    rememberUploads(uploaded);
                }
            }

            setTicket((prev) =>
                prev ? { ...prev, messages: [...(prev.messages ?? []), created] } : prev
            );
            setReply('');
            setIsInternal(false);
            toast.success(internal ? 'Internal note added' : 'Reply sent');
            // A public reply may stamp the first response (§6.3): refresh the SLA card.
            if (!internal) void refreshTicket();
        } catch (err) {
            const message = await apiErrorMessage(err, 'Failed to send reply');
            setReplyError(message);
            toast.error(message);
        } finally {
            setSending(false);
        }
    };

    /** Background refetch: keeps the page visible, fills includes (assignee) and recomputed SLA. */
    const refreshTicket = useCallback(async () => {
        if (!ticketId || !canRead) return;
        try {
            const res = await api.get(`/tickets/${ticketId}`);
            setTicket(res.data);
        } catch {
            /* silent: the mutation already reported its own result */
        }
    }, [ticketId, canRead]);

    /** Merge the raw `PUT /tickets/:id` row into the detail state (the response has no includes). */
    const applyTicketUpdate = useCallback((updated: Partial<TicketDetail>) => {
        setTicket((prev) => {
            if (!prev) return prev;
            const next: TicketDetail = { ...prev };
            if (updated.priority !== undefined) next.priority = updated.priority;
            if (updated.status !== undefined) next.status = updated.status;
            if (updated.resolvedAt !== undefined) next.resolvedAt = updated.resolvedAt;
            if (updated.assignedToId !== undefined) next.assignedToId = updated.assignedToId;
            if (updated.updatedAt !== undefined) next.updatedAt = updated.updatedAt;
            if (updated.firstResponseDueAt !== undefined) next.firstResponseDueAt = updated.firstResponseDueAt;
            if (updated.resolutionDueAt !== undefined) next.resolutionDueAt = updated.resolutionDueAt;
            if (updated.firstRespondedAt !== undefined) next.firstRespondedAt = updated.firstRespondedAt;
            if (updated.firstResponseBreachedAt !== undefined) {
                next.firstResponseBreachedAt = updated.firstResponseBreachedAt;
            }
            if (updated.resolutionBreachedAt !== undefined) {
                next.resolutionBreachedAt = updated.resolutionBreachedAt;
            }
            return next;
        });
    }, []);

    const handleStatusChange = async (newStatus: string) => {
        if (!canUpdate) return;
        setUpdatingStatus(true);
        try {
            const res = await api.put(`/tickets/${ticketId}`, { status: newStatus });
            applyTicketUpdate(res.data);
            toast.success(`Status updated to ${STATUS_LABELS[newStatus] ?? newStatus}`);
            void refreshTicket();
        } catch (err) {
            toast.error(await apiErrorMessage(err, 'Failed to update status'));
        } finally {
            setUpdatingStatus(false);
        }
    };

    const handlePriorityChange = async (priority: string) => {
        if (!canUpdate || !ticket || priority === ticket.priority) return;
        setUpdatingPriority(true);
        try {
            // Priority change recomputes SLA deadlines server-side (§6.3).
            const res = await api.put(`/tickets/${ticketId}`, { priority });
            applyTicketUpdate(res.data);
            toast.success(`Priority set to ${PRIORITY_LABELS[priority] ?? priority}`);
            void refreshTicket();
        } catch (err) {
            toast.error(await apiErrorMessage(err, 'Failed to update priority'));
        } finally {
            setUpdatingPriority(false);
        }
    };

    const handleAssigneeChange = async (assignedToId: string) => {
        if (!canUpdate || !ticket) return;
        const nextId = assignedToId || null;
        if (nextId === ticket.assignedToId) return;
        setUpdatingAssignee(true);
        try {
            const res = await api.put(`/tickets/${ticketId}`, { assignedToId: nextId });
            applyTicketUpdate(res.data);
            toast.success(nextId ? 'Assignee updated' : 'Ticket unassigned');
            await refreshTicket();
        } catch (err) {
            toast.error(await apiErrorMessage(err, 'Failed to update assignee'));
        } finally {
            setUpdatingAssignee(false);
        }
    };

    if (!canRead) return <AccessDenied />;
    if (loading && !ticket) return <TicketDetailSkeleton />;

    if (error) {
        if (error.status === 404) {
            return (
                <EmptyState
                    icon={LifeBuoy}
                    title="Ticket not found"
                    description="This ticket does not exist or you no longer have access to it."
                    action={
                        <Link href="/helpdesk" className="ent-button-secondary">
                            Back to Helpdesk
                        </Link>
                    }
                />
            );
        }
        return (
            <ErrorState
                title="Couldn't load ticket"
                message={error.message}
                onRetry={() => setReloadKey((key) => key + 1)}
            />
        );
    }

    if (!ticket) return null;

    const messages = ticket.messages ?? [];
    const requesterName = ticket.creator
        ? personName(ticket.creator)
        : ticket.client?.name ?? ticket.clientMember?.name ?? 'Client';
    // Client card (D6-U4 / §9.2): portal tickets carry client or clientMember,
    // creator is null for them - the card must render from these blocks alone.
    const clientName = ticket.clientMember?.name ?? ticket.client?.name ?? '';
    // Member tickets show the member's email only - never the org email under a member's name.
    const clientEmail = ticket.clientMember
        ? ticket.clientMember.email ?? ''
        : ticket.client?.email ?? '';
    const hasClientBlock = Boolean(ticket.client || ticket.clientMember);
    // `assignee` relation first; after a header change the local user list bridges
    // the gap until the background refetch lands.
    const assigneeName = ticket.assignee
        ? personName(ticket.assignee)
        : assignees.find((option) => option.id === ticket.assignedToId)?.name ?? '';
    const isClosed = ticket.status === 'resolved' || ticket.status === 'closed';

    // SLA: frozen §5.5 block first, then the flat timestamp columns (§6.3).
    const slaFirstResponseDueAt = ticket.sla?.firstResponseDueAt ?? ticket.firstResponseDueAt ?? null;
    const slaResolutionDueAt = ticket.sla?.resolutionDueAt ?? ticket.resolutionDueAt ?? null;
    const slaFirstRespondedAt = ticket.sla?.firstRespondedAt ?? ticket.firstRespondedAt ?? null;
    const slaFirstResponseBreachedAt =
        ticket.sla?.firstResponseBreachedAt ?? ticket.firstResponseBreachedAt ?? null;
    const slaResolutionBreachedAt =
        ticket.sla?.resolutionBreachedAt ?? ticket.resolutionBreachedAt ?? null;
    const slaState = resolveSlaState(ticket);
    const slaPolicy =
        ticket.sla?.policy ?? slaPolicies.find((policy) => policy.priority === ticket.priority) ?? null;
    const hasSlaClock = Boolean(slaFirstResponseDueAt || slaResolutionDueAt);

    return (
        <div className="space-y-4">
            <PageHeader
                title={ticket.subject}
                subtitle={`#${shortId(ticket.id)} · ${ticket.category ?? 'General'} · Created ${formatDateTime(ticket.createdAt)}`}
                icon={LifeBuoy}
                actions={
                    <>
                        <Link href="/helpdesk" className="ent-button-secondary inline-flex items-center gap-1.5">
                            <ArrowLeft size={13} aria-hidden="true" />
                            Back
                        </Link>
                        {canUpdate && (
                            <>
                                <div className="w-28 min-w-0">
                                    <label htmlFor="ticket-priority-control" className="sr-only">
                                        Priority
                                    </label>
                                    <select
                                        id="ticket-priority-control"
                                        className="ent-select h-9 text-[11px]"
                                        value={ticket.priority ?? 'medium'}
                                        onChange={(event) => handlePriorityChange(event.target.value)}
                                        disabled={updatingPriority}
                                        title="Change priority (SLA deadlines recompute)"
                                    >
                                        {PRIORITIES.map((priority) => (
                                            <option key={priority} value={priority}>
                                                {PRIORITY_LABELS[priority]}
                                            </option>
                                        ))}
                                    </select>
                                </div>
                                <div className="w-44 min-w-0">
                                    <label htmlFor="ticket-assignee-control" className="sr-only">
                                        Assignee
                                    </label>
                                    <select
                                        id="ticket-assignee-control"
                                        className="ent-select h-9 text-[11px]"
                                        value={ticket.assignedToId ?? ''}
                                        onChange={(event) => handleAssigneeChange(event.target.value)}
                                        disabled={updatingAssignee || assigneesLoading || Boolean(assigneesError)}
                                        title={assigneesError || assigneeName || 'Assign this ticket'}
                                    >
                                        <option value="">Unassigned</option>
                                        {ticket.assignee &&
                                            !assignees.some((option) => option.id === ticket.assignee?.id) && (
                                                <option value={ticket.assignee.id}>
                                                    {personName(ticket.assignee)}
                                                </option>
                                            )}
                                        {assignees.map((option) => (
                                            <option key={option.id} value={option.id}>
                                                {option.name}
                                            </option>
                                        ))}
                                    </select>
                                    {assigneesError && (
                                        <p role="status" className="mt-1 text-[9px] font-bold text-rose-600">
                                            {assigneesError}
                                        </p>
                                    )}
                                </div>
                            </>
                        )}
                        {canUpdate &&
                            (isClosed ? (
                                <Button
                                    variant="outline"
                                    onClick={() => handleStatusChange('open')}
                                    disabled={updatingStatus}
                                    className="gap-2"
                                >
                                    <RotateCcw size={14} className="text-sky-500" aria-hidden="true" />
                                    Reopen
                                </Button>
                            ) : (
                                <Button
                                    variant="outline"
                                    onClick={() => handleStatusChange('resolved')}
                                    disabled={updatingStatus}
                                    className="gap-2"
                                >
                                    <CheckCircle2 size={14} className="text-emerald-500" aria-hidden="true" />
                                    Mark resolved
                                </Button>
                            ))}
                    </>
                }
            />

            <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_320px]">
                {/* Thread */}
                <section className="ent-card flex min-w-0 flex-col overflow-hidden" aria-label="Ticket thread">
                    <div className="flex flex-wrap items-center gap-2 border-b border-slate-100 px-4 py-3">
                        <StatusBadge status={ticket.status} />
                        <PriorityBadge priority={ticket.priority} />
                        <SlaBadge state={slaState} />
                        <SourceBadge source={ticket.source} />
                        <span className="font-mono text-[10px] font-bold text-slate-500">
                            #{shortId(ticket.id)}
                        </span>
                        <span className="ml-auto text-[10px] text-slate-400">
                            {messages.length} {messages.length === 1 ? 'reply' : 'replies'}
                        </span>
                    </div>

                    <div
                        ref={threadRef}
                        role="log"
                        aria-label="Ticket messages"
                        aria-live="polite"
                        className="max-h-[60vh] min-h-[200px] space-y-5 overflow-y-auto px-4 py-4 xl:max-h-[calc(100vh-430px)]"
                    >
                        {/* Original description */}
                        <article className="flex gap-3">
                            <div
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary-100 text-xs font-bold text-primary-700"
                                aria-hidden="true"
                            >
                                {requesterName.charAt(0).toUpperCase() || 'C'}
                            </div>
                            <div className="flex min-w-0 max-w-[85%] flex-col gap-1">
                                <div className="flex flex-wrap items-baseline gap-2">
                                    <span className="text-xs font-bold text-slate-900">{requesterName}</span>
                                    <span className="text-[10px] text-slate-400">
                                        {formatDateTime(ticket.createdAt)}
                                    </span>
                                </div>
                                <div className="rounded-md rounded-tl-none border border-slate-200 bg-white p-3 text-sm text-slate-700 shadow-sm">
                                    <p className="whitespace-pre-wrap break-words">{ticket.description}</p>
                                </div>
                            </div>
                        </article>

                        {messages.map((message) => (
                            <MessageBubble
                                key={message.id}
                                message={message}
                                ticketId={ticket.id}
                                creatorId={ticket.createdById}
                                canDelete={canDeleteAttachment}
                                onAttachmentDeleted={handleAttachmentDeleted}
                            />
                        ))}

                        {messages.length === 0 && (
                            <p className="text-center text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                No replies yet - start the conversation below.
                            </p>
                        )}
                    </div>

                    {/* Reply box */}
                    <form onSubmit={handleReply} className="space-y-2 border-t border-slate-100 bg-white p-4" noValidate>
                        <label htmlFor="ticket-reply" className="sr-only">
                            {isInternal ? 'Internal note' : 'Reply'}
                        </label>
                        <Textarea
                            id="ticket-reply"
                            value={reply}
                            onChange={(event) => setReply(event.target.value)}
                            placeholder={
                                isInternal
                                    ? 'Write an internal note (staff only)...'
                                    : 'Type your reply here...'
                            }
                            className={`min-h-[88px] ${
                                isInternal ? 'border-amber-300 bg-amber-50/40 focus:ring-amber-500' : ''
                            }`}
                            maxLength={20000}
                            disabled={sending}
                            aria-invalid={Boolean(replyError) || undefined}
                            aria-describedby={replyError ? 'ticket-reply-error' : undefined}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex min-w-0 flex-wrap items-center gap-3">
                                <AttachmentUploader
                                    ref={replyUploaderRef}
                                    ticketId={ticket.id}
                                    disabled={sending}
                                    label="Attach to reply"
                                />
                                {canUpdate && (
                                    <label
                                        htmlFor="ticket-internal"
                                        className="inline-flex min-h-[24px] cursor-pointer select-none items-center gap-1.5 text-[10px] font-black uppercase tracking-widest text-slate-600"
                                    >
                                        <input
                                            id="ticket-internal"
                                            type="checkbox"
                                            className="h-3.5 w-3.5 accent-amber-600"
                                            checked={isInternal}
                                            onChange={(event) => setIsInternal(event.target.checked)}
                                            disabled={sending}
                                        />
                                        <Lock
                                            size={11}
                                            aria-hidden="true"
                                            className={isInternal ? 'text-amber-600' : 'text-slate-400'}
                                        />
                                        Internal note
                                    </label>
                                )}
                                <span className="font-mono text-[9px] tabular-nums text-slate-400">
                                    {reply.length}/20000
                                </span>
                            </div>
                            <Button
                                type="submit"
                                isLoading={sending}
                                disabled={!reply.trim() || sending}
                                className="gap-2"
                            >
                                {!sending && <Send size={14} aria-hidden="true" />}
                                {isInternal ? 'Add note' : 'Send reply'}
                            </Button>
                        </div>

                        {isInternal && (
                            <p className="text-[10px] font-medium text-amber-700">
                                Internal notes are visible to staff only and are never sent to the client.
                            </p>
                        )}
                        {replyError && (
                            <p id="ticket-reply-error" role="alert" className="text-[11px] font-bold text-rose-600">
                                {replyError}
                            </p>
                        )}
                    </form>
                </section>

                {/* Sidebar */}
                <aside className="min-w-0 space-y-4" aria-label="Ticket metadata">
                    <div className="ent-card p-5">
                        <h3 className="mb-4 text-xs font-black uppercase tracking-wider text-slate-400">
                            Ticket Info
                        </h3>
                        <dl className="space-y-4">
                            <div>
                                <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                    Category
                                </dt>
                                <dd className="text-sm font-bold text-slate-900">{ticket.category || 'General'}</dd>
                            </div>
                            <div>
                                <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                    Priority
                                </dt>
                                <dd className="mt-1">
                                    <PriorityBadge priority={ticket.priority ?? 'medium'} />
                                </dd>
                            </div>
                            <div>
                                <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                    Requester
                                </dt>
                                <dd className="truncate text-sm font-bold text-slate-900" title={requesterName}>
                                    {requesterName}
                                </dd>
                            </div>
                            <div>
                                <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                    Assigned To
                                </dt>
                                <dd className="mt-1 flex items-center gap-2">
                                    <span
                                        className="flex h-6 w-6 items-center justify-center rounded-full bg-slate-100 text-[10px] font-bold text-slate-600"
                                        aria-hidden="true"
                                    >
                                        {assigneeName.charAt(0).toUpperCase() || '?'}
                                    </span>
                                    <span className="text-sm font-medium text-slate-700">
                                        {assigneeName || 'Unassigned'}
                                    </span>
                                </dd>
                            </div>
                        </dl>
                    </div>

                    {/* Client card (§9.2): portal tickets - creator null ho tab bhi client/member dikhta hai. */}
                    {hasClientBlock && (
                        <div className="ent-card p-5">
                            <h3 className="mb-3 flex flex-wrap items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-400">
                                <Building2 size={12} aria-hidden="true" /> Client
                            </h3>
                            <dl className="space-y-4">
                                <div>
                                    <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                        Contact
                                    </dt>
                                    <dd className="truncate text-sm font-bold text-slate-900" title={clientName}>
                                        {clientName}
                                    </dd>
                                </div>
                                {clientEmail && (
                                    <div>
                                        <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                            Email
                                        </dt>
                                        <dd className="truncate text-sm font-medium text-slate-700" title={clientEmail}>
                                            {clientEmail}
                                        </dd>
                                    </div>
                                )}
                            </dl>
                        </div>
                    )}

                    {/* SLA card (§9.2): policy, due times, state, breach times */}
                    <div className="ent-card p-5">
                        <h3 className="mb-3 flex flex-wrap items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-400">
                            <Timer size={12} aria-hidden="true" /> SLA
                            <span className="ml-auto">
                                <SlaBadge state={slaState} />
                            </span>
                        </h3>
                        <dl className="space-y-4">
                            {slaFirstResponseDueAt && (
                                <div>
                                    <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                        First response
                                    </dt>
                                    <dd className="font-mono text-xs font-bold tabular-nums text-slate-800">
                                        {formatDateTime(slaFirstResponseDueAt)}
                                    </dd>
                                    <dd className="mt-0.5 text-[10px] text-slate-400">
                                        {slaPolicy
                                            ? `${slaPolicy.firstResponseMinutes} min target`
                                            : 'Target minutes unavailable'}
                                        {' · '}
                                        {slaFirstRespondedAt
                                            ? `responded ${formatDateTime(slaFirstRespondedAt)}`
                                            : 'not responded yet'}
                                    </dd>
                                </div>
                            )}
                            {slaResolutionDueAt && (
                                <div>
                                    <dt className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                        Resolution
                                    </dt>
                                    <dd className="font-mono text-xs font-bold tabular-nums text-slate-800">
                                        {formatDateTime(slaResolutionDueAt)}
                                    </dd>
                                    <dd className="mt-0.5 text-[10px] text-slate-400">
                                        {slaPolicy
                                            ? `${slaPolicy.resolutionMinutes} min target`
                                            : 'Target minutes unavailable'}
                                    </dd>
                                </div>
                            )}
                            {!hasSlaClock && (
                                <div>
                                    <p className="text-[11px] font-medium text-slate-500">
                                        No SLA clock on this ticket.
                                    </p>
                                </div>
                            )}
                            {(slaFirstResponseBreachedAt || slaResolutionBreachedAt) && (
                                <div className="border-t border-slate-100 pt-3">
                                    <dt className="text-[10px] font-bold uppercase tracking-widest text-rose-500">
                                        Breached
                                    </dt>
                                    {slaFirstResponseBreachedAt && (
                                        <dd className="text-[11px] font-medium text-slate-600">
                                            First response · {formatDateTime(slaFirstResponseBreachedAt)}
                                        </dd>
                                    )}
                                    {slaResolutionBreachedAt && (
                                        <dd className="text-[11px] font-medium text-slate-600">
                                            Resolution · {formatDateTime(slaResolutionBreachedAt)}
                                        </dd>
                                    )}
                                </div>
                            )}
                        </dl>
                    </div>

                    <div className="ent-card p-5">
                        <h3 className="mb-3 flex items-center gap-1.5 text-xs font-black uppercase tracking-wider text-slate-400">
                            <Paperclip size={12} aria-hidden="true" /> Attachments
                            <span className="ml-auto font-mono text-[10px] tabular-nums">
                                {(ticket.attachments ?? []).length}
                            </span>
                        </h3>
                        <AttachmentList
                            ticketId={ticket.id}
                            attachments={ticket.attachments ?? []}
                            canDelete={canDeleteAttachment}
                            onDeleted={handleAttachmentDeleted}
                            emptyLabel="No ticket-level attachments yet."
                        />
                        <div className="mt-3 border-t border-slate-100 pt-3">
                            <AttachmentUploader
                                ticketId={ticket.id}
                                autoUpload
                                onUploaded={handleTicketLevelUploaded}
                                label="Upload files"
                            />
                        </div>
                    </div>
                </aside>
            </div>
        </div>
    );
}
