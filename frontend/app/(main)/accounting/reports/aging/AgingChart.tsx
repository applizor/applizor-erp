'use client';

import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency } from '@/lib/format';

interface AgingChartProps {
    data: { bucket: string; amount: number }[];
    currency: string;
}

/** Lazy Recharts island for the receivables/payables aging distribution. */
export default function AgingChart({ data, currency }: AgingChartProps) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data}>
                <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
                <XAxis dataKey="bucket" tick={{ fontSize: 11, fontWeight: 500, fill: '#64748b' }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fontSize: 11, fontWeight: 500, fill: '#64748b' }} axisLine={false} tickLine={false} width={52} />
                <Tooltip
                    contentStyle={{ borderRadius: '14px', border: '1px solid rgba(15,23,42,0.08)', boxShadow: '0 14px 32px -12px rgba(15,23,42,0.18)' }}
                    formatter={(v: any) => [formatCurrency(Number(v) || 0, currency), 'Amount']}
                />
                <Bar dataKey="amount" fill="#111827" radius={[6, 6, 0, 0]} maxBarSize={48} />
            </BarChart>
        </ResponsiveContainer>
    );
}
