'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import type { ChangeEvent, FormEvent, ReactNode } from 'react';
import Link from 'next/link';
import { useParams } from 'next/navigation';
import {
    AlertCircle,
    ArrowLeft,
    Download,
    FileCode,
    FileSpreadsheet,
    FileText,
    Image as ImageIcon,
    LifeBuoy,
    Loader2,
    Paperclip,
    Send,
    User,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Textarea';
import { Skeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { useToast } from '@/hooks/useToast';
import { formatDateTime } from '@/lib/format';
import api from '@/lib/api';
import { apiErrorMessage, formatFileSize } from '@/components/helpdesk/AttachmentList';

/**
 * D6-U5: portal ticket detail (spec §5.3 / §9.5).
 *
 * Renders only what the portal API returns: public messages (internal notes are
 * filtered server-side and never serialized), ticket-level + per-message
 * attachments, the client creator block and SLA due dates with client-facing
 * wording. Attachments are private: downloads go through the authorized portal
 * endpoint as blob fetches, never a storage URL.
 */

interface PortalAttachment {
    id: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    downloadUrl?: string;
}

interface PortalMessage {
    id: string;
    content: string;
    senderType?: string;
    senderName?: string | null;
    createdAt: string;
    attachments?: PortalAttachment[];
}

interface PortalTicketDetail {
    id: string;
    subject: string;
    description: string;
    priority: string;
    status: string;
    source?: string;
    createdAt: string;
    updatedAt?: string;
    resolvedAt?: string | null;
    firstResponseDueAt?: string | null;
    resolutionDueAt?: string | null;
    slaState?: string | null;
    clientCreator?: { name: string; email?: string | null } | null;
    assignee?: { name: string } | null;
    attachments?: PortalAttachment[];
    messages?: PortalMessage[];
}

// Same client-side pre-check as the staff uploader; the server stays the boundary.
const MAX_FILES_PER_REQUEST = 5;
const MAX_FILE_SIZE = 10 * 1024 * 1024;
const ALLOWED_EXTENSIONS = [
    'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'csv', 'md', 'log', 'json', 'doc', 'docx', 'xls', 'xlsx',
];
const DENIED_MIME_TYPES = new Set([
    'text/html',
    'image/svg+xml',
    'application/javascript',
    'application/x-msdownload',
    'application/x-sh',
    'application/x-executable',
]);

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

const PRIORITY_STYLES: Record<string, string> = {
    low: 'border-slate-200 bg-slate-100 text-slate-600',
    medium: 'border-sky-200 bg-sky-50 text-sky-700',
    high: 'border-amber-200 bg-amber-50 text-amber-700',
    urgent: 'border-rose-200 bg-rose-50 text-rose-700',
};

/** Client-facing SLA wording (§9.5): state ko simple language me. */
const SLA_LABELS: Record<string, string> = {
    breached: 'Overdue',
    on_track: 'On track',
    met: 'Met',
};

const SLA_STYLES: Record<string, string> = {
    breached: 'border-rose-200 bg-rose-50 text-rose-700',
    on_track: 'border-slate-200 bg-slate-100 text-slate-600',
    met: 'border-emerald-200 bg-emerald-50 text-emerald-700',
};

const SENDER_LABELS: Record<string, string> = {
    user: 'Support',
    client: 'Client',
    client_member: 'Team member',
    system: 'System',
};

const shortId = (id: string): string => id.slice(0, 8).toUpperCase();

function Chip({ className, children }: { className: string; children: ReactNode }) {
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${className}`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {children}
        </span>
    );
}

function StatusBadge({ status }: { status?: string }) {
    if (!status) return null;
    return <Chip className={STATUS_STYLES[status] ?? STATUS_STYLES.closed}>{STATUS_LABELS[status] ?? status}</Chip>;
}

function PriorityBadge({ priority }: { priority?: string }) {
    if (!priority) return null;
    return <Chip className={PRIORITY_STYLES[priority] ?? PRIORITY_STYLES.medium}>{priority}</Chip>;
}

function SlaStateBadge({ state }: { state?: string | null }) {
    if (!state || state === 'none' || !SLA_LABELS[state]) return null;
    return <Chip className={SLA_STYLES[state] ?? SLA_STYLES.on_track}>{SLA_LABELS[state]}</Chip>;
}

function FileIcon({ mimeType }: { mimeType: string }) {
    const mime = (mimeType || '').toLowerCase();
    if (mime.startsWith('image/')) return <ImageIcon size={14} className="shrink-0 text-sky-600" aria-hidden="true" />;
    if (mime.includes('pdf')) return <FileText size={14} className="shrink-0 text-rose-600" aria-hidden="true" />;
    if (mime.includes('sheet') || mime.includes('excel') || mime.includes('csv')) {
        return <FileSpreadsheet size={14} className="shrink-0 text-emerald-600" aria-hidden="true" />;
    }
    if (mime.includes('json') || mime.includes('xml')) {
        return <FileCode size={14} className="shrink-0 text-amber-600" aria-hidden="true" />;
    }
    if (mime.startsWith('text/')) return <FileText size={14} className="shrink-0 text-slate-500" aria-hidden="true" />;
    return <Paperclip size={14} className="shrink-0 text-slate-500" aria-hidden="true" />;
}

function DetailSkeleton() {
    return (
        <div className="space-y-4" role="status" aria-label="Loading ticket">
            <div className="ent-card flex items-center gap-3 p-4">
                <Skeleton className="h-10 w-10 rounded-lg" />
                <div className="min-w-0 flex-1 space-y-2">
                    <Skeleton className="h-4 w-1/3" />
                    <Skeleton className="h-3 w-1/5" />
                </div>
            </div>
            <div className="ent-card space-y-4 p-4">
                <Skeleton className="h-4 w-24" />
                {[0, 1, 2].map((index) => (
                    <div key={index} className="space-y-2">
                        <Skeleton className="h-3 w-32" />
                        <Skeleton className="h-16 w-full" />
                    </div>
                ))}
            </div>
        </div>
    );
}

interface AttachmentRowsProps {
    attachments: PortalAttachment[];
    downloadingId: string | null;
    onDownload: (attachment: PortalAttachment) => void;
    compact?: boolean;
}

function AttachmentRows({ attachments, downloadingId, onDownload, compact = false }: AttachmentRowsProps) {
    if (attachments.length === 0) return null;
    return (
        <ul className={compact ? 'mt-2 space-y-1' : 'space-y-1.5'} aria-label="Attachments">
            {attachments.map((attachment) => (
                <li
                    key={attachment.id}
                    className="flex min-w-0 items-center gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-1.5"
                >
                    <FileIcon mimeType={attachment.mimeType} />
                    <div className="min-w-0 flex-1">
                        <p className="truncate text-[10px] font-bold text-slate-700" title={attachment.fileName}>
                            {attachment.fileName}
                        </p>
                        <p className="font-mono text-[9px] tabular-nums text-slate-400">
                            {formatFileSize(attachment.fileSize)}
                        </p>
                    </div>
                    <button
                        type="button"
                        onClick={() => onDownload(attachment)}
                        disabled={downloadingId !== null}
                        aria-label={`Download ${attachment.fileName}`}
                        className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-white hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                    >
                        {downloadingId === attachment.id ? (
                            <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                        ) : (
                            <Download size={13} aria-hidden="true" />
                        )}
                    </button>
                </li>
            ))}
        </ul>
    );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function PortalTicketDetailPage() {
    const params = useParams<{ id: string }>();
    const ticketId = params?.id;
    const toast = useToast();
    const fileInputId = useId();

    const [ticket, setTicket] = useState<PortalTicketDetail | null>(null);
    const [attachments, setAttachments] = useState<PortalAttachment[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [notFound, setNotFound] = useState(false);
    const [reloadKey, setReloadKey] = useState(0);

    const [reply, setReply] = useState('');
    const [sending, setSending] = useState(false);
    const [replyError, setReplyError] = useState('');

    const [uploading, setUploading] = useState(false);
    const [uploadProgress, setUploadProgress] = useState<number | null>(null);
    const [uploadError, setUploadError] = useState('');
    const [downloadingId, setDownloadingId] = useState<string | null>(null);

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    useEffect(() => {
        if (!ticketId) return;
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError('');
            setNotFound(false);
            try {
                const response = await api.get<PortalTicketDetail>(`/portal/tickets/${ticketId}`);
                if (cancelled) return;
                setTicket(response.data);
                setAttachments(response.data.attachments ?? []);
            } catch (err: any) {
                if (cancelled) return;
                if (err?.response?.status === 404) {
                    setNotFound(true);
                    setTicket(null);
                } else {
                    setError(err?.response?.data?.error || 'Failed to load ticket');
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [ticketId, reloadKey]);

    const handleDownload = async (attachment: PortalAttachment) => {
        if (!ticketId) return;
        setDownloadingId(attachment.id);
        try {
            const response = await api.get(`/portal/tickets/${ticketId}/attachments/${attachment.id}`, {
                responseType: 'blob',
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.download = attachment.fileName;
            document.body.appendChild(link);
            link.click();
            link.remove();
            // Safari download shuru hone se pehle revoke par fail ho sakta hai.
            window.setTimeout(() => window.URL.revokeObjectURL(url), 1000);
        } catch (err) {
            toast.error(await apiErrorMessage(err, 'Failed to download attachment'));
        } finally {
            setDownloadingId(null);
        }
    };

    const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
        if (!ticketId) return;
        const picked = Array.from(event.target.files ?? []);
        // Same file dobara pick ho sake.
        event.target.value = '';
        if (picked.length === 0) return;

        const problems: string[] = [];
        let candidates = picked;
        if (picked.length > MAX_FILES_PER_REQUEST) {
            problems.push(`Max ${MAX_FILES_PER_REQUEST} files per upload`);
            candidates = picked.slice(0, MAX_FILES_PER_REQUEST);
        }

        const accepted: File[] = [];
        for (const file of candidates) {
            const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
            if (file.size === 0) problems.push(`${file.name}: file is empty`);
            else if (file.size > MAX_FILE_SIZE) problems.push(`${file.name}: larger than 10MB`);
            else if (!ALLOWED_EXTENSIONS.includes(ext)) problems.push(`${file.name}: file type not allowed`);
            else if (DENIED_MIME_TYPES.has((file.type || '').toLowerCase())) problems.push(`${file.name}: file type not allowed`);
            else accepted.push(file);
        }

        if (problems.length > 0) {
            setUploadError(problems.join(' · '));
            problems.forEach((problem) => toast.error(problem));
        } else {
            setUploadError('');
        }
        if (accepted.length === 0) return;

        setUploading(true);
        setUploadProgress(0);
        try {
            const formData = new FormData();
            accepted.forEach((file) => formData.append('files', file));
            const response = await api.post(`/portal/tickets/${ticketId}/attachments`, formData, {
                onUploadProgress: (progressEvent) => {
                    if (progressEvent.total) {
                        setUploadProgress(
                            Math.min(100, Math.round((progressEvent.loaded / progressEvent.total) * 100))
                        );
                    }
                },
            });
            const uploaded: PortalAttachment[] = response.data?.attachments ?? [];
            setAttachments((previous) => [...previous, ...uploaded]);
            toast.success(uploaded.length === 1 ? 'Attachment uploaded' : 'Attachments uploaded');
        } catch (err) {
            const message = await apiErrorMessage(err, 'Failed to upload attachment');
            setUploadError(message);
            toast.error(message);
        } finally {
            setUploading(false);
            setUploadProgress(null);
        }
    };

    const handleReply = async (event: FormEvent) => {
        event.preventDefault();
        if (!ticketId) return;
        const content = reply.trim();
        if (!content) {
            setReplyError('Message content is required');
            return;
        }
        if (content.length > 20000) {
            setReplyError('Message content must be at most 20000 characters');
            return;
        }

        setSending(true);
        setReplyError('');
        try {
            // `isInternal` field bhejna mana hai: portal API use presence par bhi 400 karta hai.
            await api.post(`/portal/tickets/${ticketId}/reply`, { content });
            setReply('');
            toast.success('Reply sent');
            reload();
        } catch (err: any) {
            const message = err?.response?.data?.error || 'Failed to send reply';
            setReplyError(message);
            toast.error(message);
        } finally {
            setSending(false);
        }
    };

    if (loading && !ticket && !notFound) {
        return <DetailSkeleton />;
    }

    if (notFound) {
        return (
            <EmptyState
                icon={LifeBuoy}
                title="Ticket not found"
                description="This ticket does not exist or is not part of your organization's support inbox."
                action={
                    <Link href="/portal/tickets" className="ent-button-secondary">
                        Back to tickets
                    </Link>
                }
            />
        );
    }

    if (error && !ticket) {
        return <ErrorState title="Couldn't load ticket" message={error} onRetry={reload} />;
    }

    if (!ticket) return null;

    const messages = ticket.messages ?? [];
    const overdue = ticket.slaState === 'breached';

    return (
        <div className="animate-fade-in space-y-4">
            <Link
                href="/portal/tickets"
                className="inline-flex items-center gap-1.5 rounded text-[10px] font-black uppercase tracking-widest text-slate-500 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
            >
                <ArrowLeft size={13} aria-hidden="true" />
                Back to tickets
            </Link>

            <PageHeader
                title={ticket.subject}
                subtitle={`Ticket #${shortId(ticket.id)} · opened ${formatDateTime(ticket.createdAt)}`}
                icon={LifeBuoy}
            />

            <div className="flex flex-wrap items-center gap-2">
                <StatusBadge status={ticket.status} />
                <PriorityBadge priority={ticket.priority} />
                <SlaStateBadge state={ticket.slaState} />
                {ticket.assignee?.name && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-500">
                        <User size={11} aria-hidden="true" /> Handled by {ticket.assignee.name}
                    </span>
                )}
            </div>

            {/* SLA cards: due timestamps only, client-facing wording (§5.3 / §9.5). */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div
                    className={`rounded-lg border p-3 ${overdue ? 'border-rose-200 bg-rose-50' : 'border-slate-200 bg-white'}`}
                >
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                        Response due
                    </p>
                    <p
                        className={`font-mono text-[11px] font-bold tabular-nums ${
                            overdue ? 'text-rose-700' : 'text-slate-700'
                        }`}
                    >
                        {ticket.firstResponseDueAt ? formatDateTime(ticket.firstResponseDueAt) : 'No SLA'}
                    </p>
                </div>
                <div
                    className={`rounded-lg border p-3 ${overdue ? 'border-rose-200 bg-rose-50' : 'border-slate-200 bg-white'}`}
                >
                    <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                        Resolution due
                    </p>
                    <p
                        className={`font-mono text-[11px] font-bold tabular-nums ${
                            overdue ? 'text-rose-700' : 'text-slate-700'
                        }`}
                    >
                        {ticket.resolutionDueAt ? formatDateTime(ticket.resolutionDueAt) : 'No SLA'}
                    </p>
                </div>
            </div>

            {ticket.clientCreator && (
                <div className="ent-card flex flex-wrap items-center gap-x-3 gap-y-1 p-4">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary-600 text-xs font-black text-white">
                        {ticket.clientCreator.name?.charAt(0)?.toUpperCase() || 'C'}
                    </span>
                    <div className="min-w-0">
                        <p className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                            Submitted by
                        </p>
                        <p className="truncate text-xs font-bold text-slate-900">
                            {ticket.clientCreator.name}
                            {ticket.clientCreator.email && (
                                <span className="ml-2 font-medium text-slate-500">
                                    {ticket.clientCreator.email}
                                </span>
                            )}
                        </p>
                    </div>
                </div>
            )}

            {/* Thread: description + public messages only. */}
            <section className="ent-card space-y-3 p-4" aria-label="Ticket conversation">
                <h2 className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                    Conversation
                </h2>

                <article className="rounded-lg border border-primary-100 bg-primary-50/40 p-3">
                    <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-primary-600 text-[10px] font-black text-white">
                            {(ticket.clientCreator?.name?.charAt(0) || 'C').toUpperCase()}
                        </span>
                        <span className="text-xs font-bold text-slate-900">
                            {ticket.clientCreator?.name || 'Ticket opened'}
                        </span>
                        <span className="rounded-full border border-primary-200 bg-white px-2 py-0.5 text-[8px] font-black uppercase tracking-widest text-primary-700">
                            Ticket opened
                        </span>
                        <span className="ml-auto text-[10px] text-slate-500">
                            {formatDateTime(ticket.createdAt)}
                        </span>
                    </div>
                    <p className="whitespace-pre-wrap text-sm text-slate-800">{ticket.description}</p>
                </article>

                {messages.map((message) => {
                    const isClient =
                        message.senderType === 'client' || message.senderType === 'client_member';
                    const sender = message.senderName || (isClient ? 'Client' : 'Support team');
                    const label = SENDER_LABELS[message.senderType || ''] || 'Support';
                    return (
                        <article
                            key={message.id}
                            className={`rounded-lg border p-3 ${
                                isClient
                                    ? 'border-primary-100 bg-primary-50/40'
                                    : 'border-slate-200 bg-white'
                            }`}
                        >
                            <div className="mb-1.5 flex flex-wrap items-center gap-2">
                                <span
                                    className={`flex h-6 w-6 items-center justify-center rounded-full text-[10px] font-black text-white ${
                                        isClient ? 'bg-primary-600' : 'bg-slate-600'
                                    }`}
                                >
                                    {sender.charAt(0).toUpperCase() || 'S'}
                                </span>
                                <span className="text-xs font-bold text-slate-900">{sender}</span>
                                <span className="rounded-full border border-slate-200 bg-white px-2 py-0.5 text-[8px] font-black uppercase tracking-widest text-slate-500">
                                    {label}
                                </span>
                                <span className="ml-auto text-[10px] text-slate-500">
                                    {formatDateTime(message.createdAt)}
                                </span>
                            </div>
                            <p className="whitespace-pre-wrap text-sm text-slate-800">{message.content}</p>
                            <AttachmentRows
                                attachments={message.attachments ?? []}
                                downloadingId={downloadingId}
                                onDownload={handleDownload}
                                compact
                            />
                        </article>
                    );
                })}
            </section>

            {/* Ticket-level attachments + upload. */}
            <section className="ent-card space-y-3 p-4" aria-label="Attachments">
                <div className="flex flex-wrap items-center justify-between gap-2">
                    <h2 className="text-[10px] font-black uppercase tracking-widest text-slate-400">
                        Attachments
                    </h2>
                    <div className="flex flex-wrap items-center gap-2">
                        <input
                            id={fileInputId}
                            type="file"
                            multiple
                            className="peer sr-only"
                            accept={ALLOWED_EXTENSIONS.map((ext) => `.${ext}`).join(',')}
                            onChange={handleFiles}
                            disabled={uploading}
                            aria-describedby={`${fileInputId}-hint`}
                        />
                        <label
                            htmlFor={fileInputId}
                            className="inline-flex min-h-[30px] cursor-pointer select-none items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-black uppercase tracking-widest text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-1 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
                        >
                            {uploading ? (
                                <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                            ) : (
                                <Paperclip size={12} aria-hidden="true" />
                            )}
                            {uploading ? `Uploading ${uploadProgress ?? 0}%` : 'Add files'}
                        </label>
                        <span id={`${fileInputId}-hint`} className="text-[9px] font-medium text-slate-400">
                            ≤{MAX_FILES_PER_REQUEST} files · 10MB each
                        </span>
                    </div>
                </div>

                {uploading && uploadProgress !== null && (
                    <div
                        role="progressbar"
                        aria-label="Upload progress"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={uploadProgress}
                        className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
                    >
                        <div
                            className="h-full rounded-full bg-primary-600 transition-[width] duration-150"
                            style={{ width: `${uploadProgress}%` }}
                        />
                    </div>
                )}

                {uploadError && (
                    <p role="alert" className="flex items-start gap-1 text-[10px] font-bold text-rose-600">
                        <AlertCircle size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                        {uploadError}
                    </p>
                )}

                {attachments.length === 0 ? (
                    <p className="text-[10px] italic text-slate-400">No attachments yet.</p>
                ) : (
                    <AttachmentRows
                        attachments={attachments}
                        downloadingId={downloadingId}
                        onDownload={handleDownload}
                    />
                )}
            </section>

            {/* Reply: no internal-note toggle - portal replies are always public. */}
            <section className="ent-card p-4" aria-label="Reply to ticket">
                <form onSubmit={handleReply} className="space-y-3" noValidate>
                    <label
                        htmlFor="portal-ticket-reply"
                        className="block text-[10px] font-black uppercase tracking-widest text-slate-400"
                    >
                        Reply
                    </label>
                    <Textarea
                        id="portal-ticket-reply"
                        rows={4}
                        maxLength={20000}
                        value={reply}
                        onChange={(event) => setReply(event.target.value)}
                        placeholder="Write your reply to the support team…"
                        disabled={sending}
                        aria-invalid={replyError ? true : undefined}
                        aria-describedby={replyError ? 'portal-ticket-reply-error' : 'portal-ticket-reply-hint'}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <span id="portal-ticket-reply-hint" className="text-[10px] font-medium text-slate-400">
                            {reply.length}/20000 characters
                        </span>
                        <Button type="submit" isLoading={sending} disabled={!reply.trim()}>
                            <Send size={13} className="mr-1.5" aria-hidden="true" />
                            Send Reply
                        </Button>
                    </div>
                    {replyError && (
                        <p id="portal-ticket-reply-error" role="alert" className="text-[11px] font-bold text-rose-600">
                            {replyError}
                        </p>
                    )}
                </form>
            </section>
        </div>
    );
}
