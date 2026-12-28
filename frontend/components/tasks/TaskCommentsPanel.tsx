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
}

export function TaskCommentsPanel({ taskId, onCountChange, mentionUsers = [] }: TaskCommentsPanelProps) {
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
        countRef.current?.(totalCount);
    }, [totalCount]);

    // Reply target decides the default visibility: client thread → visible to client.
    useEffect(() => {
        if (!replyTo) return;
        const isClientThread = Boolean(replyTo.clientId || replyTo.clientMemberId || replyTo.clientMember);
        setIsInternalComment(!isClientThread);
    }, [replyTo]);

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
                    <div className="text-center py-6 px-4 rounded-lg border border-dashed border-slate-200 bg-slate-50/40 text-slate-400">
                        <MessageSquare size={20} className="mx-auto mb-1.5 text-slate-300" aria-hidden="true" />
                        <p className="text-xs font-medium text-slate-500">No comments yet</p>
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
                className={`border rounded-lg overflow-hidden bg-white transition-colors ${
                    isInternalComment
                        ? 'border-slate-200 focus-within:border-primary-400 focus-within:ring-2 focus-within:ring-primary-100'
                        : 'border-amber-300 focus-within:border-amber-400 focus-within:ring-2 focus-within:ring-amber-100'
                }`}
            >
                {replyTo && (
                    <div className="bg-slate-50 px-3.5 py-2 border-b border-slate-100 flex items-center justify-between gap-2">
                        <span className="text-xs text-slate-600 flex items-center gap-1.5 min-w-0 truncate">
                            <Reply size={12} className="text-primary-600 shrink-0" aria-hidden="true" />
                            Replying to{' '}
                            <span className="font-semibold text-slate-900 truncate">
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
                    mentionUsers={mentionUsers}
                    placeholder={
                        replyTo
                            ? `Reply to ${getCommentAuthorLabel(replyTo)}...`
                            : mentionUsers.length > 0
                                ? 'Write a comment... Type @ to mention'
                                : 'Write a comment...'
                    }
                    className="border-none shadow-none rounded-none"
                />

                <div className={`px-3 py-2 border-t flex flex-wrap items-center justify-between gap-2 ${isInternalComment ? 'bg-slate-50 border-slate-100' : 'bg-amber-50/70 border-amber-200/70'}`}>
                    <div className="flex items-center gap-2">
                        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" role="group" aria-label="Comment visibility">
                            <button
                                type="button"
                                onClick={() => setIsInternalComment(true)}
                                aria-pressed={isInternalComment}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                                    isInternalComment
                                        ? 'bg-slate-900 text-white'
                                        : 'text-slate-600 hover:text-slate-900'
                                }`}
                            >
                                <Lock size={11} aria-hidden="true" /> Internal
                            </button>
                            <button
                                type="button"
                                onClick={() => setIsInternalComment(false)}
                                aria-pressed={!isInternalComment}
                                className={`inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] font-medium transition-colors ${
                                    !isInternalComment
                                        ? 'bg-amber-500 text-white'
                                        : 'text-slate-600 hover:text-slate-900'
                                }`}
                            >
                                <Eye size={11} aria-hidden="true" /> Client visible
                            </button>
                        </div>
                        <span className="hidden sm:inline text-[11px] text-slate-400">
                            Ctrl+Enter to send
                        </span>
                    </div>

                    <button
                        type="button"
                        onClick={postComment}
                        disabled={isEmpty || isPosting}
                        className={`px-3.5 py-1.5 text-white text-xs font-semibold rounded-md disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5 ${
                            isInternalComment
                                ? 'bg-primary-600 hover:bg-primary-700'
                                : 'bg-amber-600 hover:bg-amber-700'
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
