'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import api from '@/lib/api';
import { Save, ArrowLeft, MessageSquare, ShieldCheck, User, Briefcase } from 'lucide-react';
import Link from 'next/link';

interface Criteria {
    id: string;
    label: string;
    description: string;
}

const EV_CRITERIA: Criteria[] = [
    { id: 'technical', label: 'Technical proficiency', description: 'Core domain expertise and execution ability' },
    { id: 'communication', label: 'Communication', description: 'Clarity, listening, and professional articulation' },
    { id: 'problem_solving', label: 'Problem solving', description: 'Structured thinking and solution logic' },
    { id: 'culture', label: 'Culture & collaboration', description: 'Alignment with team values and ownership' },
];

export default function InterviewScorecardPage() {
    const { id } = useParams();
    const router = useRouter();
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [interview, setInterview] = useState<any>(null);
    const [scores, setScores] = useState<Record<string, number>>({
        technical: 0,
        communication: 0,
        problem_solving: 0,
        culture: 0
    });
    const [comments, setComments] = useState('');
    const [recommendation, setRecommendation] = useState<'hire' | 'reject' | 'next_round' | ''>('');

    useEffect(() => {
        loadData();
    }, [id]);

    const loadData = async () => {
        try {
            setLoading(true);
            const res = await api.get(`/recruitment/interviews/${id}`);
            setInterview(res.data);

            // If scorecard exists, load it
            if (res.data.scorecard) {
                setScores(res.data.scorecard.ratings || scores);
                setComments(res.data.scorecard.comments || '');
                setRecommendation(res.data.scorecard.recommendation || '');
            }
        } catch (error) {
            console.error('Failed to load interview:', error);
            toast.error('Failed to load interview details');
            router.push('/recruitment/interviews');
        } finally {
            setLoading(false);
        }
    };

    const handleSave = async () => {
        if (!recommendation) {
            toast.error('Please select a hiring recommendation');
            return;
        }

        try {
            await api.post(`/recruitment/interviews/${id}/scorecard`, {
                ratings: scores,
                comments,
                recommendation
            });
            toast.success('Scorecard saved');
            router.push('/recruitment/interviews');
        } catch (error) {
            console.error(error);
            toast.error('Failed to save scorecard');
        }
    };

    if (loading) return (
        <div className="flex flex-col items-center justify-center min-h-[50vh]">
            <LoadingSpinner size="lg" className="mb-3" />
            <p className="text-[12.5px] font-medium text-[#64748b]">Loading scorecard…</p>
        </div>
    );

    return (
        <div className="max-w-4xl mx-auto space-y-5 pb-16">
            {/* Header */}
            <div className="ent-card p-5 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <div className="flex items-center gap-3">
                    <Link
                        href="/recruitment/interviews"
                        className="w-9 h-9 rounded-full bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white flex items-center justify-center transition-colors text-[#475569] hover:text-[#0f172a] shrink-0"
                        title="Back to interviews"
                        aria-label="Back to interviews"
                    >
                        <ArrowLeft size={16} aria-hidden="true" />
                    </Link>
                    <div>
                        <h2 className="text-[18px] font-semibold text-[#0f172a] tracking-[-0.02em] leading-snug">
                            Interview scorecard
                        </h2>
                        <p className="text-[12px] text-[#64748b] mt-0.5 flex items-center gap-1.5">
                            <ShieldCheck size={13} className="text-[#15803d]" aria-hidden="true" /> Structured candidate evaluation
                        </p>
                    </div>
                </div>

                <button type="button" onClick={handleSave} className="btn-primary gap-1.5 whitespace-nowrap">
                    <Save size={14} aria-hidden="true" /> Save scorecard
                </button>
            </div>

            {/* Candidate Info Ribbon */}
            <div className="ent-card ent-hero-tint p-5 flex flex-wrap items-center gap-6 justify-between">
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                        <User size={16} aria-hidden="true" />
                    </div>
                    <div>
                        <p className="text-[11.5px] text-[#64748b]">Candidate</p>
                        <p className="text-[14.5px] font-semibold text-[#0f172a]">
                            {interview?.candidate?.firstName} {interview?.candidate?.lastName}
                        </p>
                    </div>
                </div>
                <div className="flex items-center gap-3">
                    <div className="w-10 h-10 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                        <Briefcase size={16} aria-hidden="true" />
                    </div>
                    <div>
                        <p className="text-[11.5px] text-[#64748b]">Job opening</p>
                        <p className="text-[14px] font-semibold text-[#0f172a]">
                            {interview?.candidate?.jobOpening?.title || 'General pool'}
                        </p>
                    </div>
                </div>
                <div className="text-left sm:text-right">
                    <p className="text-[11.5px] text-[#64748b]">Session</p>
                    <p className="text-[13.5px] font-semibold text-[#0f172a]">
                        Round {interview?.round} · {interview?.type}
                    </p>
                </div>
            </div>

            {/* Rating Criteria */}
            <div className="grid grid-cols-1 gap-4">
                {EV_CRITERIA.map((criteria) => (
                    <div key={criteria.id} className="ent-card p-5 group">
                        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
                            <div className="max-w-md">
                                <h3 className="text-[14px] font-semibold text-[#0f172a]">
                                    {criteria.label}
                                </h3>
                                <p className="text-[12.5px] text-[#64748b] mt-0.5 leading-relaxed">
                                    {criteria.description}
                                </p>
                            </div>

                            <div className="flex items-center gap-2">
                                {[1, 2, 3, 4, 5].map((star) => (
                                    <button
                                        key={star}
                                        type="button"
                                        onClick={() => setScores({ ...scores, [criteria.id]: star })}
                                        aria-label={`Rate ${criteria.label} ${star} out of 5`}
                                        className={`w-10 h-10 rounded-full border text-[13px] font-semibold tabular-nums transition-all flex items-center justify-center ${
                                            scores[criteria.id] >= star
                                                ? 'bg-[#111827] border-[#111827] text-white shadow-[0_6px_14px_-4px_rgba(17,24,39,0.4)]'
                                                : 'bg-white/90 border-slate-900/[0.1] text-[#64748b] hover:border-slate-900/[0.25] hover:text-[#0f172a]'
                                        }`}
                                    >
                                        {star}
                                    </button>
                                ))}
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {/* Narrative & Recommendation */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="ent-card p-5 flex flex-col">
                    <div className="flex items-center gap-2.5 mb-3">
                        <div className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                            <MessageSquare size={14} aria-hidden="true" />
                        </div>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Interview notes</h3>
                    </div>
                    <textarea
                        value={comments}
                        onChange={(e) => setComments(e.target.value)}
                        className="ent-textarea w-full flex-1 min-h-[160px] resize-none"
                        placeholder="Summarize key strengths, concerns, and observations..."
                    />
                </div>

                <div className="ent-card p-5">
                    <div className="flex items-center gap-2.5 mb-3">
                        <div className="w-8 h-8 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                            <ShieldCheck size={14} aria-hidden="true" />
                        </div>
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Hiring recommendation</h3>
                    </div>

                    <div className="space-y-2.5">
                        {[
                            {
                                id: 'hire',
                                label: 'Recommend hire',
                                activeClass: 'bg-[#15803d] border-[#15803d] text-white shadow-[0_6px_14px_-4px_rgba(21,128,61,0.4)]',
                            },
                            {
                                id: 'next_round',
                                label: 'Advance to next round',
                                activeClass: 'bg-[#111827] border-[#111827] text-white shadow-[0_6px_14px_-4px_rgba(17,24,39,0.4)]',
                            },
                            {
                                id: 'reject',
                                label: 'Do not advance (Reject)',
                                activeClass: 'bg-[#be123c] border-[#be123c] text-white shadow-[0_6px_14px_-4px_rgba(190,18,60,0.4)]',
                            },
                        ].map((btn) => (
                            <button
                                key={btn.id}
                                type="button"
                                onClick={() => setRecommendation(btn.id as any)}
                                className={`w-full px-4 py-3.5 rounded-xl border text-[13px] font-medium text-left transition-all ${
                                    recommendation === btn.id
                                        ? btn.activeClass
                                        : 'bg-white/85 border-slate-900/[0.08] text-[#475569] hover:bg-white hover:text-[#0f172a]'
                                }`}
                            >
                                {btn.label}
                            </button>
                        ))}
                    </div>
                </div>
            </div>
        </div>
    );
}
