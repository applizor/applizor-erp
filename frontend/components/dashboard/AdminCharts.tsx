'use client';

import {
  Area,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';

const tooltipStyle = {
  backgroundColor: '#111827',
  border: 'none',
  borderRadius: 12,
  fontSize: 11.5,
  fontWeight: 500,
  color: '#ffffff',
  boxShadow: '0 10px 24px -6px rgba(17, 24, 39, 0.45)',
  padding: '8px 12px',
};

const FALLBACK_COLORS = ['#111827', '#334155', '#64748b', '#94a3b8', '#c2410c', '#6d28d9', '#be123c', '#15803d'];

type FormatValue = (value: number) => string;

function prettyLabel(raw: string): string {
  return String(raw || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/**
 * Horizontal count distribution for status buckets coming from
 * GET /dashboard/summary (invoices / projects / tasks).
 */
export function StatusCountChart({
  data,
  colors,
}: {
  data: { name: string; count: number }[];
  colors?: Record<string, string>;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ left: 4, right: 12, top: 2, bottom: 2 }}>
        <CartesianGrid strokeDasharray="3 4" stroke="rgba(15,23,42,0.06)" horizontal={false} />
        <XAxis
          type="number"
          allowDecimals={false}
          tick={{ fontSize: 10.5, fill: '#64748b', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={80}
          tickFormatter={prettyLabel}
          tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          itemStyle={{ color: '#f8fafc' }}
          labelStyle={{ color: '#cbd5e1', marginBottom: 2, fontWeight: 500 }}
          labelFormatter={(label) => prettyLabel(String(label ?? ''))}
          cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
          formatter={(value: any) => [String(value), 'Count']}
        />
        <Bar dataKey="count" radius={[0, 8, 8, 0]} maxBarSize={16}>
          {data.map((entry, index) => (
            <Cell
              key={entry.name}
              fill={colors?.[entry.name] || FALLBACK_COLORS[index % FALLBACK_COLORS.length]}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Monthly revenue (area trend) vs collections (monochrome slate bars w/ jet-black hero peak).
 */
export function RevenueCollectionsChart({
  data,
  formatValue,
}: {
  data: { month: string; revenue: number; collections: number }[];
  formatValue: FormatValue;
}) {
  const peakIdx = data.reduce(
    (best, row, idx, arr) => (row.collections >= arr[best].collections ? idx : best),
    0,
  );

  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 10, right: 10, left: -8, bottom: 0 }}>
        <defs>
          <linearGradient id="dashRevenueFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#111827" stopOpacity={0.12} />
            <stop offset="100%" stopColor="#111827" stopOpacity={0.01} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 4" stroke="rgba(15,23,42,0.06)" vertical={false} />
        <XAxis
          dataKey="month"
          tick={{ fontSize: 11, fontWeight: 500, fill: '#64748b' }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 11, fontWeight: 500, fill: '#64748b' }}
          axisLine={false}
          tickLine={false}
          width={56}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          itemStyle={{ color: '#f8fafc' }}
          labelStyle={{ color: '#cbd5e1', marginBottom: 4, fontWeight: 600 }}
          cursor={{ fill: 'rgba(15, 23, 42, 0.035)' }}
          formatter={(value: any, name: any) => [formatValue(Number(value) || 0), String(name)]}
        />
        <Legend wrapperStyle={{ fontSize: 11.5, fontWeight: 500, paddingTop: 8, color: '#475569' }} />
        <Area
          type="monotone"
          dataKey="revenue"
          name="Revenue"
          stroke="#111827"
          fill="url(#dashRevenueFill)"
          strokeWidth={2}
        />
        <Bar dataKey="collections" name="Collections" radius={[8, 8, 2, 2]} maxBarSize={26}>
          {data.map((entry, index) => (
            <Cell
              key={entry.month}
              fill={index === peakIdx && entry.collections > 0 ? '#111827' : '#cbd5e1'}
            />
          ))}
        </Bar>
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/**
 * Lead counts per pipeline stage (kept exported for any secondary consumers).
 */
export function LeadPipelineChart({
  data,
  colors,
}: {
  data: { stage: string; count: number }[];
  colors?: Record<string, string>;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ left: 6, right: 16, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 4" stroke="rgba(15,23,42,0.06)" horizontal={false} />
        <XAxis
          type="number"
          allowDecimals={false}
          tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="stage"
          width={86}
          tickFormatter={prettyLabel}
          tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          itemStyle={{ color: '#f8fafc' }}
          labelStyle={{ color: '#cbd5e1' }}
          labelFormatter={(label) => prettyLabel(String(label ?? ''))}
          cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
          formatter={(value: any) => [String(value), 'Leads']}
        />
        <Bar dataKey="count" radius={[0, 8, 8, 0]} maxBarSize={20}>
          {data.map((entry, index) => (
            <Cell
              key={entry.stage}
              fill={colors?.[entry.stage] || FALLBACK_COLORS[index % FALLBACK_COLORS.length]}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Top clients by invoiced total (kept exported for reuse).
 */
export function TopClientsChart({
  data,
  formatValue,
}: {
  data: { name: string; billed: number }[];
  formatValue: FormatValue;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} layout="vertical" margin={{ left: 6, right: 20, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 4" stroke="rgba(15,23,42,0.06)" horizontal={false} />
        <XAxis
          type="number"
          tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={108}
          tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value: any) => {
            const label = String(value);
            return label.length > 16 ? `${label.slice(0, 15)}…` : label;
          }}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          itemStyle={{ color: '#f8fafc' }}
          labelStyle={{ color: '#cbd5e1' }}
          cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
          formatter={(value: any) => [formatValue(Number(value) || 0), 'Billed']}
        />
        <Bar dataKey="billed" fill="#111827" radius={[0, 8, 8, 0]} maxBarSize={20} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Outstanding receivables per aging bucket (slate bars w/ highest bucket in jet black).
 */
export function ReceivablesAgingChart({
  data,
  formatValue,
}: {
  data: { bucket: string; amount: number; count: number }[];
  formatValue: FormatValue;
}) {
  const peakIdx = data.reduce((best, row, idx, arr) => (row.amount >= arr[best].amount ? idx : best), 0);

  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 10, right: 8, left: -8, bottom: 0 }}>
        <CartesianGrid strokeDasharray="3 4" stroke="rgba(15,23,42,0.06)" vertical={false} />
        <XAxis
          dataKey="bucket"
          tick={{ fontSize: 11, fill: '#334155', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 11, fill: '#64748b', fontWeight: 500 }}
          axisLine={false}
          tickLine={false}
          width={56}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          itemStyle={{ color: '#f8fafc' }}
          labelStyle={{ color: '#cbd5e1' }}
          cursor={{ fill: 'rgba(15, 23, 42, 0.04)' }}
          formatter={(value: any, _name: any, item: any) => {
            const count = Number(item?.payload?.count) || 0;
            return [
              `${formatValue(Number(value) || 0)} · ${count} ${count === 1 ? 'invoice' : 'invoices'}`,
              'Outstanding',
            ];
          }}
        />
        <Bar dataKey="amount" name="Outstanding" radius={[8, 8, 2, 2]} maxBarSize={42}>
          {data.map((entry, idx) => (
            <Cell
              key={entry.bucket}
              fill={idx === peakIdx && entry.amount > 0 ? '#111827' : '#cbd5e1'}
            />
          ))}
        </Bar>
      </BarChart>
    </ResponsiveContainer>
  );
}
