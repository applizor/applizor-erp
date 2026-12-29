'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from 'next/navigation';
import { ArrowRight, Check, Circle, Rocket, X } from 'lucide-react';
import { onboardingApi } from '@/lib/api/onboarding';
import { Skeleton } from '@/components/ui/Skeleton';
import { useTheme } from '@/context/ThemeContext';

/**
 * Dashboard "Getting Started" card backed by GET /onboarding/checklist.
 * Hidden when dismissed or complete; a failed/absent checklist request is
 * silently hidden so a new dashboard never breaks on an older backend.
 */
export function GettingStartedChecklist() {
    const router = useRouter();
    const queryClient = useQueryClient();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const { data, isPending, isError } = useQuery({
        queryKey: ['onboarding-checklist'],
        queryFn: onboardingApi.getChecklist,
        retry: false,
    });

    const dismiss = useMutation({
        mutationFn: onboardingApi.dismiss,
        onSuccess: () => {
            queryClient.invalidateQueries({ queryKey: ['onboarding-checklist'] });
        },
    });

    if (isPending) {
        return (
            <section className="ent-card p-5 space-y-3" aria-busy="true" aria-label="Loading getting started checklist">
                <Skeleton className="h-4 w-44" />
                <Skeleton className="h-2 w-full" />
                <div className="space-y-2 pt-1">
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-8 w-full" />
                    <Skeleton className="h-8 w-full" />
                </div>
            </section>
        );
    }

    if (isError || !data || data.dismissed || data.total === 0 || data.completed >= data.total) {
        return null;
    }

    const percent = Math.min(100, Math.round((data.completed / data.total) * 100));

    return (
        <section className="ent-card p-5" aria-labelledby="getting-started-title">
            <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                    <h2
                        id="getting-started-title"
                        className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2"
                    >
                        <Rocket size={15} className="text-[#111827] shrink-0" aria-hidden="true" />
                        Getting started
                    </h2>
                    <p className="text-[12px] text-[#64748b] mt-0.5 tabular-nums">
                        {data.completed} of {data.total} steps complete
                    </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    <button
                        type="button"
                        onClick={() => router.push('/setup')}
                        className="px-3 py-1 rounded-lg text-[11.5px] font-medium text-[#0f172a] bg-white/75 hover:bg-white border border-white transition-colors"
                    >
                        Setup guide
                    </button>
                    <button
                        type="button"
                        onClick={() => dismiss.mutate()}
                        disabled={dismiss.isPending}
                        aria-label="Dismiss getting started checklist"
                        title="Dismiss"
                        className="p-1.5 rounded-full text-[#64748b] hover:text-[#0f172a] hover:bg-white/70 transition-colors disabled:opacity-50"
                    >
                        <X size={14} aria-hidden="true" />
                    </button>
                </div>
            </div>

            <div
                className={`mt-3 h-1.5 rounded-full overflow-hidden ${isGlass ? 'bg-[color:var(--glass-input-bg)]' : 'bg-slate-900/[0.07]'}`}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={data.total}
                aria-valuenow={data.completed}
                aria-label={`${data.completed} of ${data.total} onboarding steps complete`}
            >
                <div
                    className={`h-full rounded-full transition-all duration-300 motion-reduce:transition-none ${isGlass ? 'bg-[color:var(--glass-accent)]' : 'bg-[#111827]'}`}
                    style={{ width: `${percent}%` }}
                />
            </div>

            <ul className={`mt-3 divide-y ${isGlass ? 'divide-[color:var(--glass-border-soft)]' : 'divide-slate-900/[0.05]'}`}>
                {data.steps.map((step) => (
                    <li key={step.key}>
                        <button
                            type="button"
                            onClick={() => router.push(step.href)}
                            className={`w-full flex items-center gap-3 py-2.5 text-left group transition-opacity ${
                                step.done ? 'opacity-60' : ''
                            }`}
                        >
                            <span
                                className={`w-6 h-6 rounded-full flex items-center justify-center border shrink-0 ${
                                    step.done
                                        ? 'bg-[#e6f7ee] border-transparent text-[#15803d]'
                                        : 'border-slate-900/[0.12] text-[#94a3b8] bg-white/70'
                                }`}
                                aria-hidden="true"
                            >
                                {step.done ? <Check size={12} /> : <Circle size={6} />}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span
                                    className={`block text-[12.5px] font-medium ${
                                        step.done ? 'line-through text-[#64748b]' : 'text-[#0f172a]'
                                    }`}
                                >
                                    {step.title}
                                </span>
                                <span className="block text-[11.5px] text-[#64748b] truncate">
                                    {step.description}
                                </span>
                                {step.done && <span className="sr-only">Completed</span>}
                            </span>
                            {step.done ? (
                                <span className="ent-badge ent-badge-success shrink-0">
                                    Done
                                </span>
                            ) : (
                                <ArrowRight
                                    size={13}
                                    className="text-[#94a3b8] group-hover:text-[#0f172a] transition-colors shrink-0"
                                    aria-hidden="true"
                                />
                            )}
                        </button>
                    </li>
                ))}
            </ul>
        </section>
    );
}
