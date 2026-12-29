'use client';

import { useEffect, useState } from 'react';
import { Target, Plus, TrendingUp, Calendar, AlertCircle, CheckCircle2 } from 'lucide-react';
import { performanceApi, OKR } from '@/lib/api/performance';
import { CardSkeleton } from '@/components/ui/Skeleton';
import PageHeader from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { formatDate } from '@/lib/format';

export default function OKRsPage() {
    const [okrs, setOkrs] = useState<OKR[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        loadOKRs();
    }, []);

    const loadOKRs = async () => {
        try {
            setLoading(false);
            const data = await performanceApi.getOKRs();
            setOkrs(data);
        } catch (error) {
            console.error('Failed to load OKRs:', error);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Objectives (OKRs)"
                subtitle="Outcome-driven goals and measurable key results"
                icon={Target}
                actions={
                    <button className="btn-primary h-9 gap-1.5">
                        <Plus size={14} /> New objective
                    </button>
                }
            />

            <div className="grid grid-cols-1 gap-5">
                {loading ? (
                    <CardSkeleton />
                ) : okrs.length === 0 ? (
                    <EmptyState
                        icon={Target}
                        title="No active objectives yet"
                        description="Create your first objective to start tracking key results."
                    />
                ) : okrs.map((okr) => (
                    <div key={okr.id} className="ent-card overflow-hidden group">
                        <div className="p-6 flex flex-col lg:flex-row gap-6">
                            <div className="flex-1 space-y-2.5">
                                <div className="flex flex-wrap items-center gap-2.5">
                                    <span className={`ent-badge capitalize ${okr.status === 'active' ? 'ent-badge-info' : 'ent-badge-neutral'}`}>
                                        {okr.status}
                                    </span>
                                    <div className="flex items-center gap-1.5 text-[12px] text-[#64748b] tabular-nums">
                                        <Calendar size={13} />
                                        {formatDate(okr.startDate)} – {formatDate(okr.endDate)}
                                    </div>
                                </div>
                                <h3 className="text-[16px] font-semibold text-[#0f172a] leading-snug">
                                    {okr.title}
                                </h3>
                                <p className="text-[12.5px] text-[#64748b] leading-relaxed max-w-2xl">
                                    {okr.description || 'No description added yet.'}
                                </p>
                            </div>

                            <div className="lg:w-64 flex flex-col justify-center items-start lg:items-end gap-2.5 border-t lg:border-t-0 lg:border-l border-slate-900/[0.06] pt-4 lg:pt-0 lg:pl-6">
                                <div className="flex items-center gap-3 w-full lg:w-48">
                                    <div className="flex-1 h-2 bg-slate-900/[0.07] rounded-full overflow-hidden">
                                        <div
                                            className="h-full bg-[#111827] rounded-full transition-all duration-700"
                                            style={{ width: `${okr.progress}%` }}
                                        />
                                    </div>
                                    <span className="text-[14px] font-semibold text-[#0f172a] tabular-nums">{okr.progress}%</span>
                                </div>
                                <div className="text-[11.5px] text-[#64748b]">Overall progress</div>
                                <span className="ent-badge ent-badge-success">
                                    <TrendingUp size={11} />
                                    On track
                                </span>
                            </div>
                        </div>

                        <div className="bg-[#f8fafc]/80 border-t border-slate-900/[0.06] p-5 space-y-3">
                            <div className="flex items-center justify-between">
                                <h4 className="text-[12px] font-semibold text-[#475569]">Key results</h4>
                                <span className="text-[12px] font-medium text-[#64748b] tabular-nums">{okr.keyResults.length} results</span>
                            </div>
                            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                                {okr.keyResults.map((kr) => (
                                    <div key={kr.id} className="bg-white/85 p-3.5 rounded-xl border border-white flex flex-col gap-2.5">
                                        <div className="flex justify-between items-start gap-2">
                                            <span className="text-[12.5px] font-medium text-[#0f172a] leading-snug line-clamp-2">{kr.title}</span>
                                            {kr.currentValue >= kr.targetValue ? (
                                                <CheckCircle2 size={15} className="text-[#15803d] shrink-0" />
                                            ) : (
                                                <AlertCircle size={15} className="text-[#1d4ed8] shrink-0" />
                                            )}
                                        </div>
                                        <div className="mt-auto space-y-1.5">
                                            <div className="flex justify-between items-end text-[11.5px]">
                                                <span className="text-[#64748b]">Progress</span>
                                                <span className="font-semibold text-[#0f172a] tabular-nums">{kr.currentValue} / {kr.targetValue} {kr.unit}</span>
                                            </div>
                                            <div className="h-1.5 w-full bg-slate-900/[0.07] rounded-full overflow-hidden">
                                                <div
                                                    className="h-full bg-[#111827] rounded-full"
                                                    style={{ width: `${Math.min(100, (kr.currentValue / kr.targetValue) * 100)}%` }}
                                                />
                                            </div>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        </div>
                    </div>
                ))}
            </div>
        </div>
    );
}
