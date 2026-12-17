'use client';

import { Bar, BarChart, Cell, Pie, PieChart, ResponsiveContainer, XAxis, YAxis } from 'recharts';

interface SliceDatum {
    name: string;
    value: number;
}

export function StatusPie({ data, colors }: { data: SliceDatum[]; colors: Record<string, string> }) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <PieChart>
                <Pie data={data} innerRadius={45} outerRadius={60} paddingAngle={5} dataKey="value">
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={colors[entry.name] || '#cbd5e1'} />
                    ))}
                </Pie>
            </PieChart>
        </ResponsiveContainer>
    );
}

export function PriorityPie({ data, colors }: { data: SliceDatum[]; colors: Record<string, string> }) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <PieChart>
                <Pie data={data} innerRadius={0} outerRadius={60} dataKey="value">
                    {data.map((entry, index) => (
                        <Cell key={`cell-${index}`} fill={colors[entry.name] || '#cbd5e1'} />
                    ))}
                </Pie>
            </PieChart>
        </ResponsiveContainer>
    );
}

export function TeamLoadBar({ data }: { data: { name: string; count: number }[] }) {
    return (
        <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} layout="vertical">
                <XAxis type="number" hide />
                <YAxis dataKey="name" type="category" axisLine={false} tickLine={false} tick={{ fontSize: 8, fontWeight: 800, fill: '#64748b' }} width={60} />
                <Bar dataKey="count" fill="#334155" radius={[0, 4, 4, 0]} barSize={10} />
            </BarChart>
        </ResponsiveContainer>
    );
}
