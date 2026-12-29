'use client';

/**
 * Attachments section for one task (extracted from the old TaskDetailModal).
 * Lists existing documents, allows uploading more and deleting with a confirm.
 */
import React, { useRef, useState } from 'react';
import { Loader2, Paperclip, Plus, Trash2 } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { getBaseUrl } from '@/lib/utils/url';
import { tasksApi, type TaskRecord } from '@/lib/api/tasks';

interface TaskAttachmentsPanelProps {
    task: TaskRecord;
    onRefresh: () => void | Promise<void>;
    /** Hide upload/delete affordances for read-only viewers. */
    canEdit?: boolean;
}

export function TaskAttachmentsPanel({ task, onRefresh, canEdit = true }: TaskAttachmentsPanelProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [isUploading, setIsUploading] = useState(false);
    const inputRef = useRef<HTMLInputElement>(null);

    const handleDelete = async (docId: string, name: string) => {
        const ok = await confirm({
            title: 'Delete attachment',
            message: `Delete "${name}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        try {
            await tasksApi.deleteDocument(docId);
            toast.success('Attachment deleted');
            await onRefresh();
        } catch {
            toast.error('Failed to delete attachment');
        }
    };

    const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;
        setIsUploading(true);
        try {
            const formData = new FormData();
            Array.from(files).forEach((file) => formData.append('files', file));
            await tasksApi.uploadDocuments(task.id, formData);
            toast.success('Attachments uploaded');
            await onRefresh();
        } catch {
            toast.error('Failed to upload attachments');
        } finally {
            setIsUploading(false);
            if (inputRef.current) inputRef.current.value = '';
        }
    };

    const documents = task.documents || [];

    return (
        <div>
            <h4 className="flex items-center gap-2 text-xs font-medium text-slate-500 mb-3">
                <Paperclip size={13} aria-hidden="true" /> Attachments
            </h4>
            <div className="flex gap-3 flex-wrap">
                {documents.map((doc) => (
                    <div key={doc.id} className="relative group/doc">
                        <a
                            href={doc.filePath.startsWith('http') ? doc.filePath : `${getBaseUrl()}/${doc.filePath}`}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-3 px-3.5 py-2.5 bg-white/75 border border-slate-900/[0.08] rounded-xl hover:border-slate-300 hover:bg-white transition-all group no-underline"
                        >
                            <div className="w-7 h-7 rounded-lg bg-white border border-slate-900/[0.08] flex items-center justify-center text-slate-500 group-hover:text-slate-900 shrink-0">
                                <Paperclip size={12} aria-hidden="true" />
                            </div>
                            <div>
                                <p className="text-xs font-semibold text-slate-800 truncate max-w-[160px]">{doc.name}</p>
                                <p className="text-[11px] font-medium text-slate-400 tabular-nums">
                                    {(doc.fileSize / 1024).toFixed(0)} KB
                                </p>
                            </div>
                        </a>
                        {canEdit && (
                            <button
                                type="button"
                                onClick={(e) => {
                                    e.preventDefault();
                                    e.stopPropagation();
                                    handleDelete(doc.id, doc.name);
                                }}
                                aria-label={`Delete attachment ${doc.name}`}
                                className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-[#fdecec] text-[#be123c] border border-white rounded-md flex items-center justify-center opacity-0 group-hover/doc:opacity-100 focus:opacity-100 hover:bg-rose-100 transition-all shadow-sm z-10"
                            >
                                <Trash2 size={10} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                ))}

                {documents.length === 0 && <p className="text-xs text-slate-400 italic">No attachments yet.</p>}

                {canEdit && (
                    <div className="relative flex items-center gap-2.5 px-3.5 py-2.5 bg-white/60 border border-dashed border-slate-900/[0.16] rounded-xl hover:border-slate-400 hover:bg-white cursor-pointer overflow-hidden group transition-colors">
                        <input
                            ref={inputRef}
                            type="file"
                            multiple
                            disabled={isUploading}
                            onChange={handleUpload}
                            aria-label="Upload attachments"
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                        />
                        <div className="w-7 h-7 rounded-lg bg-white border border-slate-900/[0.08] flex items-center justify-center text-slate-500 group-hover:text-slate-900">
                            {isUploading ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                        </div>
                        <span className="text-xs font-medium text-slate-600 group-hover:text-slate-900 whitespace-nowrap">
                            {isUploading ? 'Uploading...' : 'Add files'}
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
}

export default TaskAttachmentsPanel;
