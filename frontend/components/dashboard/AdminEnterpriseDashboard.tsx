'use client';

import { useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import {
  Activity,
  AlertTriangle,
  BarChart3,
  Briefcase,
  ChevronRight,
  FileText,
  RefreshCw,
  ShieldCheck,
  Target,
  TrendingUp,
  Users,
  Wallet,
  Zap,
} from 'lucide-react';
import dynamic from 'next/dynamic';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { dashboardApi, type DashboardPeriod } from '@/lib/api/dashboard';
import { useCurrency } from '@/context/CurrencyContext';
import { useTheme } from '@/context/ThemeContext';
import { DashboardSkeleton } from '@/components/skeletons/DashboardSkeleton';

// Recharts is heavy — every chart lives in the lazy AdminCharts island and loads client-side.
const chartLoading = () => <div className="h-full w-full animate-pulse rounded-md bg-slate-100/70" aria-hidden="true" />;
const StatusCountChart = dynamic(() => import('./AdminCharts').then((m) => m.StatusCountChart), { ssr: false, loading: chartLoading });
const RevenueCollectionsChart = dynamic(() => import('./AdminCharts').then((m) => m.RevenueCollectionsChart), { ssr: false, loading: chartLoading });
const LeadPipelineChart = dynamic(() => import('./AdminCharts').then((m) => m.LeadPipelineChart), { ssr: false, loading: chartLoading });
const TopClientsChart = dynamic(() => import('./AdminCharts').then((m) => m.TopClientsChart), { ssr: false, loading: chartLoading });
const ReceivablesAgingChart = dynamic(() => import('./AdminCharts').then((m) => m.ReceivablesAgingChart), { ssr: false, loading: chartLoading });

const PERIOD_OPTIONS: { value: DashboardPeriod; label: string }[] = [
  { value: '6m', label: '6 Months' },
  { value: '12m', label: '12 Months' },
  { value: 'ytd', label: 'YTD' },
];

const AGING_LABELS: Record<string, string> = {
  '0-30': '0–30d',
  '31-60': '31–60d',
  '61-90': '61–90d',
  '91+': '91+d',
};

const STATUS_COLORS: Record<string, string> = {
  paid: '#059669',
  sent: '#0284c7',
  overdue: '#e11d48',
  partial: '#d97706',
  draft: '#64748b',
  cancelled: '#94a3b8',
  active: '#059669',
  completed: '#0284c7',
  'on-hold': '#d97706',
  on_hold: '#d97706',
  planning: '#64748b',
  archived: '#94a3b8',
  todo: '#64748b',
  'in-progress': '#0284c7',
  in_progress: '#0284c7',
  in_review: '#6366f1',
  review: '#6366f1',
  blocked: '#e11d48',
  done: '#059669',
  // Lead pipeline stages (backend leadPipeline: stage or closed status won/lost).
  new: '#0284c7',
  contacted: '#3a8da1',
  qualified: '#0b4d6e',
  proposal: '#d97706',
  negotiation: '#6366f1',
  won: '#059669',
  lost: '#e11d48',
};

type StatusRow = { name: string; count: number };

/** byStatus map from GET /dashboard/summary → sorted chart rows (zeros dropped). */
function toStatusRows(byStatus?: Record<string, number> | null): StatusRow[] {
  if (!byStatus) return [];
  return Object.entries(byStatus)
    .map(([name, count]) => ({ name, count: Number(count) || 0 }))
    .filter((row) => row.count > 0)
    .sort((a, b) => b.count - a.count);
}

/** Backend revenueByMonth month key (`YYYY-MM`, UTC) → short axis label ("Dec 25"). */
function monthLabel(key: string): string {
  const [year, month] = String(key).split('-').map(Number);
  if (!year || !month) return String(key);
  return new Date(year, month - 1, 1).toLocaleString('en', { month: 'short', year: '2-digit' });
}

function KpiCard({
  label,
  value,
  hint,
  icon: Icon,
  tone = 'primary',
}: {
  label: string;
  value: string;
  hint?: string;
  icon: any;
  tone?: 'primary' | 'emerald' | 'amber' | 'rose' | 'sky';
}) {
  const tones = {
    primary: 'border-t-primary-600 text-primary-600 bg-primary-50/80',
    emerald: 'border-t-emerald-500 text-emerald-600 bg-emerald-50/80',
    amber: 'border-t-amber-500 text-amber-600 bg-amber-50/80',
    rose: 'border-t-rose-500 text-rose-600 bg-rose-50/80',
    sky: 'border-t-sky-500 text-sky-600 bg-sky-50/80',
  };

  const displayValue = typeof value === 'string' && value.endsWith('.00') ? value.slice(0, -3) : value;

  return (
    <div className={`ent-card p-3.5 border-t-[3px] ${tones[tone].split(' ')[0]} hover:shadow-md hover:-translate-y-0.5 transition-all duration-200 flex flex-col justify-between`}>
      <div>
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <p className="text-[9px] font-black uppercase tracking-widest text-slate-400 truncate">{label}</p>
          <div className={`p-1.5 rounded-lg shrink-0 ${tones[tone].split(' ').slice(1).join(' ')}`}>
            <Icon size={14} />
          </div>
        </div>
        <h3 className="text-sm sm:text-base xl:text-[17px] font-black text-slate-900 tracking-tight whitespace-nowrap overflow-hidden text-ellipsis" title={String(value)}>
          {displayValue}
        </h3>
      </div>
      <div className="mt-2 pt-2 border-t border-slate-100 flex items-center justify-between gap-1">
        {hint && <p className="text-[9px] font-bold text-slate-400 uppercase tracking-wide truncate">{hint}</p>}
      </div>
    </div>
  );
}

function ChartCard({
  title,
  subtitle,
  icon: Icon,
  iconClass,
  badge,
  empty = false,
  emptyLabel,
  heightClass = 'h-56',
  className = '',
  children,
}: {
  title: string;
  subtitle: string;
  icon: any;
  iconClass: string;
  badge?: string;
  empty?: boolean;
  emptyLabel: string;
  heightClass?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div className={`ent-card p-5 ${className}`}>
      <div className="flex items-center justify-between gap-2 mb-1">
        <h2 className="text-xs font-black uppercase tracking-widest text-slate-900 flex items-center gap-2">
          <Icon size={14} className={iconClass} />
          {title}
        </h2>
        {badge && (
          <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest whitespace-nowrap">
            {badge}
          </span>
        )}
      </div>
      <p className="text-[10px] text-slate-400 font-bold mb-4">{subtitle}</p>
      <div className={`${heightClass} w-full`}>
        {empty ? (
          <div className="h-full flex items-center justify-center text-center px-4 text-[10px] font-bold text-slate-400 uppercase tracking-widest">
            {emptyLabel}
          </div>
        ) : (
          children
        )}
      </div>
    </div>
  );
}

export default function AdminEnterpriseDashboard() {
  const { formatCurrency } = useCurrency();
  const { theme } = useTheme();
  const isGlass = theme !== 'default';
  const [period, setPeriod] = useState<DashboardPeriod>('12m');

  // One aggregate call replaces the old 8 capped list fetches (clients/leads/quotations/
  // invoices/projects limit 500-200, accounts, invoice stats, task counts).
  // Period change refetches GET /dashboard/summary?period=6m|12m|ytd; previous data stays
  // visible (keepPreviousData) while the next period loads.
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
        <div className="w-14 h-14 rounded-full bg-rose-50 text-rose-600 flex items-center justify-center">
          <AlertTriangle size={24} />
        </div>
        <h2 className="text-sm font-black text-slate-900 uppercase tracking-widest">Dashboard summary unavailable</h2>
        <p className="text-xs font-medium text-slate-500 max-w-md">
          The aggregate summary could not be loaded. Retry the request — no cached placeholder numbers are shown.
        </p>
        <button
          onClick={() => refetch()}
          className="mt-2 inline-flex items-center gap-2 bg-primary-600 text-white px-4 py-2 rounded-md text-[10px] font-black uppercase tracking-widest hover:bg-primary-700 transition-colors"
        >
          <RefreshCw size={12} className={isFetching ? 'animate-spin' : ''} /> Retry
        </button>
      </div>
    );
  }

  const pendingInvoices = Number(summary.invoices?.pendingCount) || 0;
  const totalDue = Number(summary.invoices?.totalDue) || 0;
  const openTasks = Number(summary.tasks?.open) || 0;
  // Backend `tasks` has no `total` field — derive the bucket total from byStatus.
  const totalTasks = Object.values(summary.tasks?.byStatus ?? {}).reduce(
    (sum, count) => sum + (Number(count) || 0),
    0,
  );
  const totalProjects = Number(summary.projects?.total) || 0;
  const receivables = Number(summary.financialPulse?.receivables) || 0;
  const netIncome = Number(summary.financialPulse?.netIncome) || 0;
  const gstPayable = Number(summary.financialPulse?.gstPayable) || 0;

  return (
    <div className="animate-fade-in pb-20 space-y-8">
      {/* Header */}
      <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
        <div>
          <h1 className="text-2xl font-black text-slate-900 tracking-tight">Executive Command Center</h1>
          <p className="mt-1 text-slate-500 font-medium text-sm flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
            Cross-module intelligence · finance, CRM &amp; delivery
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Reporting period"
            className={`flex items-center gap-1 bg-white border border-slate-200 rounded-lg p-0.5 shadow-sm${isGlass ? ' glass-button' : ''}`}
          >
            {PERIOD_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => setPeriod(opt.value)}
                aria-pressed={period === opt.value}
                className={`px-3 py-1.5 rounded-md text-[10px] font-black uppercase tracking-widest transition-colors ${
                  period === opt.value
                    ? 'bg-primary-600 text-white'
                    : isGlass
                      ? 'text-[color:var(--glass-text-muted)] hover:text-[color:var(--glass-text)]'
                      : 'text-slate-500 hover:text-slate-800'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {isFetching && (
            <span
              role="status"
              className={`text-[10px] font-black uppercase tracking-widest ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-slate-400'}`}
            >
              Updating…
            </span>
          )}
          <button
            onClick={() => refetch()}
            className={`bg-white border border-slate-200 p-2.5 rounded-lg hover:bg-slate-50 transition-colors shadow-sm${isGlass ? ' glass-button' : ''}`}
            title="Refresh"
            aria-label="Refresh dashboard summary"
          >
            <RefreshCw size={14} className={`${isFetching ? 'animate-spin ' : ''}${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-slate-400'}`} />
          </button>
          <Link
            href="/accounting/reports/profit-loss"
            className="bg-primary-900 text-white px-4 py-2.5 rounded-lg text-[10px] font-black uppercase tracking-widest hover:bg-black transition-all shadow-md flex items-center gap-2"
          >
            <Zap size={14} className="text-amber-400" />
            Full Reports
          </Link>
        </div>
      </div>

      {/* KPI strip — every number comes straight from GET /dashboard/summary */}
      <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-6 gap-3">
        <KpiCard
          label="Outstanding AR"
          value={formatCurrency(totalDue)}
          icon={Wallet}
          tone="amber"
          hint={`${pendingInvoices} ${pendingInvoices === 1 ? 'invoice' : 'invoices'} pending`}
        />
        <KpiCard
          label="Pending Invoices"
          value={String(pendingInvoices)}
          icon={FileText}
          tone="primary"
          hint="Awaiting clearance"
        />
        <KpiCard
          label="Open Leads"
          value={String(Number(summary.leadsOpen) || 0)}
          icon={TrendingUp}
          tone="sky"
          hint="CRM pipeline"
        />
        <KpiCard
          label="Active Clients"
          value={String(Number(summary.clients) || 0)}
          icon={Users}
          tone="emerald"
          hint="Customer registry"
        />
        <KpiCard
          label="Active Employees"
          value={String(Number(summary.employeesActive) || 0)}
          icon={Briefcase}
          tone="sky"
          hint="On rolls"
        />
        <KpiCard
          label="Open Tasks"
          value={String(openTasks)}
          icon={Target}
          tone="rose"
          hint={`${totalTasks} ${totalTasks === 1 ? 'task' : 'tasks'} by status`}
        />
      </div>

      {/* Financial Pulse — ledger balances from summary.financialPulse */}
      <section aria-labelledby="financial-pulse-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="financial-pulse-heading" className="text-[10px] font-black uppercase tracking-widest text-slate-400">
            Financial Pulse
          </h2>
          <span className="text-[10px] font-bold text-slate-400 uppercase tracking-widest">Ledger balances</span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <KpiCard
            label="Receivables"
            value={formatCurrency(receivables)}
            icon={Wallet}
            tone="primary"
            hint="Debtor ledger balance"
          />
          <KpiCard
            label="Net Income"
            value={formatCurrency(netIncome)}
            icon={TrendingUp}
            tone={netIncome >= 0 ? 'emerald' : 'rose'}
            hint="Income minus expenses"
          />
          <KpiCard
            label="GST Payable"
            value={formatCurrency(gstPayable)}
            icon={ShieldCheck}
            tone="amber"
            hint="Output GST minus input GST"
          />
        </div>
      </section>

      {/* Revenue vs Collections + Lead Pipeline */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <ChartCard
          title="Revenue vs Collections"
          subtitle="Billed volume against cash collected by month"
          icon={BarChart3}
          iconClass="text-primary-600"
          empty={revenueIsEmpty}
          emptyLabel="No billing activity in this period"
          heightClass="h-64"
          className="xl:col-span-2"
        >
          <RevenueCollectionsChart data={revenueRows} formatValue={formatCurrency} />
        </ChartCard>
        <ChartCard
          title="Lead Pipeline"
          subtitle="Stage distribution across CRM"
          icon={TrendingUp}
          iconClass="text-sky-600"
          badge={leadTotal > 0 ? `${leadTotal} total` : undefined}
          empty={leadRows.length === 0}
          emptyLabel="No leads in pipeline"
          heightClass="h-64"
        >
          <LeadPipelineChart data={leadRows} colors={STATUS_COLORS} />
        </ChartCard>
      </div>

      {/* Top Clients + Receivables Aging */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <ChartCard
          title="Top Clients by Billing"
          subtitle="Highest invoiced accounts"
          icon={Users}
          iconClass="text-primary-600"
          empty={clientRows.length === 0}
          emptyLabel="No billed invoices yet"
        >
          <TopClientsChart data={clientRows} formatValue={formatCurrency} />
        </ChartCard>
        <ChartCard
          title="Receivables Aging"
          subtitle="Outstanding balances by overdue bucket"
          icon={Activity}
          iconClass="text-amber-600"
          badge={agingTotal > 0 ? formatCurrency(agingTotal) : undefined}
          empty={agingTotal <= 0}
          emptyLabel="No open receivables"
        >
          <ReceivablesAgingChart data={agingRows} formatValue={formatCurrency} />
        </ChartCard>
      </div>

      {/* Status distribution charts */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <ChartCard
          title="Invoice Status Mix"
          subtitle="Invoice count by status"
          icon={FileText}
          iconClass="text-emerald-600"
          badge={invoiceRows.length > 0 ? `${invoiceRows.reduce((sum, row) => sum + row.count, 0)} total` : undefined}
          empty={invoiceRows.length === 0}
          emptyLabel="No invoice status breakdown"
        >
          <StatusCountChart data={invoiceRows} colors={STATUS_COLORS} />
        </ChartCard>
        <ChartCard
          title="Project Portfolio"
          subtitle="Projects by status"
          icon={BarChart3}
          iconClass="text-primary-600"
          badge={projectRows.length > 0 ? `${totalProjects} total` : undefined}
          empty={projectRows.length === 0}
          emptyLabel="No projects yet"
        >
          <StatusCountChart data={projectRows} colors={STATUS_COLORS} />
        </ChartCard>
        <ChartCard
          title="Task Workload"
          subtitle="Open tasks by status"
          icon={Activity}
          iconClass="text-amber-600"
          badge={taskRows.length > 0 ? `${totalTasks} by status` : undefined}
          empty={taskRows.length === 0}
          emptyLabel="No tasks yet"
        >
          <StatusCountChart data={taskRows} colors={STATUS_COLORS} />
        </ChartCard>
      </div>

      {/* Ops + actions */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-4">
        <div className="xl:col-span-8 ent-card p-5">
          <h2 className="text-[10px] font-black uppercase tracking-widest text-slate-400 mb-4">Delivery &amp; Ops</h2>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-4">
            {[
              { label: 'Customers', value: Number(summary.clients) || 0, href: '/clients' },
              { label: 'Projects', value: totalProjects, href: '/projects' },
              { label: 'Open Tasks', value: openTasks, href: '/tasks' },
              { label: 'Pending Invoices', value: pendingInvoices, href: '/invoices' },
            ].map((m) => (
              <Link key={m.label} href={m.href} className="p-3 rounded-lg border border-slate-100 hover:border-primary-200 hover:bg-primary-50/30 transition-colors">
                <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">{m.label}</p>
                <p className="text-xl font-black text-slate-900 mt-1">{m.value}</p>
              </Link>
            ))}
          </div>
          {taskRows.length > 0 && (
            <div className="flex flex-wrap gap-2">
              {taskRows.slice(0, 6).map((row) => (
                <span key={row.name} className="px-2 py-1 rounded-md bg-slate-100 text-[9px] font-black uppercase tracking-wider text-slate-600">
                  {row.name}: {row.count}
                </span>
              ))}
            </div>
          )}
        </div>

        <div className={`xl:col-span-4 ent-card p-5 ${isGlass ? 'glass-panel' : 'bg-slate-900 text-white'} relative overflow-hidden`}>
          <div className="absolute top-0 right-0 w-40 h-40 bg-primary-500/20 rounded-full blur-3xl -translate-y-1/2 translate-x-1/3" />
          <h2 className={`text-[10px] font-black uppercase tracking-widest ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-slate-400'} mb-4 relative z-10`}>Workflow Accelerators</h2>
          <div className="space-y-2 relative z-10">
            {[
              { title: 'Onboard Client', href: '/clients/create', icon: Users },
              { title: 'Capture Lead', href: '/leads/create', icon: TrendingUp },
              { title: 'Draft Proposal', href: '/quotations/create', icon: FileText },
              { title: 'Generate Invoice', href: '/invoices/create', icon: Wallet },
              { title: 'P&L Report', href: '/accounting/reports/profit-loss', icon: BarChart3 },
            ].map((a) => (
              <Link
                key={a.href}
                href={a.href}
                className={`flex items-center gap-3 p-2.5 rounded-lg ${isGlass ? 'hover:bg-[color:var(--glass-highlight)]' : 'hover:bg-white/5'} transition-colors group`}
              >
                <div className={`p-2 rounded-md ${isGlass ? 'bg-[color:var(--glass-accent-soft)] text-[color:var(--glass-accent)]' : 'bg-white/10 text-primary-200'} group-hover:bg-primary-600 group-hover:text-white transition-colors`}>
                  <a.icon size={14} />
                </div>
                <span className={`text-xs font-bold ${isGlass ? 'text-[color:var(--glass-text)] group-hover:text-[color:var(--glass-accent)]' : 'text-slate-200 group-hover:text-white'} flex-1`}>{a.title}</span>
                <ChevronRight size={14} className={`${isGlass ? 'text-[color:var(--glass-text-muted)] group-hover:text-[color:var(--glass-accent)]' : 'text-slate-600 group-hover:text-slate-300'}`} />
              </Link>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
