'use client';

import { useState, useEffect } from 'react';
import { format } from 'date-fns';
import { Clock, Plus, Trash2 } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { Button } from '@/components/ui/Button';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import BulkTimeLogModal from './BulkTimeLogModal';
import { useSocket } from '@/context/SocketContext';

interface TaskTimesheetListProps {
    taskId: string;
    projectId?: string;
    taskTitle?: string;
}

export default function TaskTimesheetList({ taskId, projectId, taskTitle }: TaskTimesheetListProps) {
    const { success, error } = useToast();
    const [loading, setLoading] = useState(true);
    const [timesheets, setTimesheets] = useState<any[]>([]);
    const [isLogModalOpen, setIsLogModalOpen] = useState(false);
    const { socket } = useSocket();

    useEffect(() => {
        fetchTimesheets();
    }, [taskId]);

    useEffect(() => {
        if (!socket) return;
        const onUpdate = (data: any) => {
            if (data.id === taskId) fetchTimesheets();
        };
        socket.on('TASK_UPDATED', onUpdate);
        return () => {
            socket.off('TASK_UPDATED', onUpdate);
        };
    }, [socket, taskId]);

    const fetchTimesheets = async () => {
        try {
            setLoading(true);
            const res = await api.get(`/timesheets?taskId=${taskId}&limit=100&sort=date`);
            setTimesheets(res.data?.data || res.data || []);
        } catch (err) {
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async (id: string) => {
        if (!confirm('Are you sure you want to delete this entry?')) return;
        try {
            await api.delete(`/timesheets/${id}`);
            success('Entry deleted');
            fetchTimesheets();
        } catch (err) {
            error('Failed to delete entry');
        }
    };

    const totalHours = timesheets.reduce((acc, curr) => acc + Number(curr.hours), 0);

    return (
        <div className="space-y-4">
            <div className="flex items-center justify-between gap-3">
                <div>
                    <h3 className="text-[13px] font-semibold text-[#0f172a]">Work log</h3>
                    <p className="text-[12px] text-[#64748b] mt-0.5 tabular-nums">Total: {totalHours.toFixed(2)} hours</p>
                </div>
                <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => setIsLogModalOpen(true)}
                >
                    <Plus size={13} className="mr-1" aria-hidden="true" /> Log time
                </Button>
            </div>

            {loading ? (
                <div className="py-4 text-center"><LoadingSpinner size="sm" /></div>
            ) : timesheets.length === 0 ? (
                <div className="text-center py-7 rounded-xl border border-dashed border-slate-900/[0.12] bg-white/50">
                    <Clock size={20} className="mx-auto text-[#94a3b8] mb-2" aria-hidden="true" />
                    <p className="text-[12.5px] text-[#64748b]">No time logged for this task yet.</p>
                </div>
            ) : (
                <div className="space-y-2.5 max-h-[320px] overflow-y-auto pr-1 custom-scrollbar">
                    {timesheets.map((entry) => (
                        <div
                            key={entry.id}
                            className="ent-card group flex items-start justify-between p-3.5"
                        >
                            <div className="flex gap-3 min-w-0">
                                <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center text-[11px] font-semibold text-white shrink-0">
                                    {entry.employee?.firstName?.[0]}
                                </div>
                                <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-2 mb-1">
                                        <span className="text-[13px] font-medium text-[#0f172a]">
                                            {format(new Date(entry.date), 'MMM d, yyyy')}
                                        </span>
                                        <span className="ent-badge ent-badge-info tabular-nums">
                                            {Number(entry.hours).toFixed(2)}h
                                        </span>
                                        {entry.status && entry.status !== 'draft' && (
                                            <span className="ent-badge ent-badge-neutral capitalize">
                                                {entry.status}
                                            </span>
                                        )}
                                    </div>
                                    <p className="text-[12.5px] text-[#475569] leading-snug break-words">
                                        {entry.description || <span className="italic text-[#94a3b8]">No description</span>}
                                    </p>
                                    <p className="text-[11.5px] text-[#64748b] mt-1">
                                        by {entry.employee?.firstName} {entry.employee?.lastName}
                                        {entry.createdAt && (
                                            <> · {format(new Date(entry.createdAt), 'h:mm a')}</>
                                        )}
                                    </p>
                                </div>
                            </div>
                            {(entry.status === 'draft' || entry.status === 'rejected') && (
                                <button
                                    type="button"
                                    onClick={() => handleDelete(entry.id)}
                                    className="sm:opacity-0 sm:group-hover:opacity-100 focus:opacity-100 p-1.5 text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] rounded-lg transition-all shrink-0"
                                    title="Delete entry"
                                    aria-label="Delete time entry"
                                >
                                    <Trash2 size={13} />
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            )}

            <BulkTimeLogModal
                open={isLogModalOpen}
                onClose={() => {
                    setIsLogModalOpen(false);
                    fetchTimesheets();
                }}
                defaultEntry={{ projectId, taskId, taskTitle }}
            />
        </div>
    );
}
