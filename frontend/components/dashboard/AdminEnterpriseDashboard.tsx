'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowUpRight,
  BarChart3,
  Briefcase,
  ChevronRight,
  FileText,
  RefreshCw,
  TrendingUp,
  Users,
  Wallet,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { dashboardApi, type DashboardPeriod } from '@/lib/api/dashboard';
import { useCurrency } from '@/context/CurrencyContext';
import { DashboardSkeleton } from '@/components/skeletons/DashboardSkeleton';

// Recharts loads lazily only for the main composed/aging/status charts.
const chartLoading = () => (
  <div className="h-full w-full animate-pulse rounded-xl bg-slate-900/[0.04]" aria-hidden="true" />
);
const StatusCountChart = dynamic(() => import('./AdminCharts').then((m) => m.StatusCountChart), {
  ssr: false,
  loading: chartLoading,
});
const RevenueCollectionsChart = dynamic(
  () => import('./AdminCharts').then((m) => m.RevenueCollectionsChart),
  { ssr: false, loading: chartLoading },
);
const ReceivablesAgingChart = dynamic(
  () => import('./AdminCharts').then((m) => m.ReceivablesAgingChart),
  { ssr: false, loading: chartLoading },
);

const PERIOD_OPTIONS: { value: DashboardPeriod; label: string }[] = [
  { value: '6m', label: '6M' },
  { value: '12m', label: '12M' },
  { value: 'ytd', label: 'YTD' },
];

const AGING_LABELS: Record<string, string> = {
  '0-30': '0–30d',
  '31-60': '31–60d',
  '61-90': '61–90d',
  '91+': '91+d',
};

const STATUS_COLORS: Record<string, string> = {
  paid: '#111827',
  sent: '#475569',
  overdue: '#be123c',
  partial: '#c2410c',
  draft: '#94a3b8',
  cancelled: '#cbd5e1',
  active: '#111827',
  completed: '#334155',
  'on-hold': '#c2410c',
  on_hold: '#c2410c',
  planning: '#94a3b8',
  archived: '#cbd5e1',
  todo: '#94a3b8',
  'in-progress': '#334155',
  in_progress: '#334155',
  in_review: '#6d28d9',
  review: '#6d28d9',
  blocked: '#be123c',
  done: '#15803d',
  new: '#1d4ed8',
  contacted: '#475569',
  qualified: '#111827',
  proposal: '#c2410c',
  negotiation: '#6d28d9',
  won: '#15803d',
  lost: '#be123c',
};

type StatusRow = { name: string; count: number };

