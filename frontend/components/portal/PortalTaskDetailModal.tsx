'use client';

import React, { useState, useEffect } from 'react';
import { X, Paperclip, Send, Clock, CheckCircle2, User, MessageSquare, Loader2, Plus, Edit2, Check, Trash2, Eye, Download } from 'lucide-react';
import DOMPurify from 'dompurify';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import api from '@/lib/api';
import Portal from '@/components/ui/Portal';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import CommentItem from '@/components/tasks/CommentItem';
import { useSocket } from '@/context/SocketContext';
import { formatDistanceToNow } from 'date-fns';
import { usePortalPermission } from '@/lib/portal-access';
import { formatDate } from '@/lib/format';
import { PortalDocumentPreviewDialog, type PortalPreviewDocument } from '@/components/portal/PortalDocumentPreviewDialog';

const isPortalCommentEmpty = (html: string): boolean => {
    if (!html) return true;
    const text = html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .trim();
    return text.length === 0;
};

const sanitizeHtml = (html?: string | null): string => {
    if (!html) return '';
    if (typeof window === 'undefined') return html.replace(/<[^>]*>/g, '');
    return DOMPurify.sanitize(html);
};

import dynamic from 'next/dynamic';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

interface PortalTaskDetailModalProps {
    taskId: string;
    onClose: () => void;
    onUpdate: () => void;
}

