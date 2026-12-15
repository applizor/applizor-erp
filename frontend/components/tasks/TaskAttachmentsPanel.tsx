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
            <h4 className="flex items-center gap-2 text-[9px] font-black text-slate-400 uppercase tracking-widest mb-3">
                <Paperclip size={12} aria-hidden="true" /> Attachments
            </h4>
            <div className="flex gap-3 flex-wrap">
                {documents.map((doc) => (
                    <div key={doc.id} className="relative group/doc">
                        <a
                            href={doc.filePath.startsWith('http') ? doc.filePath : `${getBaseUrl()}/${doc.filePath}`}
                            target="_blank"
                            rel="noreferrer"
                            className="flex items-center gap-3 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md hover:border-primary-200 hover:bg-primary-50/50 transition-all group no-underline"
                        >
                            <div className="w-6 h-6 rounded bg-white border border-slate-200 flex items-center justify-center text-slate-500 group-hover:text-primary-600">
                                <Paperclip size={12} aria-hidden="true" />
                            </div>
                            <div>
                                <p className="text-[10px] font-bold text-slate-700 truncate max-w-[150px]">{doc.name}</p>
                                <p className="text-[9px] font-black text-slate-400 uppercase tracking-wider">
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
                                className="absolute -top-1.5 -right-1.5 w-5 h-5 bg-rose-50 text-rose-600 border border-rose-100 rounded-full flex items-center justify-center opacity-0 group-hover/doc:opacity-100 focus:opacity-100 hover:bg-rose-100 transition-all shadow-sm z-10"
                            >
                                <Trash2 size={10} aria-hidden="true" />
                            </button>
                        )}
                    </div>
                ))}

                {documents.length === 0 && <p className="text-[10px] text-slate-400 italic">No attachments.</p>}

                {canEdit && (
                    <div className="relative flex items-center gap-2 px-3 py-2 bg-slate-50 border border-dashed border-slate-300 rounded-md hover:border-primary-300 hover:bg-primary-50/50 cursor-pointer overflow-hidden group">
                        <input
                            ref={inputRef}
                            type="file"
                            multiple
                            disabled={isUploading}
                            onChange={handleUpload}
                            aria-label="Upload attachments"
                            className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                        />
                        <div className="w-6 h-6 rounded bg-white border border-slate-200 flex items-center justify-center text-slate-400 group-hover:text-primary-600">
                            {isUploading ? <Loader2 size={12} className="animate-spin" aria-hidden="true" /> : <Plus size={12} aria-hidden="true" />}
                        </div>
                        <span className="text-[10px] font-bold text-slate-500 group-hover:text-primary-600">
                            {isUploading ? 'Uploading...' : 'Add Files'}
                        </span>
                    </div>
                )}
            </div>
        </div>
    );
}

export default TaskAttachmentsPanel;
