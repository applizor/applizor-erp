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
            <BarChart data={data} margin={{ top: 20, right: 30, left: 20, bottom: 5 }}>
                <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#f1f5f9" />
                <XAxis dataKey="name" axisLine={false} tickLine={false} fontSize={10} fontWeight="bold" />
                <YAxis hide />
                <Tooltip
                    contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 10px 15px -3px rgb(0 0 0 / 0.1)' }}
                    formatter={(val: any) => [formatCurrency(Number(val), currency), '']}
                />
                <Bar dataKey="value" radius={[4, 4, 0, 0]} barSize={40}>
                    <Cell fill="#10b981" />
                    <Cell fill="#ef4444" />
                    <Cell fill="#001C30" />
                </Bar>
            </BarChart>
        </ResponsiveContainer>
    );
}
