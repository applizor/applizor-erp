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
            <BarChart data={data} margin={{ top: 20, right: 30, left: 0, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} fontSize={10} fontWeight="bold" />
                <YAxis hide />
                <Tooltip
                    contentStyle={{ borderRadius: '8px', border: 'none' }}
                    formatter={(v: any) => formatCurrency(Number(v), currency)}
                />
                <Legend />
                <Bar dataKey="Output" fill="#ef4444" radius={[4, 4, 0, 0]} barSize={30} />
                <Bar dataKey="Input" fill="#10b981" radius={[4, 4, 0, 0]} barSize={30} />
            </BarChart>
        </ResponsiveContainer>
    );
}
