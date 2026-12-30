'use client';

import React, { useState, useEffect, useCallback } from 'react';
import api from '@/lib/api';
import { AlertCircle, Clock, Check, X, Calendar } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { useSocket } from '@/context/SocketContext';
import { usePortalPermission } from '@/lib/portal-access';
import { formatDate } from '@/lib/format';

interface Milestone {
    id: string;
    title: string;
    description: string | null;
    dueDate: string | null;
    status: string;
    reviewStatus: string;
}

export default function PortalRoadmap({ projectId }: { projectId: string }) {
    const [milestones, setMilestones] = useState<Milestone[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [refreshing, setRefreshing] = useState(false);
    const [remarks, setRemarks] = useState<{ [key: string]: string }>({});
    const toast = useToast();
    const { confirm } = useConfirm();
    const { socket } = useSocket();
    const canReviewMilestones = usePortalPermission('reviewMilestones', projectId);

    const fetchMilestones = useCallback(async () => {
        setLoadError('');
        try {
            const res = await api.get(`/portal/projects/${projectId}/milestones`);
            setMilestones(Array.isArray(res.data) ? res.data : []);
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load roadmap milestones');
        } finally {
            setLoading(false);
            setRefreshing(false);
        }
    }, [projectId]);

    useEffect(() => {
        fetchMilestones();
    }, [fetchMilestones]);

    useEffect(() => {
        if (!socket) return;
        const onMilestoneUpdated = (data: any) => {
            if (data.projectId === projectId) fetchMilestones();
        };
        socket.on('MILESTONE_UPDATED', onMilestoneUpdated);
        socket.on('MILESTONE_CREATED', onMilestoneUpdated);
        return () => {
            socket.off('MILESTONE_UPDATED', onMilestoneUpdated);
            socket.off('MILESTONE_CREATED', onMilestoneUpdated);
        };
    }, [socket, projectId, fetchMilestones]);

    const handleReview = async (milestone: Milestone, action: 'approve' | 'reject') => {
        const trimmed = (remarks[milestone.id] || '').trim();
        if (action === 'reject' && !trimmed) {
            toast.error('Please add comments explaining the requested corrections.');
            return;
        }
        const ok = await confirm({
            title: action === 'approve' ? 'Approve Milestone' : 'Request Corrections',
            message: action === 'approve'
                ? `Approve "${milestone.title}" as completed?`
                : `Send correction feedback for "${milestone.title}" to the delivery team?`,
            confirmText: action === 'approve' ? 'Approve' : 'Request Corrections',
            type: action === 'approve' ? 'info' : 'danger',
        });
        if (!ok) return;

        setRefreshing(true);
        try {
            await api.post(`/portal/milestones/${milestone.id}/review`, {
                action,
                remarks: trimmed || undefined,
            });
            toast.success(`Milestone ${action === 'approve' ? 'approved' : 'sent back for corrections'}`);
            setRemarks(prev => ({ ...prev, [milestone.id]: '' }));
            fetchMilestones();
        } catch (error: any) {
            toast.error(error?.response?.data?.error || `Failed to ${action} milestone`);
            setRefreshing(false);
        }
    };

    if (loading) return <div className="p-12 flex justify-center"><LoadingSpinner /></div>;
    if (loadError) return <ErrorState message={loadError} onRetry={fetchMilestones} />;

    if (milestones.length === 0) return (
        <EmptyState
            icon={Clock}
            title="No roadmap milestones yet"
            description="Project milestones and deliverables will appear here once defined."
        />
    );

    return (
        <div className="space-y-5 max-w-4xl pb-10">
            <div className="ent-card p-3 sm:p-4 flex flex-wrap items-center gap-x-6 gap-y-2">
                <div className="flex items-center gap-2 text-xs font-medium text-emerald-700">
                    <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" /> Completed
                </div>
                <div className="flex items-center gap-2 text-xs font-medium text-amber-700">
                    <span className="w-2 h-2 rounded-full bg-amber-500 animate-pulse" aria-hidden="true" /> In Review
                </div>
                <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
                    <span className="w-2 h-2 rounded-full bg-slate-300" aria-hidden="true" /> Upcoming
                </div>
            </div>

            <div className="relative pl-7 sm:pl-8 space-y-6 before:content-[''] before:absolute before:left-[11px] before:top-2 before:bottom-2 before:w-0.5 before:bg-slate-200">
                {milestones.map((m) => {
                    const isCompleted = m.status === 'completed' || m.reviewStatus === 'approved';
                    const isPendingReview = m.reviewStatus === 'pending';
                    const isRejected = m.reviewStatus === 'rejected';

                    return (
                        <div key={m.id} className="relative group">
                            <div
                                className={`absolute -left-7 sm:-left-8 top-1.5 w-6 h-6 rounded-full border-4 border-white shadow-sm flex items-center justify-center z-10 ${
                                    isCompleted ? 'bg-emerald-500' : isPendingReview ? 'bg-amber-500' : isRejected ? 'bg-rose-500' : 'bg-slate-300'
                                }`}
                            >
                                {isCompleted ? <Check size={12} className="text-white" /> : isRejected ? <X size={12} className="text-white" /> : null}
                            </div>

                            <div className={`ent-card p-4 sm:p-5 transition-all ${isPendingReview ? 'border-amber-300 ring-2 ring-amber-500/10' : ''}`}>
                                <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-2 mb-2">
                                    <div className="min-w-0">
                                        <h3 className="text-[15px] font-semibold text-slate-900">{m.title}</h3>
                                        {m.description && (
                                            <p className="text-xs text-slate-600 mt-1 whitespace-pre-line leading-relaxed">{m.description}</p>
                                        )}
                                    </div>
                                    <div className="flex items-center gap-1.5 text-xs font-medium text-slate-500 shrink-0">
                                        <Calendar size={13} aria-hidden="true" />
                                        {m.dueDate ? formatDate(m.dueDate) : 'TBD'}
                                    </div>
                                </div>

                                {isPendingReview && (
                                    <div className="mt-4 bg-amber-50 rounded-lg p-4 border border-amber-200">
                                        <div className={`flex items-start gap-3${canReviewMilestones ? ' mb-3' : ''}`}>
                                            <div className="p-2 bg-amber-100 rounded-lg text-amber-700 shrink-0">
                                                <AlertCircle size={16} />
                                            </div>
                                            <div>
                                                <h4 className="text-xs font-semibold text-amber-900">Action Required</h4>
                                                <p className="text-xs text-amber-800 mt-0.5">Review deliverables for this milestone and approve or request corrections.</p>
                                            </div>
                                        </div>

                                        {canReviewMilestones ? (
                                            <div className="space-y-3">
                                                <label htmlFor={`milestone-remarks-${m.id}`} className="sr-only">Review comments</label>
                                                <textarea
                                                    id={`milestone-remarks-${m.id}`}
                                                    value={remarks[m.id] || ''}
                                                    onChange={(e) => setRemarks({ ...remarks, [m.id]: e.target.value })}
                                                    placeholder="Add comments or correction requests..."
                                                    className="ent-textarea w-full min-h-[80px] text-xs bg-white"
                                                />
                                                <div className="flex flex-col sm:flex-row gap-2">
                                                    <button
                                                        type="button"
                                                        disabled={refreshing}
                                                        onClick={() => handleReview(m, 'approve')}
                                                        className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                                                    >
                                                        <Check size={14} /> Approve Milestone
                                                    </button>
                                                    <button
                                                        type="button"
                                                        disabled={refreshing}
                                                        onClick={() => handleReview(m, 'reject')}
                                                        className="flex-1 bg-white border border-rose-200 text-rose-700 hover:bg-rose-50 py-2 px-3 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors disabled:opacity-50"
                                                    >
                                                        <X size={14} /> Request Corrections
                                                    </button>
                                                </div>
                                            </div>
                                        ) : (
                                            <p className="text-xs text-amber-800/80">
                                                Milestone review is managed by your account administrator or reviewer.
                                            </p>
                                        )}
                                    </div>
                                )}

                                {isRejected && (
                                    <div className="mt-3 flex items-center gap-2 text-xs font-medium text-rose-700 bg-rose-50 px-3 py-2 rounded-lg border border-rose-200">
                                        <AlertCircle size={14} className="shrink-0" /> Corrections requested — the delivery team has been notified.
                                    </div>
                                )}

                                {isCompleted && (
                                    <div className="mt-3 inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 bg-emerald-50 px-3 py-1.5 rounded-lg border border-emerald-200">
                                        <Check size={14} /> Milestone Approved
                                    </div>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </div>
    );
}
