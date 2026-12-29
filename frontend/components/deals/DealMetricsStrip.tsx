'use client';

import { useCallback, useEffect, useState } from 'react';
import axios from 'axios';
import { Gauge, Trophy, Wallet } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { DealMetrics, dealsApi } from '@/lib/api/deals';
import { useCurrency } from '@/context/CurrencyContext';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';

/**
 * D8-F4: three KPI cards for the deals pipeline (spec §5.3) fed by
 * `GET /deals/metrics`: open pipeline value, probability-weighted value and
 * win rate. Money is a decimal string from the API, rendered through the
 * company currency formatter; the strip reloads when the owner filter changes
 * (`ownerId`) or the page bumps `refreshKey` after a mutation.
 *
 * C5 states: loading = skeleton cards, error = `ErrorState` with retry. There
 * is no empty state - metrics are always numeric (zeros included).
 */

interface DealMetricsStripProps {
    /** Owner filter shared with the list/board. */
    ownerId?: string;
    /** Bump to reload after a deal mutation. */
    refreshKey?: number;
}

/** Server `{ error }` message when present, else a fallback (spec §3.9). */
const serverErrorMessage = (err: unknown, fallback: string): string => {
    if (axios.isAxiosError(err)) {
        const data = err.response?.data as { error?: string } | undefined;
        if (data?.error) return data.error;
    }
    return fallback;
};

function MetricCard({
    label,
    value,
    hint,
    icon: Icon,
}: {
    label: string;
    value: string;
    hint: string;
    icon: LucideIcon;
}) {
    return (
        <div className="ent-card p-4">
            <div className="flex items-center justify-between gap-2">
                <p className="text-[12px] font-medium text-[#64748b]">
                    {label}
                </p>
                <span className="w-7 h-7 rounded-full bg-white border border-slate-900/[0.06] flex items-center justify-center shrink-0">
                    <Icon size={13.5} aria-hidden="true" className="text-[#111827]" />
                </span>
            </div>
            <p className="mt-1.5 truncate text-[22px] font-semibold tabular-nums tracking-[-0.025em] text-[#0f172a]">
                {value}
            </p>
            <p className="mt-1 truncate text-[11.5px] font-normal text-[#64748b]">
                {hint}
            </p>
        </div>
    );
}

export function DealMetricsStrip({ ownerId, refreshKey = 0 }: DealMetricsStripProps) {
    const { formatCurrency } = useCurrency();
    const [metrics, setMetrics] = useState<DealMetrics | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            setMetrics(await dealsApi.metrics(ownerId ? { ownerId } : undefined));
        } catch (err: unknown) {
            setError(serverErrorMessage(err, 'Failed to load pipeline metrics'));
            setMetrics(null);
        } finally {
            setLoading(false);
        }
    }, [ownerId]);

    useEffect(() => {
        void load();
    }, [load, refreshKey]);

    if (loading && !metrics) {
        return (
            <div
                className="grid grid-cols-1 gap-3 md:grid-cols-3"
                role="status"
                aria-label="Loading pipeline metrics"
            >
                {[0, 1, 2].map((index) => (
                    <div key={index} className="ent-card space-y-2 p-4">
                        <Skeleton className="h-3 w-24" />
                        <Skeleton className="h-6 w-32" />
                        <Skeleton className="h-3 w-20" />
                    </div>
                ))}
            </div>
        );
    }

    if (error) {
        return (
            <ErrorState
                title="Couldn't load pipeline metrics"
                message={error}
                onRetry={load}
            />
        );
    }

    if (!metrics) return null;

    const openHint = `${metrics.open.count} open ${metrics.open.count === 1 ? 'deal' : 'deals'}`;
    const winRateHint = `${metrics.won.count} won · ${metrics.lost.count} lost`;

    return (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
            <MetricCard
                label="Open pipeline"
                value={formatCurrency(metrics.open.totalValue)}
                hint={openHint}
                icon={Wallet}
            />
            <MetricCard
                label="Weighted value"
                value={formatCurrency(metrics.open.weightedValue)}
                hint="Probability-adjusted"
                icon={Gauge}
            />
            <MetricCard
                label="Win rate"
                value={`${metrics.winRate.toFixed(1)}%`}
                hint={winRateHint}
                icon={Trophy}
            />
        </div>
    );
}

export default DealMetricsStrip;
