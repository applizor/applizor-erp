'use client';

/**
 * Portal board-level comments modal.
 *
 * Clicking the comment icon on any PortalTaskBoard card opens this modal instead
 * of the full task detail modal, providing full comment thread + rich text +
 * replies + @mentions + live socket updates.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, MessageSquare } from 'lucide-react';
import Portal from '@/components/ui/Portal';
import { Dialog } from '@/components/ui/Dialog';
import { PortalTaskCommentsPanel } from '@/components/portal/PortalTaskCommentsPanel';
import { priorityBadgeClass } from '@/components/tasks/KanbanTaskCard';
import { usePortalPermission } from '@/lib/portal-access';
import type { MentionUser } from '@/components/ui/RichTextEditor';

interface PortalBoardCommentsDialogProps {
    task: any | null;
    projectId?: string;
    statusMeta?: { label: string; color?: string } | null;
    projectMembers?: Array<{ employee?: { userId?: string; firstName?: string; lastName?: string } | null }>;
    projectClientMembers?: Array<{
        clientTeamMemberId?: string;
        clientTeamMember?: { id?: string; name?: string } | null;
    }>;
    onClose: () => void;
    onOpenTask?: (task: any) => void;
    onCountChange?: (taskId: string, count: number) => void;
    onCommentPosted?: () => void;
}

export function PortalBoardCommentsDialog({
    task,
    projectId,
    statusMeta,
    projectMembers = [],
    projectClientMembers = [],
    onClose,
    onOpenTask,
    onCountChange,
    onCommentPosted,
}: PortalBoardCommentsDialogProps) {
    const resolvedProjectId = task?.projectId || projectId || '';
    const canComment = usePortalPermission('comment', resolvedProjectId);
    const [commentCount, setCommentCount] = useState<number>(task?._count?.comments ?? 0);

    const taskId = task?.id || '';
    useEffect(() => {
        setCommentCount(task?._count?.comments ?? 0);
    }, [taskId, task?._count?.comments]);

    const mentionUsers = useMemo<MentionUser[]>(() => {
        const list: MentionUser[] = [];
        const seen = new Set<string>();
        for (const member of projectMembers || []) {
            const emp = member?.employee;
            if (!emp?.userId || seen.has(emp.userId)) continue;
            seen.add(emp.userId);
            const name = `${emp.firstName || ''} ${emp.lastName || ''}`.trim() || 'Team member';
            list.push({ id: emp.userId, name, type: 'Project Team' });
        }
        for (const cm of projectClientMembers || []) {
            const id = cm?.clientTeamMemberId || cm?.clientTeamMember?.id;
            if (!id || seen.has(id)) continue;
            seen.add(id);
            list.push({ id, name: cm.clientTeamMember?.name || 'Team member', type: 'Your Team' });
        }
        return list;
    }, [projectMembers, projectClientMembers]);

    const handleCountChange = useCallback(
        (nextCount: number) => {
            setCommentCount(nextCount);
            if (taskId) onCountChange?.(taskId, nextCount);
        },
        [taskId, onCountChange]
    );

    if (!task) return null;

    return (
        <Portal>
            <Dialog
                isOpen={Boolean(task)}
                onClose={onClose}
                maxWidth="2xl"
                title={task.title || 'Task comments'}
                subtitle="Comments & discussion"
            >
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-900/[0.06]">
                        <div className="flex flex-wrap items-center gap-1.5">
                            {statusMeta && (
                                <span className="inline-flex items-center gap-1.5 rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-700">
                                    <span
                                        className="h-2 w-2 rounded-full shrink-0"
                                        style={{ backgroundColor: statusMeta.color || '#64748b' }}
                                    />
                                    {statusMeta.label}
                                </span>
                            )}
                            <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border capitalize ${priorityBadgeClass(task.priority)}`}>
                                {task.priority || 'medium'}
                            </span>
                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                                <MessageSquare size={11} aria-hidden="true" />
                                {commentCount} {commentCount === 1 ? 'comment' : 'comments'}
                            </span>
                        </div>
                        {onOpenTask && (
                            <button
                                type="button"
                                onClick={() => onOpenTask(task)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                            >
                                <ExternalLink size={12} aria-hidden="true" />
                                Open task details
                            </button>
                        )}
                    </div>

                    <PortalTaskCommentsPanel
                        key={task.id}
                        taskId={task.id}
                        canComment={canComment}
                        mentionUsers={mentionUsers}
                        onCountChange={handleCountChange}
                        onCommentPosted={onCommentPosted}
                        editorContainerId={`portal-board-comment-editor-${task.id}`}
                    />
                </div>
            </Dialog>
        </Portal>
    );
}
