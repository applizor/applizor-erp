'use client';

/**
 * Comments thread for one task (extracted from the old TaskDetailModal so the
 * task drawer and any other task surface share the exact same behaviour).
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Eye, Lock, MessageSquare, Reply, Send, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/hooks/useToast';
import { useSocket } from '@/context/SocketContext';
import CommentItem from '@/components/tasks/CommentItem';
import type { MentionUser } from '@/components/ui/RichTextEditor';
import { tasksApi, type TaskComment } from '@/lib/api/tasks';

// Heavy editor — lazy-loaded client-side.
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
    ssr: false,
    loading: () => <div className="h-24 w-full animate-pulse rounded-md bg-slate-100" />,
});

/** True when Lexical HTML contains only empty tags, `<br>`, or whitespace. */
export function isRichTextEmpty(html: string): boolean {
    if (!html) return true;
    const text = html
        .replace(/<[^>]*>/g, ' ')
        .replace(/&nbsp;/gi, ' ')
        .replace(/\u200B/g, '')
        .trim();
    return text.length === 0;
}

function getCommentAuthorLabel(comment: TaskComment | null | undefined): string {
    if (!comment) return 'someone';
    if (comment.user?.firstName) {
        return `${comment.user.firstName} ${comment.user.lastName || ''}`.trim();
    }
    const clientMember = comment.clientMember as { name?: string } | null | undefined;
    if (clientMember?.name) return clientMember.name;
    if (comment.client?.name) return comment.client.name;
    return 'someone';
}

interface TaskCommentsPanelProps {
    taskId: string;
    onCountChange?: (count: number) => void;
    /** Optional `@` mention candidates (staff users with userId). */
    mentionUsers?: MentionUser[];
    /** False on internal projects without a client — hides the Client visible toggle. */
    allowClientVisibility?: boolean;
}

