'use client';

import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';

interface SliceDatum {
    name: string;
    value: number;
}

const TOOLTIP_STYLE = {
    backgroundColor: '#ffffff',
    border: '1px solid #e2e8f0',
    borderRadius: '8px',
    boxShadow: '0 8px 20px -4px rgb(15 23 42 / 0.1)',
    fontSize: '12px',
    color: '#0f172a',
    padding: '6px 10px',
};

export function StatusPie({ data, colors }: { data: SliceDatum[]; colors: Record<string, string> }) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <PieChart>
                <Pie
                    data={data}
                    innerRadius={48}
                    outerRadius={64}
                    paddingAngle={3}
                    strokeWidth={0}
                    dataKey="value"
                >
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={colors[entry.name] || '#cbd5e1'} />
                    ))}
                </Pie>
                <Tooltip contentStyle={TOOLTIP_STYLE} />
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
                    innerRadius={36}
                    outerRadius={64}
                    paddingAngle={2}
                    strokeWidth={0}
                    dataKey="value"
                >
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={colors[entry.name] || '#cbd5e1'} />
                    ))}
                </Pie>
                <Tooltip contentStyle={TOOLTIP_STYLE} />
            </PieChart>
        </ResponsiveContainer>
    );
}

export function TeamLoadBar({ data }: { data: { name: string; count: number }[] }) {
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
                    width={92}
                />
                <Tooltip contentStyle={TOOLTIP_STYLE} cursor={{ fill: 'rgb(15 23 42 / 0.04)' }} />
                <Bar dataKey="count" fill="#0b4d6e" radius={[0, 6, 6, 0]} barSize={12} />
            </BarChart>
        </ResponsiveContainer>
    );
}
