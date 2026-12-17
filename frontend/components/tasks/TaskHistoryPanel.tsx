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
}

export function TaskHistoryPanel({ taskId, refreshKey = 0 }: TaskHistoryPanelProps) {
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
        <div className="py-4 space-y-4">
            {history.length === 0 && <p className="text-slate-400 italic text-sm">No changes recorded yet.</p>}
            {history.map((item) => (
                <div key={item.id} className="flex gap-4 items-start group">
                    <div className="w-6 h-6 rounded-full bg-slate-50 border border-slate-200 flex items-center justify-center text-slate-400 shrink-0 mt-1">
                        <Clock size={12} aria-hidden="true" />
                    </div>
                    <div className="flex-1 bg-white border border-slate-100 rounded-md p-3 shadow-sm group-hover:border-primary-100 transition-all">
                        <p className="text-secondary text-[11px]">
                            <span className="font-bold text-slate-900">
                                {item.user ? `${item.user.firstName} ${item.user.lastName}` : item.client?.name || 'System'}
                            </span>{' '}
                            updated{' '}
                            <span className="font-black text-slate-500 bg-slate-50 px-1.5 rounded text-[9px] uppercase tracking-wide">
                                {item.field}
                            </span>
                        </p>
                        <div className="flex items-center gap-3 mt-2 text-[10px]">
                            <span className="bg-rose-50 text-rose-700 px-1.5 py-0.5 rounded border border-rose-100 line-through opacity-70">
                                {item.oldValue || 'Empty'}
                            </span>
                            <span className="text-slate-300" aria-hidden="true">➜</span>
                            <span className="bg-emerald-50 text-emerald-700 px-1.5 py-0.5 rounded border border-emerald-100 font-bold">
                                {item.newValue}
                            </span>
                        </div>
                        <span className="text-[9px] text-slate-400 mt-2 block font-medium uppercase tracking-wider">
                            {formatDateTime(item.createdAt)}
                        </span>
                    </div>
                </div>
            ))}
        </div>
    );
}

export default TaskHistoryPanel;
