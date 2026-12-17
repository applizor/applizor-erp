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
  backgroundColor: '#0f172a',
  border: 'none',
  borderRadius: 8,
  fontSize: 11,
  fontWeight: 700,
  boxShadow: '0 12px 32px rgba(15,23,42,0.25)',
};

const FALLBACK_COLORS = ['#0b4d6e', '#3a8da1', '#0284c7', '#059669', '#d97706', '#6366f1', '#e11d48', '#64748b'];

type FormatValue = (value: number) => string;

/**
 * Horizontal count distribution for status buckets coming from
 * GET /dashboard/summary (projects.byStatus / tasks.byStatus).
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
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
        <XAxis
          type="number"
          allowDecimals={false}
          tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 700 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={92}
          tick={{ fontSize: 10, fill: '#64748b', fontWeight: 800 }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: any) => [String(value), 'Count']}
        />
        <Bar dataKey="count" radius={[0, 4, 4, 0]} maxBarSize={22}>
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
 * Monthly revenue (invoiced, area) vs collections (cash received, bars)
 * from GET /dashboard/summary → revenueByMonth.
 */
export function RevenueCollectionsChart({
  data,
  formatValue,
}: {
  data: { month: string; revenue: number; collections: number }[];
  formatValue: FormatValue;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <ComposedChart data={data} margin={{ top: 12, right: 12, left: -8, bottom: 0 }}>
        <defs>
          <linearGradient id="dashRevenueFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#0284c7" stopOpacity={0.22} />
            <stop offset="100%" stopColor="#0284c7" stopOpacity={0} />
          </linearGradient>
          <linearGradient id="dashCollectionsFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#10b981" stopOpacity={0.95} />
            <stop offset="100%" stopColor="#047857" stopOpacity={0.9} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" vertical={false} />
        <XAxis
          dataKey="month"
          tick={{ fontSize: 10, fontWeight: 700, fill: '#64748b' }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 10, fontWeight: 700, fill: '#64748b' }}
          axisLine={false}
          tickLine={false}
          width={52}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          labelStyle={{ color: '#94a3b8', marginBottom: 4 }}
          formatter={(value: any, name: any) => [formatValue(Number(value) || 0), String(name)]}
        />
        <Legend wrapperStyle={{ fontSize: 10, fontWeight: 800, textTransform: 'uppercase', paddingTop: 8 }} />
        <Area
          type="monotone"
          dataKey="revenue"
          name="Revenue"
          stroke="#0284c7"
          fill="url(#dashRevenueFill)"
          strokeWidth={2.5}
        />
        <Bar
          dataKey="collections"
          name="Collections"
          fill="url(#dashCollectionsFill)"
          radius={[6, 6, 0, 0]}
          maxBarSize={22}
        />
      </ComposedChart>
    </ResponsiveContainer>
  );
}

/**
 * Lead counts per pipeline stage from GET /dashboard/summary → leadPipeline
 * (backend already returns stages in pipeline order).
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
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 16, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
        <XAxis
          type="number"
          allowDecimals={false}
          tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 700 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="stage"
          width={86}
          tick={{ fontSize: 10, fill: '#64748b', fontWeight: 800 }}
          axisLine={false}
          tickLine={false}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: any) => [String(value), 'Leads']}
        />
        <Bar dataKey="count" radius={[0, 4, 4, 0]} maxBarSize={22}>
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
 * Top clients by invoiced total from GET /dashboard/summary → topClients.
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
      <BarChart data={data} layout="vertical" margin={{ left: 8, right: 20, top: 4, bottom: 4 }}>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" horizontal={false} />
        <XAxis
          type="number"
          tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 700 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          type="category"
          dataKey="name"
          width={108}
          tick={{ fontSize: 10, fill: '#64748b', fontWeight: 800 }}
          axisLine={false}
          tickLine={false}
          tickFormatter={(value: any) => {
            const label = String(value);
            return label.length > 16 ? `${label.slice(0, 15)}…` : label;
          }}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: any) => [formatValue(Number(value) || 0), 'Billed']}
        />
        <Bar dataKey="billed" fill="#0b4d6e" radius={[0, 4, 4, 0]} maxBarSize={22} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/**
 * Outstanding receivables per aging bucket from GET /dashboard/summary → receivablesAging.
 */
export function ReceivablesAgingChart({
  data,
  formatValue,
}: {
  data: { bucket: string; amount: number; count: number }[];
  formatValue: FormatValue;
}) {
  return (
    <ResponsiveContainer width="100%" height="100%">
      <BarChart data={data} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
        <defs>
          <linearGradient id="dashAgingFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#f59e0b" stopOpacity={0.95} />
            <stop offset="100%" stopColor="#b45309" stopOpacity={0.9} />
          </linearGradient>
        </defs>
        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" vertical={false} />
        <XAxis
          dataKey="bucket"
          tick={{ fontSize: 10, fill: '#64748b', fontWeight: 800 }}
          axisLine={false}
          tickLine={false}
        />
        <YAxis
          tick={{ fontSize: 10, fill: '#94a3b8', fontWeight: 700 }}
          axisLine={false}
          tickLine={false}
          width={52}
        />
        <Tooltip
          contentStyle={tooltipStyle}
          formatter={(value: any, _name: any, item: any) => {
            const count = Number(item?.payload?.count) || 0;
            return [
              `${formatValue(Number(value) || 0)} · ${count} ${count === 1 ? 'invoice' : 'invoices'}`,
              'Outstanding',
            ];
          }}
        />
        <Bar dataKey="amount" name="Outstanding" fill="url(#dashAgingFill)" radius={[4, 4, 0, 0]} maxBarSize={38} />
      </BarChart>
    </ResponsiveContainer>
  );
}
