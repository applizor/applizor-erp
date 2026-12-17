'use client';

import { Area, AreaChart, Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from 'recharts';

export function ProjectDistributionChart({ data }: { data: { name: string; count: number }[] }) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <AreaChart data={data}>
        <defs>
          <linearGradient id="colorCount" x1="0" y1="0" x2="0" y2="1">
            <stop offset="5%" stopColor="#0ea5e9" stopOpacity={0.1} />
            <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0} />
          </linearGradient>
        </defs>
        <Area type="monotone" dataKey="count" stroke="#0ea5e9" fillOpacity={1} fill="url(#colorCount)" strokeWidth={3} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

export function TaskStatusPie({ stats }: { stats?: { total?: number; completed?: number; inProgress?: number; overdue?: number } }) {
  const slices = [
    { name: 'Completed', value: stats?.completed || 0, color: '#059669' },
    { name: 'In Progress', value: stats?.inProgress || 0, color: '#d97706' },
    { name: 'Overdue', value: stats?.overdue || 0, color: '#e11d48' },
    {
      name: 'Other',
      value: Math.max(
        0,
        (stats?.total || 0) - (stats?.completed || 0) - (stats?.inProgress || 0) - (stats?.overdue || 0)
      ),
      color: '#64748b',
    },
  ].filter((d) => d.value > 0);

  return (
    <ResponsiveContainer width="100%" height="100%">
      <PieChart>
        <Pie
          data={slices}
          dataKey="value"
          nameKey="name"
          innerRadius={40}
          outerRadius={70}
          paddingAngle={2}
        >
          {slices.map((entry) => (
            <Cell key={entry.name} fill={entry.color} />
          ))}
        </Pie>
        <Tooltip />
      </PieChart>
    </ResponsiveContainer>
  );
}
