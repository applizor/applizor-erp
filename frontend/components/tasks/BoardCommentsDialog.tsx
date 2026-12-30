'use client';

/**
 * Board-level comments modal.
 *
 * The Kanban card comment icon opens this instead of the full task drawer.
 * It reuses TaskCommentsPanel, so replies, delete, internal/client visibility,
 * rich text and @mentions behave exactly like the task detail view.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ExternalLink, MessageSquare } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { TaskCommentsPanel } from '@/components/tasks/TaskCommentsPanel';
import { priorityBadgeClass, type KanbanTask } from '@/components/tasks/KanbanTaskCard';
import { getProjectClientMembers } from '@/lib/api/portal-team';
import api from '@/lib/api';

interface StaffMentionRow {
    userId: string;
    firstName: string;
    lastName: string;
}

interface ClientMentionRow {
    id: string;
    name: string;
}

interface BoardCommentsDialogProps {
    task: KanbanTask | null;
    onClose: () => void;
    onOpenTask?: (taskId: string) => void;
    onCountChange?: (taskId: string, count: number) => void;
}

export function BoardCommentsDialog({ task, onClose, onOpenTask, onCountChange }: BoardCommentsDialogProps) {
    const [staff, setStaff] = useState<StaffMentionRow[]>([]);
    const [clients, setClients] = useState<ClientMentionRow[]>([]);
    const [projectHasClient, setProjectHasClient] = useState<boolean | null>(null);
    const [commentCount, setCommentCount] = useState<number>(task?._count?.comments ?? 0);

    const isOpen = Boolean(task);
    const projectId = task?.projectId || '';
    const taskId = task?.id || '';

    useEffect(() => {
        setCommentCount(task?._count?.comments ?? 0);
    }, [taskId, task?._count?.comments]);

    useEffect(() => {
        if (!isOpen) return;
        let cancelled = false;
        setStaff([]);
        setClients([]);
        setProjectHasClient(null);

        if (!projectId) {
            setProjectHasClient(false);
            return;
        }

        const targetProjectId = projectId;
        api
            .get(`/projects/${targetProjectId}`)
            .then((res) => {
                if (cancelled) return;
                const hasClient = Boolean(res.data?.clientId || res.data?.client);
                setProjectHasClient(hasClient);

                const members = Array.isArray(res.data?.members) ? res.data.members : [];
                setStaff(
                    members
                        .filter((m: { employee?: { userId?: string } }) => m?.employee?.userId)
                        .map((m: { employee: { userId: string; firstName?: string; lastName?: string } }) => ({
                            userId: m.employee.userId,
                            firstName: m.employee.firstName || '',
                            lastName: m.employee.lastName || '',
                        })),
                );

                if (hasClient) {
                    getProjectClientMembers(targetProjectId)
                        .then((rows) => {
                            if (cancelled) return;
                            setClients(
                                (Array.isArray(rows) ? rows : [])
                                    .filter((row) => row?.clientTeamMemberId)
                                    .map((row) => ({
                                        id: row.clientTeamMemberId,
                                        name: row.clientTeamMember?.name || 'Client member',
                                    })),
                            );
                        })
                        .catch(() => {
                            if (!cancelled) setClients([]);
                        });
                }
            })
            .catch(() => {
                if (!cancelled) {
                    setStaff([]);
                    setProjectHasClient(null);
                }
            });

        return () => {
            cancelled = true;
        };
    }, [isOpen, projectId, taskId]);

    const mentionUsers = useMemo(() => {
        const staffMentions = staff.map((m) => ({
            id: m.userId,
            name: `${m.firstName} ${m.lastName}`.trim(),
            type: 'staff',
        }));
        const clientMentions = clients.map((m) => ({
            id: m.id,
            name: m.name,
            type: 'client',
        }));
        return [...staffMentions, ...clientMentions];
    }, [staff, clients]);

    const handleCountChange = useCallback(
        (nextCount: number) => {
            setCommentCount(nextCount);
            if (taskId) onCountChange?.(taskId, nextCount);
        },
        [taskId, onCountChange]
    );

    const allowClientVisibility = projectHasClient !== false || task?.visibility === 'client';

    return (
        <Dialog
            isOpen={Boolean(task)}
            onClose={onClose}
            maxWidth="2xl"
            title={task?.title || 'Task comments'}
            subtitle="Comments, replies and activity"
        >
            {task && (
                <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-900/[0.06]">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <span className={`text-[11px] font-medium px-2 py-0.5 rounded-md border capitalize ${priorityBadgeClass(task.priority)}`}>
                                {task.priority || 'medium'}
                            </span>
                            {task.visibility === 'client' && (
                                <span className="ent-badge ent-badge-success">Client</span>
                            )}
                            {task.hasUnansweredComment && (
                                <span className="ent-badge ent-badge-warning">Client reply needed</span>
                            )}
                            <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
                                <MessageSquare size={11} aria-hidden="true" />
                                {commentCount} {commentCount === 1 ? 'comment' : 'comments'}
                            </span>
                        </div>
                        {onOpenTask && (
                            <button
                                type="button"
                                onClick={() => onOpenTask(task.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11.5px] font-medium text-slate-700 hover:bg-slate-50 hover:text-slate-900 transition-colors"
                            >
                                <ExternalLink size={12} aria-hidden="true" />
                                Open task details
                            </button>
                        )}
                    </div>

                    <TaskCommentsPanel
                        key={task.id}
                        taskId={task.id}
                        onCountChange={handleCountChange}
                        mentionUsers={mentionUsers}
                        allowClientVisibility={allowClientVisibility}
                    />
                </div>
            )}
        </Dialog>
    );
}
