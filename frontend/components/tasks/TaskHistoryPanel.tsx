'use client';

/**
 * Change history for one task (extracted from the old TaskDetailModal).
 */
import React, { useEffect, useState } from 'react';
import { Clock } from 'lucide-react';
import { tasksApi, type TaskHistoryEntry } from '@/lib/api/tasks';
import { formatDateTime } from '@/lib/format';

interface TaskHistoryPanelProps {
    taskId: string;
    /** Bump to refetch after an autosave lands. */
    refreshKey?: number;
    /** Optional workflow status key -> human label map. */
    statusLabels?: Record<string, string>;
}

export function TaskHistoryPanel({ taskId, refreshKey = 0, statusLabels }: TaskHistoryPanelProps) {
    const [history, setHistory] = useState<TaskHistoryEntry[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let cancelled = false;
        setLoading(true);
        tasksApi
            .history(taskId)
            .then((data) => {
                if (!cancelled) setHistory(Array.isArray(data) ? data : []);
            })
            .catch(() => {
                if (!cancelled) setHistory([]);
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });
        return () => {
            cancelled = true;
        };
    }, [taskId, refreshKey]);

    if (loading) {
        return (
            <div className="space-y-3" aria-busy="true">
                {[1, 2, 3].map((i) => (
                    <div key={i} className="h-16 shimmer rounded-md" />
                ))}
            </div>
        );
    }

    return (
        <div className="py-4 space-y-3.5">
            {history.length === 0 && <p className="text-slate-400 italic text-xs">No changes recorded yet.</p>}
            {history.map((item) => (
                <div key={item.id} className="flex gap-3.5 items-start group">
                    <div className="w-7 h-7 rounded-lg bg-white border border-slate-900/[0.08] flex items-center justify-center text-slate-500 shrink-0 mt-1">
                        <Clock size={12} aria-hidden="true" />
                    </div>
                    <div className="flex-1 bg-white/75 border border-slate-900/[0.08] rounded-xl p-3.5 transition-colors group-hover:bg-white">
                        <p className="text-xs text-slate-600">
                            <span className="font-semibold text-slate-900">
                                {item.user ? `${item.user.firstName} ${item.user.lastName}` : item.client?.name || 'System'}
                            </span>{' '}
                            updated{' '}
                            <span className="ent-badge ent-badge-neutral ml-0.5 capitalize">
                                {item.field}
                            </span>
                        </p>
                        <div className="flex items-center gap-2.5 mt-2 text-xs">
                            <span className="ent-badge ent-badge-danger line-through opacity-80">
                                {item.field === 'status' && item.oldValue ? (statusLabels?.[item.oldValue] || item.oldValue) : (item.oldValue || 'Empty')}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">→</span>
                            <span className="ent-badge ent-badge-success">
                                {item.field === 'status' && item.newValue ? (statusLabels?.[item.newValue] || item.newValue) : item.newValue}
                            </span>
                        </div>
                        <span className="text-[11px] text-slate-400 mt-2 block">
                            {formatDateTime(item.createdAt)}
                        </span>
                    </div>
                </div>
            ))}
        </div>
    );
}

export default TaskHistoryPanel;
