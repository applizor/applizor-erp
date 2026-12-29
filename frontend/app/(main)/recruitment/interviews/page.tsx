'use client';

import { useEffect, useState } from 'react';
import api from '@/lib/api';
import Link from 'next/link';
import { Calendar, RotateCw, XCircle, ClipboardCheck } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/context/ConfirmationContext';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import ScheduleInterviewModal from '@/components/recruitment/ScheduleInterviewModal';
import { formatDateTime } from '@/lib/format';

interface Interview {
    id: string;
    candidateId: string;
    candidate: {
        firstName: string;
        lastName: string;
    };
    round: number;
    type: string;
    scheduledAt: string;
    interviewer: string;
    status: string;
}

export default function InterviewsPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [interviews, setInterviews] = useState<Interview[]>([]);
    const [loading, setLoading] = useState(true);

    const [rescheduleModal, setRescheduleModal] = useState<{ isOpen: boolean; interview: Interview | null }>({
        isOpen: false,
        interview: null
    });

    useEffect(() => {
        loadInterviews();
    }, []);

    const loadInterviews = async () => {
        try {
            setLoading(true);
            const res = await api.get('/recruitment/interviews');
            setInterviews(res.data);
        } catch (error) {
            console.error('Failed to load interviews:', error);
        } finally {
            setLoading(false);
        }
    };

    const handleCancel = async (id: string) => {
        if (await confirm({ message: 'Are you sure you want to cancel this interview? Candidates will NOT be automatically notified.', type: 'danger' })) {
            try {
                await api.delete(`/recruitment/interviews/${id}`);
                toast.success('Interview cancelled');
                loadInterviews();
            } catch (error) {
                console.error('Failed to cancel:', error);
                toast.error('Failed to cancel interview');
            }
        }
    };

    return (
        <div className="space-y-5">
            {/* Header Bar */}
            <div className="ent-card p-4 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3">
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-full bg-[#f1ebff] text-[#6d28d9] flex items-center justify-center shrink-0">
                        <Calendar size={17} aria-hidden="true" />
                    </div>
                    <div>
                        <h2 className="text-[15px] font-semibold text-[#0f172a] leading-snug">Interviews</h2>
                        <p className="text-[12px] text-[#64748b] mt-0.5">Scheduled candidate evaluations and scorecards</p>
                    </div>
                </div>

                <span className="ent-badge ent-badge-info tabular-nums">
                    {interviews.length} scheduled
                </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <MicroBentoCard
                    label="Total interviews"
                    value={loading && interviews.length === 0 ? '—' : interviews.length}
                    sublabel="All candidate evaluations"
                    highlight
                    visual="bars"
                />
                <MicroBentoCard
                    label="Scheduled"
                    value={
                        loading && interviews.length === 0
                            ? '—'
                            : interviews.filter((i) => i.status === 'scheduled').length
                    }
                    sublabel="Upcoming interview sessions"
                    badge="Upcoming"
                    badgeTone="info"
                />
                <MicroBentoCard
                    label="Completed"
                    value={
                        loading && interviews.length === 0
                            ? '—'
                            : interviews.filter((i) => i.status === 'completed').length
                    }
                    sublabel="Evaluations scored"
                    badgeTone="success"
                    badge={
                        interviews.length > 0
                            ? `${Math.round(
                                  (interviews.filter((i) => i.status === 'completed').length / interviews.length) * 100
                              )}%`
                            : '0%'
                    }
                    visual="ring"
                    progress={
                        interviews.length > 0
                            ? (interviews.filter((i) => i.status === 'completed').length / interviews.length) * 100
                            : 0
                    }
                />
                <MicroBentoCard
                    label="Cancelled"
                    value={
                        loading && interviews.length === 0
                            ? '—'
                            : interviews.filter((i) => i.status === 'cancelled').length
                    }
                    sublabel="Cancelled sessions"
                    badge="Closed"
                    badgeTone="neutral"
                />
            </div>

            <div className="ent-card overflow-hidden">
                <ul className="divide-y divide-slate-900/[0.06]">
                    {loading && interviews.length === 0 ? (
                        <li className="px-6 py-12 text-center text-[12.5px] text-[#64748b]">Loading interviews…</li>
                    ) : interviews.map((interview) => {
                        const initials = `${interview.candidate.firstName?.[0] || ''}${interview.candidate.lastName?.[0] || ''}`.toUpperCase() || '?';
                        return (
                            <li key={interview.id} className="px-5 py-4 hover:bg-white/70 transition-colors group">
                                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                                    <div className="flex items-center gap-3.5 min-w-0">
                                        <div className="h-10 w-10 rounded-full bg-[#111827] text-white flex items-center justify-center text-[12px] font-medium shrink-0">
                                            {initials}
                                        </div>
                                        <div className="min-w-0">
                                            <Link
                                                href={`/recruitment/candidates/${interview.candidateId}`}
                                                className="text-[14px] font-semibold text-[#0f172a] hover:text-[#334155] truncate block transition-colors"
                                            >
                                                {interview.candidate.firstName} {interview.candidate.lastName}
                                            </Link>
                                            <div className="flex flex-wrap items-center gap-2 text-[12px] text-[#475569] mt-0.5">
                                                <span>Round {interview.round}: {interview.type}</span>
                                                <span className="text-[#94a3b8]">·</span>
                                                <span className="font-medium text-[#1d4ed8] tabular-nums">
                                                    {formatDateTime(interview.scheduledAt, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                                                </span>
                                            </div>
                                            <p className="text-[11.5px] text-[#64748b] mt-0.5">
                                                Interviewer: {interview.interviewer}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="flex items-center gap-2.5 self-end sm:self-center shrink-0">
                                        <span className={`ent-badge capitalize ${
                                            interview.status === 'completed'
                                                ? 'ent-badge-success'
                                                : interview.status === 'cancelled'
                                                    ? 'ent-badge-danger'
                                                    : 'ent-badge-info'
                                        }`}>
                                            {interview.status}
                                        </span>

                                        {interview.status === 'scheduled' && (
                                            <div className="flex items-center gap-1.5">
                                                <button
                                                    type="button"
                                                    onClick={() => setRescheduleModal({ isOpen: true, interview })}
                                                    className="w-8 h-8 rounded-lg bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#1d4ed8] hover:bg-[#e8f2ff] inline-flex items-center justify-center transition-colors"
                                                    title="Reschedule"
                                                    aria-label="Reschedule interview"
                                                >
                                                    <RotateCw size={13.5} aria-hidden="true" />
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleCancel(interview.id)}
                                                    className="w-8 h-8 rounded-lg bg-white/90 border border-slate-900/[0.08] text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                                    title="Cancel interview"
                                                    aria-label="Cancel interview"
                                                >
                                                    <XCircle size={13.5} aria-hidden="true" />
                                                </button>
                                            </div>
                                        )}

                                        <Link
                                            href={`/recruitment/interviews/${interview.id}/scorecard`}
                                            className="btn-secondary py-1.5 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                        >
                                            <ClipboardCheck size={13} aria-hidden="true" />
                                            Scorecard
                                        </Link>
                                    </div>
                                </div>
                            </li>
                        );
                    })}
                    {!loading && interviews.length === 0 && (
                        <li className="px-6 py-12 text-center">
                            <p className="text-[13px] font-medium text-[#64748b]">No interviews scheduled.</p>
                        </li>
                    )}
                </ul>
            </div>

            {rescheduleModal.interview && (
                <ScheduleInterviewModal
                    isOpen={rescheduleModal.isOpen}
                    onClose={() => setRescheduleModal({ isOpen: false, interview: null })}
                    candidateId={rescheduleModal.interview.candidateId}
                    candidateName={`${rescheduleModal.interview.candidate.firstName} ${rescheduleModal.interview.candidate.lastName}`}
                    onSuccess={() => {
                        setRescheduleModal({ isOpen: false, interview: null });
                        loadInterviews();
                    }}
                    interviewId={rescheduleModal.interview.id}
                    initialData={{
                        round: rescheduleModal.interview.round,
                        type: rescheduleModal.interview.type,
                        scheduledAt: rescheduleModal.interview.scheduledAt,
                        interviewer: rescheduleModal.interview.interviewer
                    }}
                />
            )}
        </div>
    );
}
