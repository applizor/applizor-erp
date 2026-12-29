'use client';

import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatCurrency } from '@/lib/format';

const COLORS = ['#111827', '#2563eb', '#16a34a', '#7c3aed', '#ea580c'];

interface BalanceSheetChartProps {
    data: { name: string; value: number }[];
    currency: string;
}

/** Recharts island for the balance-sheet distribution pie (lazy-loaded from the page). */
export default function BalanceSheetChart({ data, currency }: BalanceSheetChartProps) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <PieChart>
                <Pie
                    data={data}
                    cx="50%"
                    cy="50%"
                    innerRadius={58}
                    outerRadius={80}
                    paddingAngle={4}
                    dataKey="value"
                >
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={{ borderRadius: '14px', border: '1px solid rgba(15,23,42,0.08)', boxShadow: '0 14px 32px -12px rgba(15,23,42,0.18)' }}
                    formatter={(val: any) => formatCurrency(Number(val), currency)}
                />
                <Legend
                    verticalAlign="bottom"
                    height={36}
                    formatter={(val: any) => <span className="text-[12px] font-medium text-[#475569]">{val}</span>}
                />
            </PieChart>
        </ResponsiveContainer>
    );
}
