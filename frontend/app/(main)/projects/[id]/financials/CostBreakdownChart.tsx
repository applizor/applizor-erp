'use client';

import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatCurrency } from '@/lib/format';

interface CostBreakdownChartProps {
    data: { name: string; value: number; fill: string }[];
    currency: string;
}

/** Lazy Recharts island for the project cost-breakdown donut. */
export default function CostBreakdownChart({ data, currency }: CostBreakdownChartProps) {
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
                        <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={{ borderRadius: '8px', border: 'none' }}
                    formatter={(val: any) => formatCurrency(val, currency)}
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
