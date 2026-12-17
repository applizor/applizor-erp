'use client';

import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatCurrency } from '@/lib/format';

const COLORS = ['#001C30', '#0ea5e9', '#f59e0b', '#ef4444', '#10b981'];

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
                    innerRadius={60}
                    outerRadius={80}
                    paddingAngle={5}
                    dataKey="value"
                >
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={COLORS[index % COLORS.length]} />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={{ borderRadius: '8px', border: 'none' }}
                    formatter={(val: any) => formatCurrency(Number(val), currency)}
                />
                <Legend
                    verticalAlign="bottom"
                    height={36}
                    formatter={(val: any) => <span className="text-[10px] font-black uppercase tracking-widest text-gray-500">{val}</span>}
                />
            </PieChart>
        </ResponsiveContainer>
    );
}