export function TaskCommentsPanel({
    taskId,
    onCountChange,
    mentionUsers = [],
    allowClientVisibility = true,
}: TaskCommentsPanelProps) {
    const { user } = useAuth();
    const toast = useToast();
    const { socket } = useSocket();
    const [comments, setComments] = useState<TaskComment[]>([]);
    const [loading, setLoading] = useState(true);
    const [newComment, setNewComment] = useState('');
    const [replyTo, setReplyTo] = useState<TaskComment | null>(null);
    const [isInternalComment, setIsInternalComment] = useState(true);
    const [isPosting, setIsPosting] = useState(false);
    const countRef = useRef(onCountChange);
    countRef.current = onCountChange;

    const totalCount = useMemo(
        () => comments.reduce((sum, c) => sum + 1 + (Array.isArray(c.replies) ? c.replies.length : 0), 0),
        [comments]
    );

    // Client members can only be mentioned on client-visible comments — on an
    // internal comment they would never see it, so keep them out of the picker.
    const visibleMentionUsers = useMemo(
        () => (isInternalComment ? mentionUsers.filter((u) => u.type !== 'client') : mentionUsers),
        [mentionUsers, isInternalComment]
    );

    const fetchComments = useCallback(async () => {
        try {
            setComments(await tasksApi.comments(taskId));
        } catch {
            // A failed comment load must not break the drawer.
        } finally {
            setLoading(false);
        }
    }, [taskId]);

    useEffect(() => {
        setComments([]);
        setLoading(true);
        setReplyTo(null);
        setNewComment('');
        if (taskId) void fetchComments();
    }, [taskId, fetchComments]);

    useEffect(() => {
        if (!loading) {
            countRef.current?.(totalCount);
        }
    }, [loading, totalCount]);

    // When a project has no client (internal project), force new non-reply comments internal.
    useEffect(() => {
        if (!allowClientVisibility && !replyTo) {
            setIsInternalComment(true);
        }
    }, [allowClientVisibility, replyTo]);

    // Reply target decides the default visibility: client thread → visible to client.
    useEffect(() => {
        if (!replyTo) return;
        const isClientThread = Boolean(replyTo.clientId || replyTo.clientMemberId || replyTo.clientMember);
        setIsInternalComment(allowClientVisibility ? !isClientThread : true);
    }, [replyTo, allowClientVisibility]);

    useEffect(() => {
        if (!socket) return;
        const handleCommentAdded = (data: { taskId?: string }) => {
            if (data?.taskId === taskId) void fetchComments();
        };
        const handleCommentDeleted = (data: { taskId?: string }) => {
            if (data?.taskId === taskId) void fetchComments();
        };
        socket.on('COMMENT_ADDED', handleCommentAdded);
        socket.on('COMMENT_DELETED', handleCommentDeleted);
        return () => {
            socket.off('COMMENT_ADDED', handleCommentAdded);
            socket.off('COMMENT_DELETED', handleCommentDeleted);
        };
    }, [socket, taskId, fetchComments]);

    const isEmpty = isRichTextEmpty(newComment);

    const postComment = useCallback(async () => {
        if (isRichTextEmpty(newComment) || isPosting) return;
        setIsPosting(true);
        try {
            await tasksApi.addComment(taskId, {
                content: newComment,
                parentId: replyTo?.parentId || replyTo?.id || null,
                isInternal: isInternalComment,
            });
            setNewComment('');
            setReplyTo(null);
            await fetchComments();
            toast.success(replyTo ? 'Reply posted' : 'Comment posted');
        } catch {
            toast.error('Failed to post comment');
        } finally {
            setIsPosting(false);
        }
    }, [newComment, isPosting, taskId, replyTo, isInternalComment, fetchComments, toast]);

    const handleDeleteComment = useCallback(async (commentId: string) => {
        try {
            await tasksApi.deleteComment(taskId, commentId);
            toast.success('Comment deleted');
            await fetchComments();
        } catch {
            toast.error('Failed to delete comment');
        }
    }, [taskId, fetchComments, toast]);

    return (
        <div>
            <div className="mb-5">
                {loading && (
                    <div className="space-y-3" aria-busy="true" aria-label="Loading comments">
                        <div className="h-14 w-full shimmer rounded-lg" />
                        <div className="h-14 w-5/6 shimmer rounded-lg" />
                    </div>
                )}
                {!loading && comments.length === 0 && (
                    <div className="text-center py-6 px-4 rounded-xl border border-dashed border-slate-900/[0.14] bg-white/50 text-slate-400">
                        <MessageSquare size={20} className="mx-auto mb-1.5 text-slate-300" aria-hidden="true" />
                        <p className="text-xs font-medium text-slate-600">No comments yet</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                            {mentionUsers.length > 0 ? 'Start the conversation or type @ to mention a teammate.' : 'Start the conversation below.'}
                        </p>
                    </div>
                )}
                {!loading && comments.length > 0 && (
                    <div className="space-y-3">
                        {comments.map((comment) => (
                            <CommentItem
                                key={comment.id}
                                comment={comment}
                                onReply={(c) => {
                                    setReplyTo(c);
                                    document.getElementById('comment-editor-section')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                }}
                                onDelete={handleDeleteComment}
                                currentUserId={user?.id}
                            />
                        ))}
                    </div>
                )}
            </div>

            <div
                id="comment-editor-section"
                className={`rounded-xl border overflow-hidden bg-white/[0.94] transition-colors shadow-[var(--shadow-sm)] ${
                    isInternalComment
                        ? 'border-white focus-within:ring-2 focus-within:ring-slate-900/15'
                        : 'border-amber-200 focus-within:ring-2 focus-within:ring-amber-200/60'
                }`}
            >
                {replyTo && (
                    <div className="bg-white/75 px-3.5 py-2 border-b border-slate-900/[0.06] flex items-center justify-between gap-2">
                        <span className="text-xs text-[#475569] flex items-center gap-1.5 min-w-0 truncate">
                            <Reply size={12} className="text-[#111827] shrink-0" aria-hidden="true" />
                            Replying to{' '}
                            <span className="font-semibold text-[#0f172a] truncate">
                                {getCommentAuthorLabel(replyTo)}
                            </span>
                        </span>
                        <button
                            type="button"
                            onClick={() => setReplyTo(null)}
                            aria-label="Cancel reply"
                            className="text-slate-400 hover:text-slate-700 p-0.5 rounded hover:bg-slate-200/60 shrink-0"
                        >
                            <X size={13} aria-hidden="true" />
                        </button>
                    </div>
                )}

                <RichTextEditor
                    value={newComment}
                    onChange={setNewComment}
                    onPost={postComment}
                    compact
                    showPostButton={false}
                    mentionUsers={visibleMentionUsers}
                    placeholder={
                        replyTo
                            ? `Reply to ${getCommentAuthorLabel(replyTo)}...`
                            : visibleMentionUsers.length > 0
                                ? 'Write a comment... Type @ to mention'
                                : 'Write a comment...'
                    }
                    className="border-none shadow-none rounded-none"
                />

                <div className={`px-3.5 py-2.5 border-t flex flex-wrap items-center justify-between gap-2 ${isInternalComment ? 'bg-[#f8fafc] border-slate-900/[0.06]' : 'bg-[#fff2e5]/70 border-amber-200/60'}`}>
                    <div className="flex items-center gap-2">
                        {allowClientVisibility ? (
                            <div className="ent-seg-tabs" role="group" aria-label="Comment visibility">
                                <button
                                    type="button"
                                    onClick={() => setIsInternalComment(true)}
                                    aria-pressed={isInternalComment}
                                    data-active={isInternalComment}
                                    className={`ent-seg-tab h-6 px-2.5 inline-flex items-center gap-1 text-[11px] ${
                                        isInternalComment ? '!bg-[#111827] !text-white' : ''
                                    }`}
                                >
                                    <Lock size={10.5} aria-hidden="true" /> Internal
                                </button>
                                <button
                                    type="button"
                                    onClick={() => setIsInternalComment(false)}
                                    aria-pressed={!isInternalComment}
                                    data-active={!isInternalComment}
                                    className={`ent-seg-tab h-6 px-2.5 inline-flex items-center gap-1 text-[11px] ${
                                        !isInternalComment ? '!bg-[#c2410c] !text-white' : ''
                                    }`}
                                >
                                    <Eye size={10.5} aria-hidden="true" /> Client visible
                                </button>
                            </div>
                        ) : (
                            <span className="ent-badge ent-badge-neutral inline-flex items-center gap-1">
                                <Lock size={10} aria-hidden="true" /> Internal only
                            </span>
                        )}
                        <span className="hidden sm:inline text-[11px] text-[#64748b]">
                            Ctrl+Enter to send
                        </span>
                    </div>

                    <button
                        type="button"
                        onClick={postComment}
                        disabled={isEmpty || isPosting}
                        className={`h-8 px-4 rounded-lg text-white text-[12px] font-medium disabled:opacity-40 disabled:cursor-not-allowed transition-colors inline-flex items-center gap-1.5 ${
                            isInternalComment
                                ? 'bg-[#111827] hover:bg-[#1f2937] shadow-[0_4px_12px_-3px_rgba(17,24,39,0.4)]'
                                : 'bg-[#c2410c] hover:bg-[#9a3412]'
                        }`}
                    >
                        <Send size={12} aria-hidden="true" /> {isPosting ? 'Sending…' : replyTo ? 'Reply' : 'Comment'}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default TaskCommentsPanel;
