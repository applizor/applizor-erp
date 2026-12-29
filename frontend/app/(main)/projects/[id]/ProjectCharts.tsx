'use client';

import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

interface SliceDatum {
    name: string;
    value: number;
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

export function StatusPie({ data, colors }: { data: SliceDatum[]; colors: Record<string, string> }) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <PieChart>
                <Pie
                    data={data}
                    innerRadius={48}
                    outerRadius={66}
                    paddingAngle={3}
                    cornerRadius={5}
                    strokeWidth={0}
                    dataKey="value"
                >
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={colors[entry.name] || '#cbd5e1'} />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    itemStyle={{ color: '#ffffff', fontWeight: 600 }}
                    labelStyle={{ color: '#cbd5e1', fontSize: '11px' }}
                />
            </PieChart>
        </ResponsiveContainer>
    );
}

export function PriorityPie({ data, colors }: { data: SliceDatum[]; colors: Record<string, string> }) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <PieChart>
                <Pie
                    data={data}
                    innerRadius={38}
                    outerRadius={66}
                    paddingAngle={2.5}
                    cornerRadius={4}
                    strokeWidth={0}
                    dataKey="value"
                >
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={colors[entry.name] || '#cbd5e1'} />
                    ))}
                </Pie>
                <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    itemStyle={{ color: '#ffffff', fontWeight: 600 }}
                    labelStyle={{ color: '#cbd5e1', fontSize: '11px' }}
                />
            </PieChart>
        </ResponsiveContainer>
    );
}

export function TeamLoadBar({ data }: { data: { name: string; count: number }[] }) {
    const maxCount = Math.max(...data.map((d) => d.count), 0);
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical" margin={{ left: 0, right: 12, top: 4, bottom: 4 }}>
                <XAxis type="number" hide />
                <YAxis
                    dataKey="name"
                    type="category"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fontSize: 11, fontWeight: 500, fill: '#475569' }}
                    width={96}
                />
                <Tooltip
                    contentStyle={TOOLTIP_STYLE}
                    itemStyle={{ color: '#f8fafc', fontWeight: 600 }}
                    labelStyle={{ color: '#cbd5e1', fontSize: '11px', marginBottom: '2px' }}
                    cursor={{ fill: 'rgba(17, 24, 39, 0.04)' }}
                />
                <Bar dataKey="count" radius={[0, 8, 8, 0]} barSize={10}>
                    {data.map((entry, idx) => (
                        <Cell
                            key={`cell-${entry.name}-${idx}`}
                            fill={entry.count === maxCount && maxCount > 0 ? '#111827' : '#cbd5e1'}
                        />
                    ))}
                </Bar>
            </BarChart>
        </ResponsiveContainer>
    );
}
