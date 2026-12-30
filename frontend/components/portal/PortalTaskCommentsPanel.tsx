'use client';

/**
 * Portal comments thread for one task — shared by PortalTaskDetailModal and
 * PortalBoardCommentsDialog so replies, rich text, @mentions, live socket sync,
 * and client-friendly wording behave identically in both places.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { Lock, MessageSquare, Reply, Send, X } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { useSocket } from '@/context/SocketContext';
import CommentItem from '@/components/tasks/CommentItem';
import { isRichTextEmpty } from '@/components/tasks/TaskCommentsPanel';
import type { MentionUser } from '@/components/ui/RichTextEditor';

const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
    ssr: false,
    loading: () => <div className="h-24 w-full animate-pulse rounded-md bg-slate-100" />,
});

function getPortalCommentAuthorLabel(comment: any): string {
    if (!comment) return 'comment';
    if (comment.user?.firstName) {
        return `${comment.user.firstName} ${comment.user.lastName || ''}`.trim();
    }
    if (comment.clientMember?.name) return comment.clientMember.name;
    if (comment.client?.name) return comment.client.name;
    return 'comment';
}

export interface PortalTaskCommentsPanelProps {
    taskId: string;
    canComment?: boolean;
    mentionUsers?: MentionUser[];
    refreshKey?: number;
    onCountChange?: (count: number) => void;
    onCommentPosted?: () => void;
    editorContainerId?: string;
}

export function PortalTaskCommentsPanel({
    taskId,
    canComment = true,
    mentionUsers = [],
    refreshKey = 0,
    onCountChange,
    onCommentPosted,
    editorContainerId = 'portal-comment-editor',
}: PortalTaskCommentsPanelProps) {
    const toast = useToast();
    const { socket } = useSocket();
    const [comments, setComments] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [newComment, setNewComment] = useState('');
    const [replyTo, setReplyTo] = useState<any | null>(null);
    const [isPosting, setIsPosting] = useState(false);

    const countRef = useRef(onCountChange);
    countRef.current = onCountChange;

    const totalCount = useMemo(
        () => comments.reduce((sum, c) => sum + 1 + (Array.isArray(c.replies) ? c.replies.length : 0), 0),
        [comments]
    );

    const fetchComments = useCallback(async () => {
        if (!taskId) return;
        try {
            const res = await api.get(`/portal/tasks/${taskId}/comments`);
            setComments(Array.isArray(res.data) ? res.data : []);
        } catch (error) {
            console.error(error);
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
        if (taskId && refreshKey > 0) void fetchComments();
    }, [taskId, refreshKey, fetchComments]);

    useEffect(() => {
        if (!loading) {
            countRef.current?.(totalCount);
        }
    }, [loading, totalCount]);

    useEffect(() => {
        if (!socket || !taskId) return;
        const onCommentChange = (data: { taskId?: string }) => {
            if (data?.taskId === taskId) void fetchComments();
        };
        socket.on('COMMENT_ADDED', onCommentChange);
        socket.on('COMMENT_DELETED', onCommentChange);
        return () => {
            socket.off('COMMENT_ADDED', onCommentChange);
            socket.off('COMMENT_DELETED', onCommentChange);
        };
    }, [socket, taskId, fetchComments]);

    const isEmpty = isRichTextEmpty(newComment);

    const postComment = useCallback(async () => {
        if (!canComment || isRichTextEmpty(newComment) || isPosting) return;
        setIsPosting(true);
        try {
            await api.post(`/portal/tasks/${taskId}/comments`, {
                content: newComment,
                parentId: replyTo?.parentId || replyTo?.id || null,
            });
            setNewComment('');
            setReplyTo(null);
            await fetchComments();
            onCommentPosted?.();
            toast.success(replyTo ? 'Reply posted' : 'Comment posted');
        } catch {
            toast.error('Failed to post comment');
        } finally {
            setIsPosting(false);
        }
    }, [canComment, newComment, isPosting, taskId, replyTo, fetchComments, onCommentPosted, toast]);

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
                    <div className="text-center py-6 px-4 rounded-xl border border-dashed border-slate-900/[0.12] bg-white/50 text-slate-400">
                        <MessageSquare size={20} className="mx-auto mb-1.5 text-slate-300" aria-hidden="true" />
                        <p className="text-xs font-medium text-slate-600">No comments yet</p>
                        <p className="text-[11px] text-slate-400 mt-0.5">
                            {canComment
                                ? (mentionUsers.length > 0 ? 'Start the conversation or type @ to mention a teammate.' : 'Start the conversation below.')
                                : 'Updates from your project team will appear here.'}
                        </p>
                    </div>
                )}
                {!loading && comments.length > 0 && (
                    <div className="space-y-3">
                        {comments.map((comment) => (
                            <CommentItem
                                key={comment.id}
                                comment={comment}
                                surface="portal"
                                onReply={(c) => {
                                    if (!canComment) return;
                                    setReplyTo(c);
                                    document.getElementById(editorContainerId)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
                                }}
                            />
                        ))}
                    </div>
                )}
            </div>

            {canComment ? (
                <div
                    id={editorContainerId}
                    className="bg-white border border-slate-900/[0.08] rounded-xl overflow-hidden shadow-sm focus-within:ring-2 focus-within:ring-slate-900/10 focus-within:border-slate-400"
                >
                    {replyTo && (
                        <div className="bg-slate-50 px-4 py-2 border-b border-slate-200/70 flex items-center justify-between gap-2">
                            <span className="text-xs font-medium text-slate-700 flex items-center gap-1.5 min-w-0 truncate">
                                <Reply size={12} className="text-slate-600 shrink-0" aria-hidden="true" />
                                Replying to{' '}
                                <span className="font-semibold text-slate-900 truncate">
                                    {getPortalCommentAuthorLabel(replyTo)}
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
                                ? `Reply to ${getPortalCommentAuthorLabel(replyTo)}...`
                                : mentionUsers.length > 0
                                    ? 'Write a comment... Type @ to mention'
                                    : 'Write a comment...'
                        }
                        className="border-none shadow-none rounded-none"
                    />
                    <div className="bg-[#f8fafc] px-3.5 py-2 flex flex-wrap justify-between items-center gap-2 border-t border-slate-900/[0.06]">
                        <span className="text-[11px] text-[#64748b]">Shared with your project team · Ctrl+Enter to send</span>
                        <button
                            type="button"
                            onClick={postComment}
                            disabled={isEmpty || isPosting}
                            className="btn-primary !py-1.5 !px-3.5 text-xs disabled:opacity-40 flex items-center gap-1.5 whitespace-nowrap"
                        >
                            <Send size={12} aria-hidden="true" /> {isPosting ? 'Sending…' : replyTo ? 'Post reply' : 'Comment'}
                        </button>
                    </div>
                </div>
            ) : (
                <div className="rounded-xl border border-slate-200/80 bg-slate-50/70 px-3.5 py-2.5 flex items-center gap-2 text-xs text-slate-500">
                    <Lock size={12} className="shrink-0" aria-hidden="true" />
                    <span>Commenting is disabled for your role on this project.</span>
                </div>
            )}
        </div>
    );
}

export default PortalTaskCommentsPanel;
