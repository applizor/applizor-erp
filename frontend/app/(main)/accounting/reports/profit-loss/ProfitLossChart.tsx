'use client';

import { Bar, BarChart, CartesianGrid, Cell, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency } from '@/lib/format';

interface ProfitLossChartProps {
    data: { name: string; value: number }[];
    currency: string;
}

/** Lazy Recharts island for the P&L analytics overview. */
export default function ProfitLossChart({ data, currency }: ProfitLossChartProps) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 16, right: 20, left: 12, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} fontSize={11} fontWeight={500} tick={{ fill: '#64748b' }} />
                <YAxis hide />
                <Tooltip
                    contentStyle={{ borderRadius: '14px', border: '1px solid rgba(15,23,42,0.08)', boxShadow: '0 14px 32px -12px rgba(15,23,42,0.18)' }}
                    formatter={(val: any) => [formatCurrency(Number(val), currency), '']}
                />
                <Bar dataKey="value" radius={[6, 6, 0, 0]} barSize={40}>
                    <Cell fill="#16a34a" />
                    <Cell fill="#e11d48" />
                    <Cell fill="#111827" />
                </Bar>
            </BarChart>
        </ResponsiveContainer>
    );
}
