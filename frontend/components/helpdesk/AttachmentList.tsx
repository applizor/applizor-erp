'use client';

import { useState } from 'react';
import {
    Download,
    FileCode,
    FileSpreadsheet,
    FileText,
    Image as ImageIcon,
    Loader2,
    Paperclip,
    Trash2,
} from 'lucide-react';
import api from '@/lib/api';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';

/**
 * D6-U2a: attachment rows for one ticket or one message (spec §5.2 / §6.4 / §9.2).
 *
 * Attachments are always private: nothing links to storage directly. Download
 * is an authorized blob fetch from `GET /tickets/:id/attachments/:attachmentId`
 * (the same access check as the ticket, internal-message visibility included),
 * and delete mirrors the server rule "uploader or Ticket.update".
 *
 * `downloadUrl` from the API is informational: the shared axios client already
 * prefixes `/api`, so the request path is built from the two ids.
 */

export interface TicketAttachment {
    id: string;
    fileName: string;
    fileSize: number;
    mimeType: string;
    messageId?: string | null;
    createdAt?: string;
    downloadUrl?: string;
}

/** Human-readable file size (B → GB). */
export function formatFileSize(bytes: number | null | undefined): string {
    if (!bytes || bytes <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    const index = Math.min(units.length - 1, Math.floor(Math.log(bytes) / Math.log(1024)));
    const value = bytes / Math.pow(1024, index);
    return `${value.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

/**
 * Reads the `{ error }` body of a failed request. Blob responses (file
 * downloads) carry the JSON error wrapped in a Blob, so it is unwrapped here.
 */
export async function apiErrorMessage(error: unknown, fallback: string): Promise<string> {
    const data = (error as any)?.response?.data;
    if (data instanceof Blob) {
        try {
            const parsed = JSON.parse(await data.text());
            if (typeof parsed?.error === 'string') return parsed.error;
        } catch {
            /* not JSON: keep the fallback */
        }
        return fallback;
    }
    if (typeof data?.error === 'string') return data.error;
    return fallback;
}

function FileIcon({ mimeType }: { mimeType: string }) {
    const mime = (mimeType || '').toLowerCase();
    const common = 'shrink-0';
    if (mime.startsWith('image/')) return <ImageIcon size={14} className={`${common} text-sky-600`} aria-hidden="true" />;
    if (mime.includes('pdf')) return <FileText size={14} className={`${common} text-rose-600`} aria-hidden="true" />;
    if (mime.includes('sheet') || mime.includes('excel') || mime.includes('csv')) {
        return <FileSpreadsheet size={14} className={`${common} text-emerald-600`} aria-hidden="true" />;
    }
    if (mime.includes('json') || mime.includes('javascript') || mime.includes('xml')) {
        return <FileCode size={14} className={`${common} text-amber-600`} aria-hidden="true" />;
    }
    if (mime.startsWith('text/')) return <FileText size={14} className={`${common} text-slate-500`} aria-hidden="true" />;
    return <Paperclip size={14} className={`${common} text-slate-500`} aria-hidden="true" />;
}

interface AttachmentListProps {
    ticketId: string;
    attachments: TicketAttachment[];
    /** UI mirror of the server rule (uploader or `Ticket.update`). */
    canDelete?: (attachment: TicketAttachment) => boolean;
    /** Parent removes the row from its local state after a 204. */
    onDeleted?: (attachmentId: string) => void;
    /** Per-message variant: no heading, tighter rows. */
    compact?: boolean;
    /** Text shown when empty; `null` renders nothing at all. */
    emptyLabel?: string | null;
    heading?: string;
}

type BusyAction = { id: string; action: 'download' | 'delete' };

export function AttachmentList({
    ticketId,
    attachments,
    canDelete,
    onDeleted,
    compact = false,
    emptyLabel = 'No attachments.',
    heading = 'Attachments',
}: AttachmentListProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [busy, setBusy] = useState<BusyAction | null>(null);

    if (attachments.length === 0) {
        if (emptyLabel === null) return null;
        return <p className="text-[10px] italic text-slate-400">{emptyLabel}</p>;
    }

    const isBusy = (id: string, action: BusyAction['action']) =>
        busy?.id === id && busy.action === action;

    const handleDownload = async (attachment: TicketAttachment) => {
        setBusy({ id: attachment.id, action: 'download' });
        try {
            const response = await api.get(`/tickets/${ticketId}/attachments/${attachment.id}`, {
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
        } catch (error) {
            toast.error(await apiErrorMessage(error, 'Failed to download attachment'));
        } finally {
            setBusy(null);
        }
    };

    const handleDelete = async (attachment: TicketAttachment) => {
        const confirmed = await confirm({
            title: 'Delete attachment',
            message: `Delete "${attachment.fileName}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!confirmed) return;

        setBusy({ id: attachment.id, action: 'delete' });
        try {
            await api.delete(`/tickets/${ticketId}/attachments/${attachment.id}`);
            toast.success('Attachment deleted');
            onDeleted?.(attachment.id);
        } catch (error) {
            toast.error(await apiErrorMessage(error, 'Failed to delete attachment'));
        } finally {
            setBusy(null);
        }
    };

    return (
        <div className="min-w-0">
            {!compact && heading && (
                <h4 className="mb-2 flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400">
                    <Paperclip size={11} aria-hidden="true" /> {heading}
                </h4>
            )}
            <ul className={compact ? 'space-y-1' : 'space-y-1.5'} aria-label={heading}>
                {attachments.map((attachment) => (
                    <li
                        key={attachment.id}
                        className="flex min-w-0 items-center gap-2 rounded-md border border-slate-200 bg-slate-50/70 px-2.5 py-1.5"
                    >
                        <FileIcon mimeType={attachment.mimeType} />
                        <div className="min-w-0 flex-1">
                            <p
                                className="truncate text-[10px] font-bold text-slate-700"
                                title={attachment.fileName}
                            >
                                {attachment.fileName}
                            </p>
                            <p className="font-mono text-[9px] tabular-nums text-slate-400">
                                {formatFileSize(attachment.fileSize)}
                                {attachment.createdAt ? ` · ${formatDate(attachment.createdAt)}` : ''}
                            </p>
                        </div>
                        <button
                            type="button"
                            onClick={() => handleDownload(attachment)}
                            disabled={busy !== null}
                            aria-label={`Download ${attachment.fileName}`}
                            className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-white hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            {isBusy(attachment.id, 'download') ? (
                                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                            ) : (
                                <Download size={13} aria-hidden="true" />
                            )}
                        </button>
                        {canDelete?.(attachment) && (
                            <button
                                type="button"
                                onClick={() => handleDelete(attachment)}
                                disabled={busy !== null}
                                aria-label={`Delete ${attachment.fileName}`}
                                className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-500 transition-colors hover:bg-rose-50 hover:text-rose-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose-500 focus-visible:ring-offset-1 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                {isBusy(attachment.id, 'delete') ? (
                                    <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                                ) : (
                                    <Trash2 size={13} aria-hidden="true" />
                                )}
                            </button>
                        )}
                    </li>
                ))}
            </ul>
        </div>
    );
}

export default AttachmentList;
