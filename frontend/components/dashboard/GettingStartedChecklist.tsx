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
                        className="text-sm font-black text-slate-900 uppercase tracking-widest flex items-center gap-2"
                    >
                        <Rocket size={15} className="text-primary-600 shrink-0" aria-hidden="true" />
                        Getting Started
                    </h2>
                    <p className="text-[11px] font-medium text-slate-500 mt-0.5">
                        {data.completed} of {data.total} steps complete
                    </p>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                    <button
                        type="button"
                        onClick={() => router.push('/setup')}
                        className="px-2 py-1.5 rounded-md text-[10px] font-black uppercase tracking-widest text-primary-600 hover:bg-primary-50 transition-colors"
                    >
                        Setup guide
                    </button>
                    <button
                        type="button"
                        onClick={() => dismiss.mutate()}
                        disabled={dismiss.isPending}
                        aria-label="Dismiss getting started checklist"
                        title="Dismiss"
                        className="p-1.5 rounded-md text-slate-400 hover:text-slate-700 hover:bg-slate-100 transition-colors disabled:opacity-50"
                    >
                        <X size={14} aria-hidden="true" />
                    </button>
                </div>
            </div>

            <div
                className={`mt-3 h-2 rounded-full overflow-hidden ${isGlass ? 'bg-[color:var(--glass-input-bg)]' : 'bg-slate-100'}`}
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={data.total}
                aria-valuenow={data.completed}
                aria-label={`${data.completed} of ${data.total} onboarding steps complete`}
            >
                <div
                    className={`h-full rounded-full transition-all duration-300 motion-reduce:transition-none ${isGlass ? 'bg-[color:var(--glass-accent)]' : 'bg-primary-600'}`}
                    style={{ width: `${percent}%` }}
                />
            </div>

            <ul className={`mt-3 divide-y ${isGlass ? 'divide-[color:var(--glass-border-soft)]' : 'divide-slate-100'}`}>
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
                                        ? 'bg-emerald-50 border-emerald-200 text-emerald-600'
                                        : 'border-slate-200 text-slate-300'
                                }`}
                                aria-hidden="true"
                            >
                                {step.done ? <Check size={13} /> : <Circle size={7} />}
                            </span>
                            <span className="min-w-0 flex-1">
                                <span
                                    className={`block text-xs font-bold ${
                                        step.done ? 'line-through text-slate-400' : 'text-slate-800'
                                    }`}
                                >
                                    {step.title}
                                </span>
                                <span className="block text-[10px] text-slate-500 truncate">
                                    {step.description}
                                </span>
                                {step.done && <span className="sr-only">Completed</span>}
                            </span>
                            {step.done ? (
                                <span className="text-[9px] font-black uppercase tracking-widest text-emerald-600 shrink-0">
                                    Done
                                </span>
                            ) : (
                                <ArrowRight
                                    size={13}
                                    className="text-slate-300 group-hover:text-primary-600 transition-colors shrink-0"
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
