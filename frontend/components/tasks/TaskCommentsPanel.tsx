'use client';

/**
 * Comments thread for one task (extracted from the old TaskDetailModal so the
 * task drawer and any other task surface share the exact same behaviour).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { MessageSquare, Reply, Send, X } from 'lucide-react';
import { useAuth } from '@/lib/auth';
import { useToast } from '@/hooks/useToast';
import { useSocket } from '@/contexts/SocketContext';
import CommentItem from '@/components/tasks/CommentItem';
import { tasksApi, type TaskComment } from '@/lib/api/tasks';

// Heavy editor — lazy-loaded client-side.
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
    ssr: false,
    loading: () => <div className="h-20 w-full animate-pulse rounded-md bg-slate-100" />,
});

interface TaskCommentsPanelProps {
    taskId: string;
    onCountChange?: (count: number) => void;
}

export function TaskCommentsPanel({ taskId, onCountChange }: TaskCommentsPanelProps) {
    const { user } = useAuth();
    const toast = useToast();
    const { socket } = useSocket();
    const [comments, setComments] = useState<TaskComment[]>([]);
    const [newComment, setNewComment] = useState('');
    const [replyTo, setReplyTo] = useState<TaskComment | null>(null);
    const [isInternalComment, setIsInternalComment] = useState(true);
    const [isPosting, setIsPosting] = useState(false);
    const countRef = useRef(onCountChange);
    countRef.current = onCountChange;

    const fetchComments = useCallback(async () => {
        try {
            setComments(await tasksApi.comments(taskId));
        } catch {
            // A failed comment load must not break the drawer.
        }
    }, [taskId]);

    useEffect(() => {
        setComments([]);
        setReplyTo(null);
        setNewComment('');
        if (taskId) fetchComments();
    }, [taskId, fetchComments]);

    useEffect(() => {
        countRef.current?.(comments.length);
    }, [comments.length]);

    // Reply target decides the default visibility: client thread → public.
    useEffect(() => {
        setIsInternalComment(!replyTo?.clientId);
    }, [replyTo]);

    useEffect(() => {
        if (!socket) return;
        const handleCommentAdded = (data: { taskId?: string }) => {
            if (data?.taskId === taskId) fetchComments();
        };
        socket.on('COMMENT_ADDED', handleCommentAdded);
        return () => { socket.off('COMMENT_ADDED', handleCommentAdded); };
    }, [socket, taskId, fetchComments]);

    const postComment = useCallback(async () => {
        if (!newComment.trim() || isPosting) return;
        setIsPosting(true);
        try {
            await tasksApi.addComment(taskId, {
                content: newComment,
                parentId: replyTo?.parentId || replyTo?.id || null,
                isInternal: isInternalComment,
            });
            setNewComment('');
            setReplyTo(null);
            fetchComments();
            toast.success('Comment posted');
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
            fetchComments();
        } catch {
            toast.error('Failed to delete comment');
        }
    }, [taskId, fetchComments, toast]);

    return (
        <div>
            <div className="mb-6">
                {comments.length === 0 && (
                    <div className="text-center py-8 text-slate-400">
                        <MessageSquare size={24} className="mx-auto mb-2 text-slate-300" aria-hidden="true" />
                        <p className="text-sm">No comments yet. Be the first to comment.</p>
                    </div>
                )}
                <div className="space-y-3">
                    {comments.map((comment) => (
                        <CommentItem
                            key={comment.id}
                            comment={comment}
                            onReply={(c) => {
                                setReplyTo(c);
                                document.getElementById('comment-editor-section')?.scrollIntoView({ behavior: 'smooth' });
                            }}
                            onDelete={handleDeleteComment}
                            currentUserId={user?.id}
                        />
                    ))}
                </div>
            </div>

            <div id="comment-editor-section" className="border border-slate-200 rounded-lg overflow-hidden bg-white">
                {replyTo && (
                    <div className="bg-slate-50 px-4 py-2 border-b border-slate-100 flex items-center justify-between">
                        <span className="text-[12px] text-slate-500 flex items-center gap-1.5">
                            <Reply size={12} className="text-slate-400" aria-hidden="true" />
                            Replying to{' '}
                            <span className="font-semibold text-slate-700">
                                {replyTo.user?.firstName || replyTo.client?.name || 'someone'}
                            </span>
                        </span>
                        <button
                            type="button"
                            onClick={() => setReplyTo(null)}
                            aria-label="Cancel reply"
                            className="text-slate-400 hover:text-slate-600 p-1"
                        >
                            <X size={14} aria-hidden="true" />
                        </button>
                    </div>
                )}
                <div className="p-2">
                    <RichTextEditor
                        value={newComment}
                        onChange={setNewComment}
                        onPost={postComment}
                        placeholder={
                            replyTo
                                ? `Reply to ${replyTo.user?.firstName || replyTo.client?.name}...`
                                : 'Write a comment...'
                        }
                        className="min-h-[80px] border-none"
                    />
                </div>
                <div className="px-4 py-2.5 bg-slate-50 border-t border-slate-100 flex items-center justify-between">
                    <label className="flex items-center gap-2 cursor-pointer">
                        <button
                            type="button"
                            role="switch"
                            aria-checked={isInternalComment}
                            aria-label="Internal only comment"
                            className={`w-9 h-5 rounded-full p-0.5 transition-colors ${isInternalComment ? 'bg-blue-600' : 'bg-slate-200'}`}
                            onClick={() => setIsInternalComment((prev) => !prev)}
                        >
                            <span className={`block w-4 h-4 bg-white rounded-full shadow-sm transition-transform ${isInternalComment ? 'translate-x-4' : ''}`} />
                        </button>
                        <span className="text-[11px] text-slate-500">
                            {isInternalComment ? 'Internal only' : 'Visible to client'}
                        </span>
                    </label>
                    <button
                        type="button"
                        onClick={postComment}
                        disabled={!newComment.trim() || isPosting}
                        className="px-4 py-1.5 bg-blue-600 text-white text-[12px] font-semibold rounded-md hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed transition-colors flex items-center gap-1.5"
                    >
                        <Send size={12} aria-hidden="true" /> {replyTo ? 'Reply' : 'Comment'}
                    </button>
                </div>
            </div>
        </div>
    );
}

export default TaskCommentsPanel;
