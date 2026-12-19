'use client';

import {
    forwardRef,
    useCallback,
    useId,
    useImperativeHandle,
    useState,
    type ChangeEvent,
} from 'react';
import { AlertCircle, Loader2, Paperclip, X } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { apiErrorMessage, type TicketAttachment } from './AttachmentList';

/**
 * D6-U2a: attachment picker for a ticket or a reply (spec §5.2 / §6.4 / §9.2).
 *
 * Client-side pre-check mirrors the API contract (≤5 files, 10MB each, the
 * same extension allowlist and MIME deny-list) so bad files never hit the
 * network; the server stays the security boundary. Uploads show real progress
 * from axios and the exact `{ error }` message on failure.
 *
 * Two modes:
 * - immediate (`autoUpload`): uploads as soon as files are picked (ticket-level).
 * - deferred (default): keeps the picked files; the parent calls `upload()` via
 *   the ref once it knows the target message id (reply box).
 */

export const MAX_ATTACHMENT_FILES = 5;
export const MAX_ATTACHMENT_SIZE = 10 * 1024 * 1024;
export const ALLOWED_ATTACHMENT_EXTENSIONS = [
    'pdf', 'png', 'jpg', 'jpeg', 'webp', 'gif', 'txt', 'csv', 'md', 'log', 'json', 'doc', 'docx', 'xls', 'xlsx',
];
const DENIED_ATTACHMENT_MIME_TYPES = new Set([
    'text/html',
    'image/svg+xml',
    'application/javascript',
    'application/x-msdownload',
    'application/x-sh',
    'application/x-executable',
]);

export interface AttachmentUploaderHandle {
    /** Uploads the picked files (optionally bound to a message). Null when nothing to do or on failure. */
    upload: (messageId?: string | null) => Promise<TicketAttachment[] | null>;
    clear: () => void;
    hasFiles: () => boolean;
}

interface AttachmentUploaderProps {
    ticketId: string;
    /** Upload immediately on pick (ticket-level uploader). */
    autoUpload?: boolean;
    /** Immediate mode: attach to this message when set (ticket-level when absent). */
    messageId?: string | null;
    onUploaded?: (attachments: TicketAttachment[]) => void;
    disabled?: boolean;
    label?: string;
    className?: string;
}

/** Per-file check; mirrors the server allowlist/caps. Null = OK. */
function validateFile(file: File): string | null {
    if (file.size === 0) return 'file is empty';
    if (file.size > MAX_ATTACHMENT_SIZE) return 'larger than 10MB';
    const ext = file.name.split('.').pop()?.toLowerCase() ?? '';
    if (!ALLOWED_ATTACHMENT_EXTENSIONS.includes(ext)) return 'file type not allowed';
    if (DENIED_ATTACHMENT_MIME_TYPES.has((file.type || '').toLowerCase())) return 'file type not allowed';
    return null;
}

const ACCEPT_ATTRIBUTE = ALLOWED_ATTACHMENT_EXTENSIONS.map((ext) => `.${ext}`).join(',');

