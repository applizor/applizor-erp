'use client';

import { Cell, Legend, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';
import { formatCurrency } from '@/lib/format';

interface CostBreakdownChartProps {
    data: { name: string; value: number; fill: string }[];
    currency: string;
}

const TOOLTIP_STYLE = {
    backgroundColor: '#111827',
    border: '1px solid rgba(255, 255, 255, 0.08)',
    borderRadius: '12px',
    boxShadow: '0 10px 24px -6px rgb(17 24 39 / 0.28)',
    fontSize: '12px',
    color: '#ffffff',
    padding: '8px 12px',
};

/** Lazy Recharts island for the project cost-breakdown donut. */
export default function CostBreakdownChart({ data, currency }: CostBreakdownChartProps) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <PieChart>
                <Pie
                    data={data}
                    cx="50%"
                    cy="50%"
                    innerRadius={56}
                    outerRadius={78}
                    paddingAngle={3}
                    cornerRadius={5}
                    strokeWidth={0}
                    dataKey="value"
                >
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={entry.fill} />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    itemStyle={{ color: '#ffffff', fontWeight: 600 }}
                    labelStyle={{ color: '#cbd5e1', fontSize: '11px' }}
                    formatter={(val: any) => formatCurrency(val, currency)}
                />
                <Legend
                    verticalAlign="bottom"
                    height={36}
                    formatter={(val: any) => <span className="text-xs font-medium text-slate-600">{val}</span>}
                />
            </PieChart>
        </ResponsiveContainer>
    );
}