function toStatusRows(byStatus?: Record<string, number> | null): StatusRow[] {
  if (!byStatus) return [];
  return Object.entries(byStatus)
    .map(([name, count]) => ({ name, count: Number(count) || 0 }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
}

function monthLabel(key: string): string {
  const [year, month] = String(key).split('-').map(Number);
  if (!year || !month) return String(key);
  return new Date(year, month - 1, 1).toLocaleString('en', { month: 'short', year: '2-digit' });
}

function prettyLabel(raw: string): string {
  return String(raw || '')
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

/** Lightweight inline SVG area sparkline with dotted target line + floating dark tooltip pill. */
function HeroSparkline({
  points,
  tooltipLabel,
}: {
  points: number[];
  tooltipLabel: string;
}) {
  const series = points.length >= 2 ? points : points.length === 1 ? [points[0], points[0]] : [0, 0];
  const width = 320;
  const height = 74;
  const padX = 6;
  const padY = 10;
  const maxVal = Math.max(...series, 1);
  const minVal = Math.min(...series, 0);
  const span = Math.max(maxVal - minVal, 1);
  const avgVal = series.reduce((a, b) => a + b, 0) / series.length;

  const coords = series.map((v, i) => {
    const x = padX + (i / (series.length - 1)) * (width - padX * 2);
    const y = padY + (1 - (v - minVal) / span) * (height - padY * 2);
    return { x, y, v };
  });

  const linePath = coords
    .map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`)
    .join(' ');
  const areaPath = `${linePath} L ${coords[coords.length - 1].x.toFixed(1)} ${height} L ${coords[0].x.toFixed(1)} ${height} Z`;
  const targetY = padY + (1 - (avgVal - minVal) / span) * (height - padY * 2);

  let peak = coords[coords.length - 1];
  for (const c of coords) {
    if (c.v >= peak.v) peak = c;
  }

  return (
    <div className="relative w-full h-[84px]">
      <svg viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" className="w-full h-full overflow-visible" aria-hidden="true">
        <defs>
          <linearGradient id="heroSparkFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#111827" stopOpacity="0.16" />
            <stop offset="100%" stopColor="#111827" stopOpacity="0.01" />
          </linearGradient>
        </defs>
        <line
          x1={padX}
          y1={targetY}
          x2={width - padX}
          y2={targetY}
          stroke="#94a3b8"
          strokeDasharray="3 4"
          strokeWidth="1"
        />
        <path d={areaPath} fill="url(#heroSparkFill)" />
        <path d={linePath} fill="none" stroke="#111827" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        <circle cx={peak.x} cy={peak.y} r="4" fill="#111827" stroke="#ffffff" strokeWidth="2" />
      </svg>
      <div className="pointer-events-none absolute top-0 right-1 px-2 py-0.5 rounded-md bg-[#111827] text-white text-[10.5px] font-medium tabular-nums shadow-[0_6px_14px_-4px_rgba(17,24,39,0.45)]">
        {tooltipLabel}
      </div>
    </div>
  );
}

/** Inline micro bar chart built purely from CSS divs (zero Recharts overhead). */
function MicroBars({ values }: { values: { label: string; value: number }[] }) {
  const maxVal = Math.max(...values.map((v) => v.value), 1);
  const peakIdx = values.reduce((best, cur, idx, arr) => (cur.value >= arr[best].value ? idx : best), 0);

  return (
    <div className="flex items-end gap-1.5 h-10 pt-1" aria-hidden="true">
      {values.map((v, i) => {
        const pct = v.value > 0 ? Math.max(18, Math.round((v.value / maxVal) * 100)) : 12;
        const isPeak = i === peakIdx && v.value > 0;
        return (
          <div key={v.label} className="flex-1 flex flex-col items-center gap-1 h-full justify-end">
            <div
              className={`w-full rounded-full transition-colors ${
                isPeak ? 'bg-[#111827]' : v.value > 0 ? 'bg-slate-900/20' : 'bg-slate-900/[0.07]'
              }`}
              style={{ height: `${pct}%` }}
            />
          </div>
        );
      })}
    </div>
  );
}

/** Inline dot-matrix capacity strip scaled honestly to active headcount. */
function MicroDotMatrix({ active, total }: { active: number; total: number }) {
  const slots = 16;
  const filled = total > 0 ? Math.min(slots, Math.max(active > 0 ? 1 : 0, Math.round((active / Math.max(total, 1)) * slots))) : 0;
  return (
    <div className="grid grid-cols-8 gap-1.5 pt-2" aria-hidden="true">
      {Array.from({ length: slots }).map((_, idx) => (
        <span
          key={idx}
          className={`h-2 rounded-full ${
            idx < filled ? (idx === filled - 1 ? 'bg-[#111827]' : 'bg-slate-900/35') : 'bg-slate-900/[0.08]'
          }`}
        />
      ))}
    </div>
  );
}

function SectionCard({
  title,
  subtitle,
  badge,
  action,
  empty = false,
  emptyLabel,
  heightClass,
  className = '',
  children,
}: {
  title: string;
  subtitle?: string;
  badge?: string;
  action?: ReactNode;
  empty?: boolean;
  emptyLabel?: string;
  heightClass?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`ent-card p-5 flex flex-col ${className}`}>
      <div className="flex items-start justify-between gap-3 mb-4">
        <div className="min-w-0">
          <h2 className="text-[14.5px] font-semibold text-[#0f172a] tracking-[-0.015em] leading-snug truncate">
            {title}
          </h2>
          {subtitle && (
            <p className="text-[12px] text-[#64748b] font-normal mt-0.5 truncate">{subtitle}</p>
          )}
        </div>
        <div className="flex items-center gap-2 shrink-0">
          {badge && (
            <span className="ent-badge ent-badge-neutral tabular-nums">{badge}</span>
          )}
          {action}
        </div>
      </div>
      <div className={heightClass ? `${heightClass} w-full` : 'flex-1 w-full'}>
        {empty ? (
          <div className="h-full min-h-[160px] flex items-center justify-center text-center px-4 text-[12.5px] text-[#64748b] bg-white/45 rounded-xl border border-dashed border-slate-900/[0.12]">
            {emptyLabel || 'No data for this period'}
          </div>
        ) : (
          children
        )}
      </div>
    </section>
  );
}

export default function AdminEnterpriseDashboard() {
  const { formatCurrency } = useCurrency();
  const [period, setPeriod] = useState<DashboardPeriod>('12m');

  const { data: summary, isPending, isError, isFetching, refetch } = useQuery({
    queryKey: ['dashboard-summary', period],
    queryFn: () => dashboardApi.getSummary(period),
    placeholderData: keepPreviousData,
  });

  const invoiceRows = useMemo(() => toStatusRows(summary?.invoices?.byStatus), [summary]);
  const projectRows = useMemo(() => toStatusRows(summary?.projects?.byStatus), [summary]);
  const taskRows = useMemo(() => toStatusRows(summary?.tasks?.byStatus), [summary]);

  const revenueRows = useMemo(
    () =>
      (summary?.revenueByMonth ?? []).map((row) => ({
        month: monthLabel(row.month),
        revenue: Number(row.revenue) || 0,
        collections: Number(row.collections) || 0,
      })),
    [summary],
  );
  const revenueIsEmpty = revenueRows.every((row) => row.revenue === 0 && row.collections === 0);
  const totalRevenue = useMemo(() => revenueRows.reduce((sum, r) => sum + r.revenue, 0), [revenueRows]);
  const totalCollections = useMemo(() => revenueRows.reduce((sum, r) => sum + r.collections, 0), [revenueRows]);
  const collectionRate = totalRevenue > 0 ? Math.min(100, Math.round((totalCollections / totalRevenue) * 100)) : 0;

  const leadRows = useMemo(
    () =>
      (summary?.leadPipeline ?? [])
        .map((row) => ({ stage: row.stage, count: Number(row.count) || 0 }))
        .filter((row) => row.count > 0),
    [summary],
  );
  const leadTotal = leadRows.reduce((sum, row) => sum + row.count, 0);

  const clientRows = useMemo(
    () =>
      (summary?.topClients ?? []).map((row) => ({
        name: row.name || 'Unknown',
        billed: Number(row.billed) || 0,
      })),
    [summary],
  );
  const maxClientBilled = Math.max(...clientRows.map((c) => c.billed), 1);

  const agingRows = useMemo(
    () =>
      (summary?.receivablesAging ?? []).map((row) => ({
        bucket: AGING_LABELS[row.bucket] ?? row.bucket,
        amount: Number(row.amount) || 0,
        count: Number(row.count) || 0,
      })),
    [summary],
  );
  const agingTotal = agingRows.reduce((sum, row) => sum + row.amount, 0);

  if (isPending) return <DashboardSkeleton />;

  if (isError || !summary) {
    return (
      <div className="ent-card p-10 flex flex-col items-center justify-center text-center gap-3">
        <div className="w-12 h-12 rounded-full bg-[#fdecec] text-[#be123c] flex items-center justify-center">
          <AlertTriangle size={22} />
        </div>
        <h2 className="text-[15px] font-semibold text-[#0f172a]">Dashboard summary unavailable</h2>
        <p className="text-[12.5px] text-[#64748b] max-w-md">
          The aggregate summary could not be loaded. Retry the request — no placeholder numbers are shown.
        </p>
        <button onClick={() => refetch()} className="btn-primary mt-2 gap-2">
          <RefreshCw size={13} className={isFetching ? 'animate-spin' : ''} /> Retry
        </button>
      </div>
    );
  }

  const pendingInvoices = Number(summary.invoices?.pendingCount) || 0;
  const totalDue = Number(summary.invoices?.totalDue) || 0;
  const openTasks = Number(summary.tasks?.open) || 0;
  const totalTasks = Object.values(summary.tasks?.byStatus ?? {}).reduce(
    (sum, count) => sum + (Number(count) || 0),
    0,
  );
  const completedTasks = Number(summary.tasks?.byStatus?.done) || 0;
  const totalProjects = Number(summary.projects?.total) || 0;
  const activeClients = Number(summary.clients) || 0;
  const activeEmployees = Number(summary.employeesActive) || 0;
  const leadsOpen = Number(summary.leadsOpen) || 0;
  const receivables = Number(summary.financialPulse?.receivables) || 0;
  const netIncome = Number(summary.financialPulse?.netIncome) || 0;
  const gstPayable = Number(summary.financialPulse?.gstPayable) || 0;

  const latestRevenuePoint = revenueRows.length > 0 ? revenueRows[revenueRows.length - 1] : null;
  const sparkPoints = revenueRows.map((r) => r.revenue);
  const compactNetIncome = formatCurrency(netIncome).replace(/\.00$/, '');
  const compactTotalDue = formatCurrency(totalDue).replace(/\.00$/, '');

  return (
    <div className="animate-fade-in pb-6 space-y-5">
      {/* Whisper-clean Dashboard Title Row (directly on Aurora mesh) */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pt-1">
        <div>
          <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#0f172a] leading-tight">
            Overview
          </h1>
          <p className="text-[13px] text-[#64748b] mt-0.5">
            Finance, CRM pipeline, and project delivery at a glance
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Reporting period" className="ent-seg-tabs">
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                data-active={period === opt.value}
                aria-pressed={period === opt.value}
                onClick={() => setPeriod(opt.value)}
                className="ent-seg-tab"
              >
                {opt.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={() => refetch()}
            className="w-8 h-8 rounded-full bg-white/88 border border-white shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)] flex items-center justify-center text-[#475569] hover:text-[#0f172a] hover:bg-white transition-colors"
            title="Refresh summary"
            aria-label="Refresh dashboard summary"
          >
            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} />
          </button>

          <Link href="/accounting/reports/profit-loss" className="btn-primary gap-1.5 h-9">
            Full reports
            <ArrowUpRight size={14} />
          </Link>
        </div>
      </div>

      {/* Row 1 — Slide 03 Hero Card + 2×2 Micro-Chart KPI Bento */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Hero Net Income Card */}
        <section className="lg:col-span-5 ent-card ent-hero-tint p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[12.5px] font-medium text-[#475569]">Net income</p>
              <p className="text-[32px] font-semibold tracking-[-0.035em] text-[#0f172a] tabular-nums leading-tight mt-1">
                {compactNetIncome}
              </p>
            </div>
            <span className={`ent-badge ${netIncome >= 0 ? 'ent-badge-success' : 'ent-badge-danger'}`}>
              <span className={`w-1.5 h-1.5 rounded-full ${netIncome >= 0 ? 'bg-[#16a34a]' : 'bg-[#e11d48]'}`} />
              {netIncome >= 0 ? 'Positive' : 'Deficit'}
            </span>
          </div>

          <HeroSparkline
            points={sparkPoints}
            tooltipLabel={
              latestRevenuePoint
                ? `${latestRevenuePoint.month}: ${formatCurrency(latestRevenuePoint.revenue).replace(/\.00$/, '')}`
                : 'No billing yet'
            }
          />

          <div className="grid grid-cols-2 gap-3 pt-3 border-t border-slate-900/[0.06]">
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">Receivables</p>
              <p className="text-[14.5px] font-semibold text-[#0f172a] tabular-nums mt-0.5">
                {formatCurrency(receivables).replace(/\.00$/, '')}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">GST payable</p>
              <p className="text-[14.5px] font-semibold text-[#0f172a] tabular-nums mt-0.5">
                {formatCurrency(gstPayable).replace(/\.00$/, '')}
              </p>
            </div>
          </div>
        </section>

        {/* 2×2 Micro-Chart KPI Grid */}
        <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
          {/* 1. Outstanding AR */}
          <Link href="/invoices" className="ent-card ent-card-interactive p-4 flex flex-col justify-between gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Outstanding AR</p>
                <p className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a] tabular-nums mt-0.5">
                  {compactTotalDue}
                </p>
              </div>
              <span className="ent-badge ent-badge-warning tabular-nums">
                {pendingInvoices} pending
              </span>
            </div>
            <MicroBars
              values={
                agingRows.length > 0
                  ? agingRows.map((r) => ({ label: r.bucket, value: r.amount }))
                  : [
                      { label: '0-30', value: 0 },
                      { label: '31-60', value: 0 },
                      { label: '61-90', value: 0 },
                      { label: '91+', value: 0 },
                    ]
              }
            />
          </Link>

          {/* 2. Active Clients & Leads */}
          <Link href="/clients" className="ent-card ent-card-interactive p-4 flex flex-col justify-between gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Active clients</p>
                <p className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a] tabular-nums mt-0.5">
                  {activeClients}
                </p>
              </div>
              <span className="ent-badge ent-badge-info tabular-nums">{leadsOpen} open leads</span>
            </div>
            <div className="pt-2 space-y-1.5">
              <div className="flex h-2 w-full rounded-full overflow-hidden bg-slate-900/[0.06] gap-0.5">
                {leadRows.length > 0 ? (
                  leadRows.map((row) => (
                    <div
                      key={row.stage}
                      style={{
                        width: `${Math.max(8, Math.round((row.count / Math.max(leadTotal, 1)) * 100))}%`,
                        backgroundColor: STATUS_COLORS[row.stage] || '#475569',
                      }}
                      className="h-full first:rounded-l-full last:rounded-r-full"
                    />
                  ))
                ) : (
                  <div className="h-full w-1/4 rounded-full bg-slate-900/[0.1]" />
                )}
              </div>
              <p className="text-[11px] text-[#64748b] tabular-nums">
                {leadTotal > 0 ? `${leadTotal} total leads across ${leadRows.length} stages` : 'Customer registry active'}
              </p>
            </div>
          </Link>

          {/* 3. Open Tasks */}
          <Link href="/tasks" className="ent-card ent-card-interactive p-4 flex flex-col justify-between gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Open tasks</p>
                <p className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a] tabular-nums mt-0.5">
                  {openTasks}
                </p>
              </div>
              <span className="ent-badge ent-badge-lavender tabular-nums">
                {totalTasks > 0 ? `${Math.round((completedTasks / totalTasks) * 100)}% done` : '0 tasks'}
              </span>
            </div>
            <div className="pt-2 space-y-1.5">
              <div className="relative h-2 w-full rounded-full bg-slate-900/[0.07] overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#111827]"
                  style={{ width: `${totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0}%` }}
                />
              </div>
              <p className="text-[11px] text-[#64748b] tabular-nums">
                {completedTasks} completed of {totalTasks} tracked
              </p>
            </div>
          </Link>

          {/* 4. Active Employees & Projects */}
          <Link href="/hrms/employees" className="ent-card ent-card-interactive p-4 flex flex-col justify-between gap-2">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="text-[12px] font-medium text-[#64748b]">Active team</p>
                <p className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a] tabular-nums mt-0.5">
                  {activeEmployees}
                </p>
              </div>
              <span className="ent-badge ent-badge-success tabular-nums">{totalProjects} projects</span>
            </div>
            <MicroDotMatrix active={activeEmployees} total={Math.max(activeEmployees, 20)} />
          </Link>
        </div>
      </div>

      {/* Row 2 — Revenue vs Collections (7) + Lead Pipeline Funnel (5) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <section className="xl:col-span-7 ent-card p-5 flex flex-col gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="text-[14.5px] font-semibold text-[#0f172a] tracking-[-0.015em]">
                Revenue vs collections
              </h2>
              <p className="text-[12px] text-[#64748b] mt-0.5">
                Billed volume against cash collected by month
              </p>
            </div>
            <span className="ent-badge ent-badge-neutral tabular-nums">
              {collectionRate}% collected
            </span>
          </div>

          {/* 4 Crisp Summary Metrics Strip */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-xl bg-white/55 border border-white px-4 py-3">
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">Total billed</p>
              <p className="text-[14px] font-semibold text-[#0f172a] tabular-nums mt-0.5">
                {formatCurrency(totalRevenue).replace(/\.00$/, '')}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">Collected</p>
              <p className="text-[14px] font-semibold text-[#0f172a] tabular-nums mt-0.5">
                {formatCurrency(totalCollections).replace(/\.00$/, '')}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">Collection rate</p>
              <p className="text-[14px] font-semibold text-[#0f172a] tabular-nums mt-0.5">{collectionRate}%</p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">Outstanding</p>
              <p className="text-[14px] font-semibold text-[#0f172a] tabular-nums mt-0.5">{compactTotalDue}</p>
            </div>
          </div>

          <div className="h-60 w-full">
            {revenueIsEmpty ? (
              <div className="h-full flex items-center justify-center text-[12.5px] text-[#64748b] bg-white/45 rounded-xl border border-dashed border-slate-900/[0.12]">
                No billing activity in this period
              </div>
            ) : (
              <RevenueCollectionsChart data={revenueRows} formatValue={formatCurrency} />
            )}
          </div>
        </section>

        {/* Inline Lead Pipeline Funnel */}
        <SectionCard
          title="Lead pipeline"
          subtitle="Stage distribution across CRM"
          badge={leadTotal > 0 ? `${leadTotal} total` : undefined}
          empty={leadRows.length === 0}
          emptyLabel="No leads in pipeline"
          className="xl:col-span-5"
        >
          <div className="space-y-3 pt-1">
            {leadRows.map((row, idx) => {
              const pctOfTotal = Math.round((row.count / Math.max(leadTotal, 1)) * 100);
              const maxStage = Math.max(...leadRows.map((r) => r.count), 1);
              const barPct = Math.max(12, Math.round((row.count / maxStage) * 100));
              return (
                <div key={row.stage} className="space-y-1.5">
                  <div className="flex items-center justify-between text-[12.5px]">
                    <span className="font-medium text-[#0f172a]">{prettyLabel(row.stage)}</span>
                    <div className="flex items-center gap-2 tabular-nums">
                      <span className="text-[11.5px] text-[#64748b]">{pctOfTotal}%</span>
                      <span className="font-semibold text-[#0f172a] w-7 text-right">{row.count}</span>
                    </div>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-900/[0.06] overflow-hidden">
                    <div
                      className="h-full rounded-full transition-all duration-300"
                      style={{
                        width: `${barPct}%`,
                        backgroundColor: idx === 0 ? '#111827' : STATUS_COLORS[row.stage] || '#475569',
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>
      </div>

      {/* Row 3 — Top Clients Leaderboard (6) + Receivables Aging (6) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <SectionCard
          title="Top clients by billing"
          subtitle="Highest invoiced accounts"
          badge={clientRows.length > 0 ? `${clientRows.length} shown` : undefined}
          empty={clientRows.length === 0}
          emptyLabel="No billed invoices yet"
          className="lg:col-span-6"
        >
          <div className="space-y-2.5">
            {clientRows.slice(0, 6).map((client, idx) => {
              const share = Math.max(8, Math.round((client.billed / maxClientBilled) * 100));
              const isLeader = idx === 0;
              return (
                <div
                  key={`${client.name}-${idx}`}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-xl border transition-colors ${
                    isLeader
                      ? 'bg-[#fff2e5]/65 border-white shadow-[0_4px_12px_-6px_rgba(194,65,12,0.2)]'
                      : 'bg-white/50 border-white/80 hover:bg-white/75'
                  }`}
                >
                  <span
                    className={`w-6 h-6 rounded-full text-[11px] font-semibold flex items-center justify-center shrink-0 tabular-nums ${
                      isLeader ? 'bg-[#111827] text-white' : 'bg-slate-900/[0.06] text-[#475569]'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center justify-between gap-2 mb-1">
                      <span className="text-[13px] font-medium text-[#0f172a] truncate">{client.name}</span>
                      <span className="text-[12.5px] font-semibold text-[#0f172a] tabular-nums shrink-0">
                        {formatCurrency(client.billed).replace(/\.00$/, '')}
                      </span>
                    </div>
                    <div className="h-1.5 w-full rounded-full bg-slate-900/[0.07] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isLeader ? 'bg-[#111827]' : 'bg-slate-900/35'}`}
                        style={{ width: `${share}%` }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </SectionCard>

        <SectionCard
          title="Receivables aging"
          subtitle="Outstanding balances by overdue bucket"
          badge={agingTotal > 0 ? formatCurrency(agingTotal).replace(/\.00$/, '') : undefined}
          empty={agingTotal <= 0}
          emptyLabel="No open receivables"
          heightClass="h-60"
          className="lg:col-span-6"
        >
          <ReceivablesAgingChart data={agingRows} formatValue={formatCurrency} />
        </SectionCard>
      </div>

      {/* Row 4 — Status Distribution (8) + Quick Actions Tip Card (4) */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 grid grid-cols-1 md:grid-cols-3 gap-4">
          <SectionCard
            title="Invoices"
            subtitle="By status"
            badge={invoiceRows.length > 0 ? `${invoiceRows.reduce((s, r) => s + r.count, 0)}` : undefined}
            empty={invoiceRows.length === 0}
            emptyLabel="No invoices"
            heightClass="h-44"
          >
            <StatusCountChart data={invoiceRows} colors={STATUS_COLORS} />
          </SectionCard>

          <SectionCard
            title="Projects"
            subtitle="Portfolio mix"
            badge={projectRows.length > 0 ? `${totalProjects}` : undefined}
            empty={projectRows.length === 0}
            emptyLabel="No projects"
            heightClass="h-44"
          >
            <StatusCountChart data={projectRows} colors={STATUS_COLORS} />
          </SectionCard>

          <SectionCard
            title="Tasks"
            subtitle="Workload mix"
            badge={taskRows.length > 0 ? `${totalTasks}` : undefined}
            empty={taskRows.length === 0}
            emptyLabel="No tasks"
            heightClass="h-44"
          >
            <StatusCountChart data={taskRows} colors={STATUS_COLORS} />
          </SectionCard>
        </div>

        {/* Soft Lavender-Sky Tip / Quick Actions Card */}
        <section className="xl:col-span-4 ent-tip-card p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex items-center justify-between gap-2 mb-3">
              <div>
                <h2 className="text-[14.5px] font-semibold text-[#0f172a] tracking-[-0.015em]">Quick actions</h2>
                <p className="text-[12px] text-[#475569] mt-0.5">Create records in one click</p>
              </div>
              <span className="ent-badge ent-badge-lavender">Shortcuts</span>
            </div>

            <div className="space-y-1.5">
              {[
                { title: 'Onboard client', href: '/clients/create', icon: Users },
                { title: 'Capture lead', href: '/leads/create', icon: TrendingUp },
                { title: 'Draft proposal', href: '/quotations/create', icon: FileText },
                { title: 'Generate invoice', href: '/invoices/create', icon: Wallet },
                { title: 'Profit & loss report', href: '/accounting/reports/profit-loss', icon: BarChart3 },
              ].map((a) => (
                <Link
                  key={a.href}
                  href={a.href}
                  className="flex items-center gap-3 px-3 py-2 rounded-xl bg-white/70 hover:bg-white border border-white/90 transition-colors group"
                >
                  <span className="w-7 h-7 rounded-lg bg-[#111827] text-white flex items-center justify-center shrink-0">
                    <a.icon size={13.5} />
                  </span>
                  <span className="text-[12.5px] font-medium text-[#0f172a] flex-1">{a.title}</span>
                  <ChevronRight size={14} className="text-[#64748b] group-hover:text-[#0f172a] group-hover:translate-x-0.5 transition-all" />
                </Link>
              ))}
            </div>
          </div>

          <div className="flex items-center gap-2 text-[11.5px] text-[#475569] pt-2 border-t border-slate-900/[0.06]">
            <Briefcase size={13} className="shrink-0" />
            <span>Press</span>
            <kbd className="px-1.5 py-0.5 rounded-md bg-white text-[10px] font-mono border border-slate-900/[0.08]">⌘K</kbd>
            <span>to jump anywhere</span>
          </div>
        </section>
      </div>
    </div>
  );
}