export const AttachmentUploader = forwardRef<AttachmentUploaderHandle, AttachmentUploaderProps>(
    function AttachmentUploader(
        { ticketId, autoUpload = false, messageId, onUploaded, disabled = false, label = 'Attach files', className = '' },
        ref
    ) {
        const toast = useToast();
        const [files, setFiles] = useState<File[]>([]);
        const [uploading, setUploading] = useState(false);
        const [progress, setProgress] = useState<number | null>(null);
        const [error, setError] = useState('');

        const inputId = useId();
        const hintId = `${inputId}-hint`;
        const errorId = `${inputId}-error`;

        const doUpload = useCallback(
            async (toUpload: File[], targetMessageId?: string | null): Promise<TicketAttachment[] | null> => {
                if (toUpload.length === 0) return null;
                setUploading(true);
                setProgress(0);
                setError('');
                try {
                    const formData = new FormData();
                    toUpload.forEach((file) => formData.append('files', file));
                    if (targetMessageId) formData.append('messageId', targetMessageId);

                    const response = await api.post(`/tickets/${ticketId}/attachments`, formData, {
                        onUploadProgress: (event) => {
                            if (event.total) {
                                setProgress(Math.min(100, Math.round((event.loaded / event.total) * 100)));
                            }
                        },
                    });

                    const uploaded: TicketAttachment[] = response.data?.attachments ?? [];
                    setFiles([]);
                    toast.success(uploaded.length === 1 ? 'Attachment uploaded' : 'Attachments uploaded');
                    onUploaded?.(uploaded);
                    return uploaded;
                } catch (err) {
                    const message = await apiErrorMessage(err, 'Failed to upload attachment');
                    setError(message);
                    toast.error(message);
                    return null;
                } finally {
                    setUploading(false);
                    setProgress(null);
                }
            },
            [ticketId, onUploaded, toast]
        );

        useImperativeHandle(
            ref,
            () => ({
                upload: (targetMessageId?: string | null) => doUpload(files, targetMessageId),
                clear: () => {
                    setFiles([]);
                    setError('');
                },
                hasFiles: () => files.length > 0,
            }),
            [doUpload, files]
        );

        const handleFiles = async (event: ChangeEvent<HTMLInputElement>) => {
            const picked = Array.from(event.target.files ?? []);
            // Same file dobara pick ho sake.
            event.target.value = '';
            if (picked.length === 0) return;

            const problems: string[] = [];
            let candidates = picked;
            if (picked.length > MAX_ATTACHMENT_FILES) {
                problems.push(`Max ${MAX_ATTACHMENT_FILES} files per upload`);
                candidates = picked.slice(0, MAX_ATTACHMENT_FILES);
            }

            const accepted: File[] = [];
            for (const file of candidates) {
                const problem = validateFile(file);
                if (problem) problems.push(`${file.name}: ${problem}`);
                else accepted.push(file);
            }

            if (problems.length > 0) {
                setError(problems.join(' · '));
                problems.forEach((problem) => toast.error(problem));
            } else {
                setError('');
            }

            if (accepted.length === 0) return;
            if (autoUpload) {
                await doUpload(accepted, messageId);
            } else {
                setFiles(accepted);
            }
        };

        const handleClear = () => {
            setFiles([]);
            setError('');
        };

        return (
            <div className={`min-w-0 ${className}`}>
                <div className="flex flex-wrap items-center gap-2">
                    {/* Peer must be a direct sibling of the label for the focus ring. */}
                    <input
                        id={inputId}
                        type="file"
                        multiple
                        className="peer sr-only"
                        accept={ACCEPT_ATTRIBUTE}
                        onChange={handleFiles}
                        disabled={disabled || uploading}
                        aria-describedby={error ? `${hintId} ${errorId}` : hintId}
                    />
                    <label
                        htmlFor={inputId}
                        className="inline-flex min-h-[30px] cursor-pointer select-none items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[10px] font-black uppercase tracking-widest text-slate-600 transition-colors hover:border-slate-300 hover:bg-slate-50 peer-focus-visible:ring-2 peer-focus-visible:ring-primary-500 peer-focus-visible:ring-offset-1 peer-disabled:cursor-not-allowed peer-disabled:opacity-50"
                    >
                        {uploading ? (
                            <Loader2 size={12} className="animate-spin" aria-hidden="true" />
                        ) : (
                            <Paperclip size={12} aria-hidden="true" />
                        )}
                        {uploading ? `Uploading ${progress ?? 0}%` : label}
                    </label>
                    <span id={hintId} className="text-[9px] font-medium text-slate-400">
                        ≤{MAX_ATTACHMENT_FILES} files · 10MB each
                    </span>
                    {files.length > 0 && !uploading && (
                        <>
                            <span className="font-mono text-[9px] tabular-nums text-slate-500">
                                {files.length} selected
                            </span>
                            <button
                                type="button"
                                onClick={handleClear}
                                aria-label="Clear selected files"
                                className="inline-flex h-6 w-6 items-center justify-center rounded-md text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                            >
                                <X size={11} aria-hidden="true" />
                            </button>
                        </>
                    )}
                </div>

                {uploading && progress !== null && (
                    <div
                        role="progressbar"
                        aria-label="Upload progress"
                        aria-valuemin={0}
                        aria-valuemax={100}
                        aria-valuenow={progress}
                        className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
                    >
                        <div
                            className="h-full rounded-full bg-primary-600 transition-[width] duration-150"
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                )}

                {error && (
                    <p
                        id={errorId}
                        role="alert"
                        className="mt-1.5 flex items-start gap-1 text-[10px] font-bold text-rose-600"
                    >
                        <AlertCircle size={11} className="mt-0.5 shrink-0" aria-hidden="true" />
                        {error}
                    </p>
                )}
            </div>
        );
    }
);

export default AttachmentUploader;