export default function PortalTaskDetailModal({ taskId, onClose, onUpdate }: PortalTaskDetailModalProps) {
    const [task, setTask] = useState<any>(null);
    const [projectStatuses, setProjectStatuses] = useState<Array<{ key: string; label: string; category: string; color?: string }>>([]);
    const [comments, setComments] = useState<any[]>([]);
    const [history, setHistory] = useState<any[]>([]);
    // Removed activeTab state as sidebar is now History only
    const [newComment, setNewComment] = useState('');
    const [replyTo, setReplyTo] = useState<any>(null);
    const [isLoading, setIsLoading] = useState(true);
    const toast = useToast();
    const { confirm } = useConfirm();
    const [isRejecting, setIsRejecting] = useState(false);
    const [rejectionReason, setRejectionReason] = useState('');
    const [isUploadingDoc, setIsUploadingDoc] = useState(false);
    const [isEditingTitle, setIsEditingTitle] = useState(false);
    const [isEditingDesc, setIsEditingDesc] = useState(false);
    const [editedTitle, setEditedTitle] = useState('');
    const [editedDesc, setEditedDesc] = useState('');
    const { socket } = useSocket();
    const [togglingItemId, setTogglingItemId] = useState<string | null>(null);
    const [updatingStatus, setUpdatingStatus] = useState(false);
    const [previewAttachment, setPreviewAttachment] = useState<PortalPreviewDocument | null>(null);
    // const [isRejecting, setIsRejecting] = useState(false); // Duplicate, removed
    // const [rejectionReason, setRejectionReason] = useState(''); // Duplicate, removed

    // Portal Team role flags (project-wise). Main client ke liye hooks true dete hain.
    // Task approve/reject backend `canManageTasks` maangta hai (review bar isi par gated hai).
    const canManageTasks = usePortalPermission('manageTasks', task?.projectId);
    const canUpload = usePortalPermission('uploadDocuments', task?.projectId);
    const canComment = usePortalPermission('comment', task?.projectId);

    useEffect(() => {
        if (taskId) {
            fetchTaskDetails();
            fetchComments();
            fetchHistory();
        }
    }, [taskId]);

    useEffect(() => {
        if (!task?.projectId) return;
        fetchMembers(task.projectId);
        let cancelled = false;
        api.get(`/portal/projects/${task.projectId}/statuses`)
            .then((res) => {
                if (!cancelled && Array.isArray(res.data)) {
                    setProjectStatuses(res.data);
                }
            })
            .catch(() => { /* fallback to defaults */ });
        return () => { cancelled = true; };
    }, [task?.projectId]);

    const fetchMembers = async (_pid: string) => { /* reserved */ };
    void fetchMembers;

    const fetchComments = async () => {
        try {
            const res = await api.get(`/portal/tasks/${taskId}/comments`);
            setComments(res.data);
        } catch (error) {
            console.error(error);
        }
    };

    const fetchHistory = async () => {
        try {
            const res = await api.get(`/portal/tasks/${taskId}/history`);
            setHistory(res.data);
        } catch (error) {
            console.error(error);
        }
    };

    useEffect(() => {
        const handleGlobalKeyDown = (e: KeyboardEvent) => {
            // M to focus comment
            if (e.key.toLowerCase() === 'm' &&
                document.activeElement?.tagName !== 'INPUT' &&
                document.activeElement?.tagName !== 'TEXTAREA' &&
                !document.activeElement?.hasAttribute('contenteditable')) {

                e.preventDefault();
                const editor = document.querySelector('#portal-comment-editor .jodit-wysiwyg') as HTMLElement;
                if (editor) {
                    editor.focus();
                } else {
                    document.getElementById('portal-comment-editor')?.scrollIntoView({ behavior: 'smooth' });
                }
            }
        };

        window.addEventListener('keydown', handleGlobalKeyDown);
        return () => window.removeEventListener('keydown', handleGlobalKeyDown);
    }, []);

    useEffect(() => {
        if (!socket || !taskId) return;

        const onTaskUpdated = (data: any) => {
            if (data.id === taskId) fetchTaskDetails();
        };
        const onCommentAdded = (data: any) => {
            if (data.taskId === taskId) fetchComments();
        };

        socket.on('TASK_UPDATED', onTaskUpdated);
        socket.on('COMMENT_ADDED', onCommentAdded);

        return () => {
            socket.off('TASK_UPDATED', onTaskUpdated);
            socket.off('COMMENT_ADDED', onCommentAdded);
        };
    }, [socket, taskId]);

    const handleReviewAction = async (action: 'approve' | 'reject') => {
        if (action === 'reject' && !isRejecting) {
            setIsRejecting(true);
            return;
        }

        try {
            await api.put(`/portal/tasks/${taskId}/status`, {
                action,
                reason: action === 'reject' ? rejectionReason : undefined
            });
            toast.success(action === 'approve' ? 'Task approved' : 'Changes requested');
            setIsRejecting(false);
            setRejectionReason('');
            fetchTaskDetails();
            fetchComments();
            fetchHistory();
            onUpdate();
        } catch (error) {
            toast.error('Action failed');
        }
    };

    const postComment = async () => {
        if (!newComment.trim()) return;
        try {
            await api.post(`/portal/tasks/${taskId}/comments`, {
                content: newComment,
                parentId: replyTo?.parentId || replyTo?.id || null
            });
            setNewComment('');
            setReplyTo(null);
            fetchComments();
            toast.success('Comment posted');
        } catch (error) {
            toast.error('Failed to post comment');
        }
    };

    const handleDeleteAttachment = async (docId: string) => {
        const ok = await confirm({
            title: 'Delete attachment',
            message: 'Are you sure you want to delete this attachment?',
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        try {
            await api.delete(`/portal/documents/${docId}`);
            toast.success('Attachment deleted');
            fetchTaskDetails();
        } catch (error) {
            toast.error('Failed to delete attachment');
        }
    };

    const handleUpdateTask = async () => {
        try {
            const updateData: any = {};
            if (isEditingTitle) updateData.title = editedTitle;
            if (isEditingDesc) updateData.description = editedDesc;

            await api.put(`/portal/tasks/${taskId}`, updateData);
            toast.success('Task updated successfully');
            setIsEditingTitle(false);
            setIsEditingDesc(false);
            fetchTaskDetails();
            onUpdate();
        } catch (error) {
            toast.error('Failed to update task');
        }
    };

    const handleUploadExistingAttachments = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const files = e.target.files;
        if (!files || files.length === 0) return;

        setIsUploadingDoc(true);
        const formData = new FormData();
        for (let i = 0; i < files.length; i++) {
            formData.append('files', files[i]);
        }

        try {
            await api.post(`/portal/tasks/${taskId}/documents`, formData, {
                headers: {
                    'Content-Type': 'multipart/form-data',
                },
            });
            toast.success('Files uploaded successfully');
            fetchTaskDetails(); // Refresh task details to show new attachments
        } catch (error) {
            console.error('Error uploading files:', error);
            toast.error('Failed to upload files');
        } finally {
            setIsUploadingDoc(false);
            e.target.value = ''; // Clear the input field
        }
    };

    const handleStatusChange = async (nextStatus: string) => {
        if (!task || !canManageTasks || nextStatus === task.status) return;
        setUpdatingStatus(true);
        try {
            const res = await api.put(`/portal/tasks/${taskId}`, { status: nextStatus });
            setTask((prev: any) => (prev ? { ...prev, status: res.data?.status || nextStatus } : prev));
            toast.success('Status updated');
            fetchHistory();
            onUpdate();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to update status');
        } finally {
            setUpdatingStatus(false);
        }
    };

    const handleDownloadAttachment = async (doc: any) => {
        try {
            const res = await api.get(`/portal/documents/${doc.id}/download`, {
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([res.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', doc.name);
            document.body.appendChild(link);
            link.click();
            link.parentNode?.removeChild(link);
            setTimeout(() => window.URL.revokeObjectURL(url), 1000);
        } catch {
            toast.error('Failed to download file');
        }
    };

    const fetchTaskDetails = async () => {
        try {
            const res = await api.get(`/portal/tasks/${taskId}`);
            setTask(res.data);
        } catch (error) {
            console.error(error);
        } finally {
            setIsLoading(false);
        }
    };

    // ... (keep other fetch functions) ...

    if (isLoading && !task) {
        return (
            <Portal>
                <Dialog isOpen={true} onClose={onClose} title="Task Details" maxWidth="md">
                    <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
                        <Loader2 size={24} className="animate-spin text-primary-600" />
                        <p className="text-xs font-medium">Loading task details...</p>
                    </div>
                </Dialog>
            </Portal>
        );
    }

    if (!task) {
        return (
            <Portal>
                <Dialog isOpen={true} onClose={onClose} title="Task Details" maxWidth="md">
                    <div className="py-12 text-center space-y-3">
                        <p className="text-sm font-medium text-slate-700">Unable to load task details.</p>
                        <button type="button" onClick={onClose} className="btn-secondary px-4 py-2 text-xs">Close</button>
                    </div>
                </Dialog>
            </Portal>
        );
    }

    const currentStatusMeta = projectStatuses.find((s) => s.key === task?.status);
    const isTodoEditable = currentStatusMeta
        ? ['todo', 'backlog'].includes(currentStatusMeta.category)
        : ['todo', 'backlog'].includes((task?.status || '').toLowerCase());
    const isReviewStage = currentStatusMeta
        ? currentStatusMeta.category === 'review'
        : task?.status === 'review';
    const isDoneStage = currentStatusMeta
        ? currentStatusMeta.category === 'done'
        : task?.status === 'done';
    const isBlockedStage = currentStatusMeta
        ? currentStatusMeta.category === 'blocked'
        : ['blocked', 'on-hold', 'on_hold'].includes((task?.status || '').toLowerCase());
    const isCancelledStage = currentStatusMeta
        ? currentStatusMeta.category === 'cancelled'
        : ['cancelled', 'canceled'].includes((task?.status || '').toLowerCase());
    const isInProgressStage = currentStatusMeta
        ? currentStatusMeta.category === 'in_progress'
        : task?.status === 'in-progress';
    const statusBadgeLabel =
        currentStatusMeta?.label ||
        (task?.status || 'todo').replace(/[_-]+/g, ' ').replace(/\b\w/g, (c: string) => c.toUpperCase());
    const toggleChecklist = async (itemId: string, current: boolean) => {
        if (!canManageTasks) return;
        setTogglingItemId(itemId);
        try {
            await api.put(`/portal/tasks/${task.id}/checklist/${itemId}`, { isDone: !current });
            setTask((prev: any) => ({
                ...prev,
                checklist: (prev?.checklist || []).map((it: any) => it.id === itemId ? { ...it, isDone: !current } : it),
            }));
        } catch {
            toast.error('Failed to update checklist item');
        } finally {
            setTogglingItemId(null);
        }
    };

    return (
        <Portal>
            <Dialog isOpen={true} onClose={onClose} title="Task Details" maxWidth="6xl">
                <div className="flex flex-col md:flex-row md:h-[72vh] md:overflow-hidden">

                    {/* Left: Content */}
                    <div className="flex-1 flex flex-col md:h-full md:overflow-hidden bg-white min-w-0">

                        <div className="flex-1 overflow-visible md:overflow-y-auto p-4 sm:p-6 md:p-8 relative custom-scrollbar">

                            {/* Header */}
                            <div className="mb-6">
                                <div className="flex flex-wrap items-center gap-2 mb-3">
                                    {canManageTasks && projectStatuses.length > 0 ? (
                                        <div className="w-44">
                                            <CustomSelect
                                                searchable={false}
                                                disabled={updatingStatus}
                                                ariaLabel="Task workflow status"
                                                value={task?.status || ''}
                                                onChange={handleStatusChange}
                                                options={projectStatuses.map((s) => ({
                                                    label: s.label,
                                                    value: s.key,
                                                }))}
                                            />
                                        </div>
                                    ) : (
                                        <span className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-md text-xs font-medium border ${
                                            isDoneStage
                                                ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                                                : isBlockedStage
                                                    ? 'bg-rose-50 text-rose-700 border-rose-200'
                                                    : isInProgressStage
                                                        ? 'bg-blue-50 text-blue-700 border-blue-200'
                                                        : isReviewStage
                                                            ? 'bg-amber-50 text-amber-700 border-amber-200'
                                                            : isCancelledStage
                                                                ? 'bg-slate-100 text-slate-500 border-slate-200'
                                                                : 'bg-slate-50 text-slate-600 border-slate-200'
                                        }`}>
                                            {currentStatusMeta?.color && (
                                                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: currentStatusMeta.color }} aria-hidden="true" />
                                            )}
                                            {statusBadgeLabel}
                                        </span>
                                    )}
                                    <span className={`px-2 py-0.5 rounded-md text-xs font-medium capitalize border ${task?.priority === 'urgent' ? 'bg-rose-50 text-rose-700 border-rose-200' :
                                        task?.priority === 'high' ? 'bg-orange-50 text-orange-700 border-orange-200' :
                                            'bg-slate-50 text-slate-600 border-slate-200'
                                        }`}>
                                        {task?.priority || 'medium'} priority
                                    </span>
                                    <span className="text-xs font-mono text-slate-400 ml-auto">
                                        #{task?.id?.split('-')[0].toUpperCase()}
                                    </span>
                                </div>
                                {isEditingTitle ? (
                                    <div className="flex gap-2">
                                        <input
                                            value={editedTitle}
                                            onChange={(e) => setEditedTitle(e.target.value)}
                                            className="ent-input text-base font-semibold flex-1"
                                        />
                                        <button type="button" onClick={handleUpdateTask} className="p-2 bg-[#e6f7ee] text-[#15803d] rounded-lg hover:bg-emerald-100 transition-colors" aria-label="Save title">
                                            <Check size={18} />
                                        </button>
                                        <button type="button" onClick={() => setIsEditingTitle(false)} className="p-2 bg-white border border-slate-900/[0.08] text-slate-500 rounded-lg hover:bg-slate-100 transition-colors" aria-label="Cancel editing title">
                                            <X size={18} />
                                        </button>
                                    </div>
                                ) : (
                                    <div className="flex items-start justify-between gap-4 group">
                                        <h2 className="text-base sm:text-lg font-semibold text-slate-900 leading-snug break-words">
                                            {task?.title}
                                        </h2>
                                        {isTodoEditable && canManageTasks && (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setEditedTitle(task.title);
                                                    setEditedDesc(task.description);
                                                    setIsEditingTitle(true);
                                                }}
                                                aria-label="Edit title"
                                                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-all shrink-0"
                                            >
                                                <Edit2 size={15} />
                                            </button>
                                        )}
                                    </div>
                                )}
                                <div className="flex flex-wrap items-center gap-3 mt-3 text-xs text-slate-500">
                                    <span className="flex items-center gap-1.5">
                                        <Clock size={12} className="text-slate-400" />
                                        Created {formatDate(task?.createdAt)}
                                    </span>
                                    {task?.assignee?.firstName && (
                                        <div className="flex items-center gap-1.5 bg-white/80 px-2 py-0.5 rounded-[6px] border border-slate-900/[0.08]">
                                            <User size={12} className="text-slate-400" />
                                            <span className="font-medium text-slate-700">Assigned to {task.assignee.firstName}</span>
                                        </div>
                                    )}
                                    {Array.isArray(task?.clientAssignees) && task.clientAssignees.length > 0 && (
                                        <div className="flex flex-wrap items-center gap-1.5">
                                            {task.clientAssignees.map((ca: any) => (
                                                <span
                                                    key={ca.clientTeamMemberId}
                                                    className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[6px] bg-indigo-50 text-indigo-700 border border-indigo-200/80 text-[11px] font-medium"
                                                >
                                                    <User size={11} aria-hidden="true" />
                                                    {ca.clientTeamMember?.name || 'Client Member'}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* Description */}
                            <div className="mb-8 group">
                                <div className="flex items-center justify-between mb-2">
                                    <h4 className="text-xs font-semibold text-slate-600">Description</h4>
                                    {!isEditingDesc && isTodoEditable && canManageTasks && (
                                        <button
                                            type="button"
                                            onClick={() => {
                                                setEditedTitle(task.title);
                                                setEditedDesc(task.description);
                                                setIsEditingDesc(true);
                                            }}
                                            className="p-1 text-slate-500 hover:text-primary-600 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 sm:focus-within:opacity-100 transition-all flex items-center gap-1 text-xs font-medium"
                                        >
                                            <Edit2 size={12} /> Edit
                                        </button>
                                    )}
                                </div>
                                {isEditingDesc ? (
                                    <div className="space-y-3">
                                        <div className="border border-slate-200 rounded-md overflow-hidden">
                                            <RichTextEditor
                                                value={editedDesc}
                                                onChange={setEditedDesc}
                                            />
                                        </div>
                                        <div className="flex justify-end gap-2">
                                            <button type="button" onClick={() => setIsEditingDesc(false)} className="btn-secondary px-3 py-1.5 text-xs">
                                                Cancel
                                            </button>
                                            <button type="button" onClick={handleUpdateTask} className="btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5">
                                                <Check size={14} /> Save Changes
                                            </button>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="prose prose-sm max-w-none text-slate-700" dangerouslySetInnerHTML={{ __html: sanitizeHtml(task?.description) }} />
                                )}
                            </div>

                            {/* Checklist */}
                            {Array.isArray(task?.checklist) && task.checklist.length > 0 && (
                                <div className="mb-8">
                                    <h4 className="text-xs font-semibold text-slate-600 mb-2">
                                        Checklist ({task.checklist.filter((it: any) => it.isDone).length}/{task.checklist.length})
                                    </h4>
                                    <ul className="space-y-1.5">
                                        {task.checklist.map((item: any) => (
                                            <li key={item.id} className="flex items-center gap-2.5 px-3 py-2 rounded-lg border border-slate-100 bg-slate-50/50">
                                                <input
                                                    type="checkbox"
                                                    checked={Boolean(item.isDone)}
                                                    disabled={!canManageTasks || togglingItemId === item.id}
                                                    onChange={() => toggleChecklist(item.id, Boolean(item.isDone))}
                                                    className="rounded border-slate-300 text-primary-600 focus:ring-primary-500"
                                                />
                                                <span className={`text-xs ${item.isDone ? 'line-through text-slate-400' : 'text-slate-800'}`}>
                                                    {item.title}
                                                </span>
                                            </li>
                                        ))}
                                    </ul>
                                </div>
                            )}

                            {/* Attachments (single deduplicated section) */}
                            <div className="mb-8">
                                <h4 className="text-xs font-semibold text-slate-600 mb-2.5 flex items-center gap-1.5">
                                    <Paperclip size={13} /> Attachments
                                </h4>
                                <div className="flex gap-3 flex-wrap items-center">
                                    {(!task?.documents || task.documents.length === 0) && (
                                        <p className="text-xs text-slate-400">No attachments yet.</p>
                                    )}
                                    {(task?.documents || []).map((doc: any) => (
                                        <div key={doc.id} className="relative group/doc flex items-center gap-1 bg-white/80 border border-slate-900/[0.08] rounded-xl px-2.5 py-2 hover:border-slate-300 transition-colors max-w-full">
                                            <button
                                                type="button"
                                                onClick={() => setPreviewAttachment(doc)}
                                                className="flex items-center gap-2.5 min-w-[140px] max-w-[240px] text-left"
                                                title={`Open ${doc.name}`}
                                            >
                                                <div className="w-8 h-8 rounded-lg bg-white border border-slate-900/[0.08] flex items-center justify-center text-slate-500 shrink-0">
                                                    <Paperclip size={14} />
                                                </div>
                                                <div className="overflow-hidden min-w-0">
                                                    <p className="text-xs font-medium text-slate-700 truncate">{doc.name}</p>
                                                    <p className="text-[11px] text-slate-400">{Math.round((doc.fileSize || 0) / 1024)} KB</p>
                                                </div>
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => setPreviewAttachment(doc)}
                                                aria-label={`Open ${doc.name}`}
                                                title="Open preview"
                                                className="p-1.5 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors shrink-0"
                                            >
                                                <Eye size={13} />
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDownloadAttachment(doc)}
                                                aria-label={`Download ${doc.name}`}
                                                title="Download"
                                                className="p-1.5 rounded-lg text-slate-500 hover:text-primary-700 hover:bg-slate-100 transition-colors shrink-0"
                                            >
                                                <Download size={13} />
                                            </button>
                                            {isTodoEditable && canManageTasks && (
                                                <button
                                                    type="button"
                                                    onClick={(e) => {
                                                        e.stopPropagation();
                                                        handleDeleteAttachment(doc.id);
                                                    }}
                                                    aria-label={`Delete ${doc.name}`}
                                                    className="absolute -top-2 -right-2 w-6 h-6 bg-[#fdecec] text-[#be123c] border border-white rounded-md flex items-center justify-center opacity-100 sm:opacity-0 sm:group-hover/doc:opacity-100 hover:bg-rose-100 transition-opacity shadow-sm z-10"
                                                >
                                                    <Trash2 size={12} />
                                                </button>
                                            )}
                                        </div>
                                    ))}

                                    {isTodoEditable && canUpload && (
                                        <div className="relative flex items-center gap-2 px-3 py-2 bg-white/60 border border-dashed border-slate-900/[0.14] rounded-xl hover:border-slate-400 hover:bg-white cursor-pointer overflow-hidden group transition-colors">
                                            <input
                                                type="file"
                                                multiple
                                                disabled={isUploadingDoc}
                                                onChange={handleUploadExistingAttachments}
                                                aria-label="Upload task attachments"
                                                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer disabled:cursor-not-allowed"
                                            />
                                            <div className="w-6 h-6 rounded-lg bg-white border border-slate-900/[0.08] flex items-center justify-center text-slate-500">
                                                {isUploadingDoc ? <Loader2 size={12} className="animate-spin" /> : <Plus size={12} />}
                                            </div>
                                            <span className="text-xs font-medium text-slate-600">
                                                {isUploadingDoc ? 'Uploading...' : 'Add files'}
                                            </span>
                                        </div>
                                    )}
                                </div>
                            </div>

                            {/* COMMENTS SECTION */}
                            <div className="mt-8 border-t border-slate-900/[0.06] pt-6">
                                <h4 className="text-xs font-semibold text-slate-800 mb-5 flex items-center gap-2">
                                    <MessageSquare size={14} className="text-slate-400" />
                                    Activity & Discussion
                                </h4>

                                <div className="space-y-5 mb-6">
                                    {comments.length === 0 && (
                                        <div className="text-center py-6 bg-white/50 rounded-xl border border-slate-900/[0.12] border-dashed">
                                            <p className="text-xs font-medium text-slate-500">No comments yet — start the conversation below.</p>
                                        </div>
                                    )}
                                    {comments.map((comment: any) => (
                                        <CommentItem
                                            key={comment.id}
                                            comment={comment}
                                            onReply={(c) => {
                                                setReplyTo(c);
                                                document.getElementById('portal-comment-editor')?.scrollIntoView({ behavior: 'smooth' });
                                            }}
                                        />
                                    ))}
                                </div>

                                {canComment && (
                                    <div id="portal-comment-editor" className="bg-white border border-slate-900/[0.08] rounded-xl overflow-hidden shadow-sm focus-within:ring-2 focus-within:ring-slate-900/10 focus-within:border-slate-400">
                                        {replyTo && (
                                            <div className="bg-slate-50 px-4 py-2 border-b border-slate-200/70 flex items-center justify-between">
                                                <span className="text-xs font-medium text-slate-700 flex items-center gap-1.5">
                                                    <Send size={11} className="rotate-180" /> Replying to {replyTo.user ? `${replyTo.user.firstName}` : replyTo.clientMember?.name || replyTo.client?.name || 'comment'}
                                                </span>
                                                <button
                                                    type="button"
                                                    onClick={() => setReplyTo(null)}
                                                    aria-label="Cancel reply"
                                                    className="text-slate-400 hover:text-slate-700"
                                                >
                                                    <X size={13} />
                                                </button>
                                            </div>
                                        )}
                                        <RichTextEditor
                                            value={newComment}
                                            onChange={setNewComment}
                                            onPost={postComment}
                                            compact
                                            showPostButton={false}
                                            placeholder={replyTo ? 'Write your reply...' : 'Write a comment...'}
                                            className="border-none shadow-none rounded-none"
                                        />
                                        <div className="bg-white/70 px-3.5 py-2 flex flex-wrap justify-between items-center gap-2 border-t border-slate-900/[0.06]">
                                            <span className="text-[11px] text-[#64748b]">Visible to your project team · Ctrl+Enter to send</span>
                                            <button
                                                type="button"
                                                onClick={postComment}
                                                disabled={isPortalCommentEmpty(newComment)}
                                                className="btn-primary !py-1.5 !px-3.5 text-xs disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap"
                                            >
                                                <Send size={12} /> {replyTo ? 'Post reply' : 'Comment'}
                                            </button>
                                        </div>
                                    </div>
                                )}
                            </div>

                        </div>

                        {/* Review Action Bar */}
                        {isReviewStage && canManageTasks && (
                            <div className="p-4 bg-[#fff9eb] border-t border-[#f59e0b]/25 z-20">
                                <div className="flex flex-col gap-3">
                                    {!isRejecting ? (
                                        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                            <div>
                                                <h4 className="text-xs font-semibold text-amber-900">Ready for Review</h4>
                                                <p className="text-xs text-amber-800/80">Review the work and approve or request changes.</p>
                                            </div>
                                            <div className="flex flex-col sm:flex-row gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => handleReviewAction('reject')}
                                                    className="w-full sm:w-auto px-4 py-2 bg-white text-[#be123c] border border-[#be123c]/20 rounded-lg text-xs font-medium hover:bg-[#fdecec] transition-colors"
                                                >
                                                    Request Changes
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleReviewAction('approve')}
                                                    className="w-full sm:w-auto px-4 py-2 bg-[#16a34a] text-white rounded-lg text-xs font-medium hover:bg-[#15803d] transition-colors flex items-center justify-center gap-1.5"
                                                >
                                                    <CheckCircle2 size={14} /> Approve
                                                </button>
                                            </div>
                                        </div>
                                    ) : (
                                        <div className="space-y-3">
                                            <div className="flex justify-between items-center">
                                                <h4 className="text-xs font-semibold text-[#be123c]">Request Changes</h4>
                                                <button type="button" onClick={() => setIsRejecting(false)} className="text-xs font-medium text-[#64748b] hover:text-[#0f172a]">Cancel</button>
                                            </div>
                                            <textarea
                                                value={rejectionReason}
                                                onChange={(e) => setRejectionReason(e.target.value)}
                                                placeholder="Describe what needs to be fixed..."
                                                className="ent-textarea w-full min-h-[80px] text-xs bg-white"
                                                autoFocus
                                            />
                                            <div className="flex justify-end">
                                                <button
                                                    type="button"
                                                    onClick={() => handleReviewAction('reject')}
                                                    className="px-4 py-2 bg-[#be123c] text-white rounded-lg text-xs font-medium hover:bg-[#9f1239] transition-colors"
                                                >
                                                    Submit Request
                                                </button>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Right: History (no duplicate close X button — Dialog provides it) */}
                    <div className="w-full md:w-72 bg-white/65 border-t md:border-t-0 md:border-l border-slate-900/[0.08] flex flex-col md:h-full shrink-0">
                        <div className="h-12 border-b border-slate-900/[0.06] flex items-center px-4 bg-white/80">
                            <span className="text-xs font-semibold text-slate-700">Activity History</span>
                        </div>

                        <div className="flex-1 overflow-visible md:overflow-y-auto p-4 space-y-4 custom-scrollbar">
                            {history.length === 0 && (
                                <div className="text-center py-8 opacity-60">
                                    <Clock size={22} className="mx-auto mb-2 text-slate-300" />
                                    <p className="text-xs text-slate-500">No history yet</p>
                                </div>
                            )}
                            {history.map((item: any) => (
                                <div key={item.id} className="flex gap-3 items-start relative pl-4 border-l border-slate-200 pb-1 last:pb-0 last:border-0">
                                    <div className="absolute -left-[5px] top-1.5 w-2.5 h-2.5 rounded-full bg-slate-300 border-2 border-slate-50" />
                                    <div className="flex-1 min-w-0">
                                        <p className="text-xs text-slate-600 leading-relaxed">
                                            <span className="font-semibold text-slate-900">
                                                {item.user?.firstName || item.clientMember?.name || item.client?.name || 'System'}
                                            </span>
                                            {' '}changed{' '}
                                            <span className="font-semibold text-slate-800">{item.field}</span>
                                        </p>
                                        <div className="flex items-center gap-1.5 mt-1 text-[11px] flex-wrap">
                                            <span className="bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded border border-rose-200 line-through max-w-[100px] truncate">
                                                {item.oldValue || 'Empty'}
                                            </span>
                                            <span className="text-slate-400">→</span>
                                            <span className="bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded border border-emerald-200 font-medium max-w-[100px] truncate">
                                                {item.newValue}
                                            </span>
                                        </div>
                                        <span className="text-[11px] text-slate-400 mt-1 block">
                                            {formatDistanceToNow(new Date(item.createdAt), { addSuffix: true })}
                                        </span>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                </div>
            </Dialog>
            <PortalDocumentPreviewDialog
                doc={previewAttachment}
                isOpen={Boolean(previewAttachment)}
                onClose={() => setPreviewAttachment(null)}
            />
        </Portal>
    );
}
