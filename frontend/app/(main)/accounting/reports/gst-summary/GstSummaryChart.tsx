'use client';

import { Bar, BarChart, CartesianGrid, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import { formatCurrency } from '@/lib/format';

interface GstSummaryChartProps {
    data: { name: string; Output: number; Input: number }[];
    currency: string;
}

/** Lazy Recharts island for the GST input-vs-output comparison. */
export default function GstSummaryChart({ data, currency }: GstSummaryChartProps) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 16, right: 20, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e2e8f0" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} fontSize={11} fontWeight={500} tick={{ fill: '#64748b' }} />
                <YAxis hide />
                <Tooltip
                    contentStyle={{ borderRadius: '14px', border: '1px solid rgba(15,23,42,0.08)', boxShadow: '0 14px 32px -12px rgba(15,23,42,0.18)' }}
                    formatter={(v: any) => formatCurrency(Number(v), currency)}
                />
                <Legend formatter={(val: any) => <span className="text-[12px] font-medium text-[#475569]">{val}</span>} />
                <Bar dataKey="Output" fill="#111827" radius={[6, 6, 0, 0]} barSize={28} />
                <Bar dataKey="Input" fill="#16a34a" radius={[6, 6, 0, 0]} barSize={28} />
            </BarChart>
        </ResponsiveContainer>
    );
}
