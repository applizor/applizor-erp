'use client';

import { useEffect, useState } from 'react';
import { accountingApi, downloadCsv } from '@/lib/api/accounting';
import { useCurrency } from '@/context/CurrencyContext';
import { useToast } from '@/hooks/useToast';
import { Clock, RefreshCw, Wallet, FileSpreadsheet } from 'lucide-react';
import dynamic from 'next/dynamic';
import PageHeader from '@/components/ui/PageHeader';
import { TableRowSkeleton } from '@/components/ui/Skeleton';

const AgingChart = dynamic(() => import('./AgingChart'), {
  ssr: false,
  loading: () => <div className="h-full w-full animate-pulse rounded-xl bg-slate-100/70" aria-hidden="true" />,
});

export default function AgingReportPage() {
  const { formatCurrency, currency } = useCurrency();
  const toast = useToast();
  const [type, setType] = useState<'ar' | 'ap'>('ar');
  const [loading, setLoading] = useState(true);
  const [rows, setRows] = useState<any[]>([]);

  const load = async () => {
    try {
      setLoading(true);
      const data = await accountingApi.getAgingReport(type);
      setRows(Array.isArray(data) ? data : []);
    } catch {
      toast.error('Failed to load aging report');
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, [type]);

  const chartData = ['0-30 days', '31-60 days', '61-90 days', '90+ days'].map((bucket) => ({
    bucket,
    amount: rows.reduce((sum, row) => {
      const b = (row.buckets || []).find((x: any) => x.bucket === bucket);
      return sum + Number(b?.total || 0);
    }, 0),
  }));

  const handleExportCsv = () => {
    try {
      const header = ['Account', 'Code', '0-30', '31-60', '61-90', '90+', 'Total'];
      const csvRows = rows.map((row) => {
        const buckets = row.buckets || [];
        const vals = ['0-30 days', '31-60 days', '61-90 days', '90+ days'].map((label) => {
          const b = buckets.find((x: any) => x.bucket === label);
          return Number(b?.total || 0);
        });
        const total = vals.reduce((a, b) => a + b, 0);
        return [row.account, row.code, ...vals, total];
      });
      downloadCsv(`${type}-aging-report.csv`, header, csvRows);
      toast.success('Aging report exported');
    } catch {
      toast.error('Export failed');
    }
  };

  const handleExportServer = async () => {
    try {
      toast.info('Exporting aging report…');
      await accountingApi.downloadExport(
        'AGING',
        `${type}-aging-report.csv`,
        undefined,
        undefined,
        { format: 'csv', agingType: type }
      );
      toast.success('Aging report exported');
    } catch {
      handleExportCsv();
    }
  };

  return (
    <div className="space-y-4 pb-8">
      <PageHeader
        title="Receivables & payables aging"
        subtitle="Outstanding balances grouped by age bucket"
        icon={Clock}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="ent-seg-tabs" role="tablist" aria-label="Aging report type">
              <button
                type="button"
                role="tab"
                aria-selected={type === 'ar'}
                data-active={type === 'ar'}
                onClick={() => setType('ar')}
                className="ent-seg-tab px-4"
              >
                AR
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={type === 'ap'}
                data-active={type === 'ap'}
                onClick={() => setType('ap')}
                className="ent-seg-tab px-4"
              >
                AP
              </button>
            </div>
            <button
              type="button"
              onClick={load}
              className="w-9 h-9 rounded-full bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white inline-flex items-center justify-center text-[#475569] hover:text-[#0f172a] transition-colors"
              title="Refresh"
              aria-label="Refresh aging report"
            >
              <RefreshCw size={14} className={loading ? 'animate-spin' : ''} aria-hidden="true" />
            </button>
            <button type="button" onClick={handleExportServer} className="btn-secondary gap-2 whitespace-nowrap">
              <FileSpreadsheet size={14} aria-hidden="true" /> Export CSV
            </button>
          </div>
        }
      />

      <div className="ent-kpi-strip grid-cols-2 md:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
        {chartData.map((b, idx) => (
          <div key={b.bucket} className={`ent-kpi-cell ${idx === 3 ? 'ent-hero-tint' : ''}`}>
            <p className="text-[12px] font-medium text-[#64748b]">{b.bucket}</p>
            <p className="text-[20px] font-semibold font-mono text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">
              {formatCurrency(b.amount)}
            </p>
          </div>
        ))}
      </div>

      <div className="ent-card p-5">
        <h2 className="text-[14px] font-semibold text-[#0f172a] mb-4 flex items-center gap-2">
          <span className="w-8 h-8 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
            <Wallet size={15} aria-hidden="true" />
          </span>
          Aging distribution
        </h2>
        <div className="h-64 w-full">
          {loading ? (
            <div className="h-full flex items-center justify-center text-[12.5px] font-medium text-[#64748b]">Loading…</div>
          ) : (
            <AgingChart data={chartData} currency={currency} />
          )}
        </div>
      </div>

      <div className="ent-card overflow-hidden">
        <div className="ent-table-container">
          <table className="ent-table">
            <thead>
              <tr>
                <th>Account</th>
                <th>Code</th>
                <th className="text-right">0–30 days</th>
                <th className="text-right">31–60 days</th>
                <th className="text-right">61–90 days</th>
                <th className="text-right">90+ days</th>
                <th className="text-right">Total</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <TableRowSkeleton rows={5} columns={7} />
              ) : rows.length === 0 ? (
                <tr><td colSpan={7} className="text-center py-10 text-[12.5px] text-[#64748b]">No aging balances found</td></tr>
              ) : (
                rows.map((row) => {
                  const vals = ['0-30 days', '31-60 days', '61-90 days', '90+ days'].map((label) => {
                    const b = (row.buckets || []).find((x: any) => x.bucket === label);
                    return Number(b?.total || 0);
                  });
                  const total = vals.reduce((a, b) => a + b, 0);
                  return (
                    <tr key={`${row.code}-${row.account}`}>
                      <td className="font-medium text-[#0f172a]">{row.account}</td>
                      <td className="text-[#64748b] font-mono text-[12px]">{row.code}</td>
                      {vals.map((v, i) => (
                        <td key={i} className="text-right font-mono tabular-nums">{formatCurrency(v)}</td>
                      ))}
                      <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">{formatCurrency(total)}</td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
