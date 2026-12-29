'use client';

import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

const tooltipStyle = {
  backgroundColor: '#111827',
  border: 'none',
  borderRadius: 10,
  fontSize: 11.5,
  color: '#ffffff',
  padding: '6px 10px',
};

export function ProjectDistributionChart({ data }: { data: { name: string; count: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data}>
        <defs>
          <linearGradient id="empColorCount" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#111827" stopOpacity={0.14} />
            <stop offset="95%" stopColor="#111827" stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: '#f8fafc' }} />
        <Area
          type="monotone"
          dataKey="count"
          stroke="#111827"
          fillOpacity={1}
          fill="url(#empColorCount)"
          strokeWidth={2}
        />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function TaskStatusPie({
  stats,
}: {
  stats?: { total?: number; completed?: number; inProgress?: number; overdue?: number };
}) {
  const slices = [
    { name: 'Completed', value: stats?.completed || 0, color: '#111827' },
    { name: 'In Progress', value: stats?.inProgress || 0, color: '#64748b' },
    { name: 'Overdue', value: stats?.overdue || 0, color: '#be123c' },
    {
      name: 'Other',
      value: Math.max(
        0,
        (stats?.total || 0) - (stats?.completed || 0) - (stats?.inProgress || 0) - (stats?.overdue || 0),
      ),
      color: '#cbd5e1',
    },
  ].filter((d) => d.value > 0);

  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={slices}
          dataKey="value"
          nameKey="name"
          innerRadius={44}
          outerRadius={70}
          paddingAngle={2}
          stroke="none"
        >
          {slices.map((entry) => (
            <Cell key={entry.name} fill={entry.color} />
          ))}
        </Pie>
        <Tooltip contentStyle={tooltipStyle} itemStyle={{ color: '#f8fafc' }} />
      </PieChart>
    </ResponsiveContainer>
  );
}
