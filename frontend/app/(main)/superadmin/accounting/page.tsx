'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import PageHeader from '@/components/ui/PageHeader';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { Button } from '@/components/ui/Button';
import {
  MobileCardList,
  MobileCard,
  MobileCardHeader,
  MobileCardFields,
  MobileCardField,
} from '@/components/ui/MobileCardList';
import {
  BookOpen,
  FileText,
  LineChart,
  CreditCard,
  RefreshCw,
  Building2,
  AlertTriangle,
} from 'lucide-react';
import AccessDenied from '@/components/AccessDenied';
import { useSuperAdminAccess } from '@/hooks/useSuperAdminAccess';
import Link from 'next/link';
import { format } from 'date-fns/format';
import { startOfMonth } from 'date-fns/startOfMonth';
import { endOfMonth } from 'date-fns/endOfMonth';

type Tab = 'payments' | 'accounts' | 'journal' | 'pnl';

interface PlatformCompany {
  id: string;
  name: string;
  isPlatform: boolean;
}

interface LedgerAccount {
  id: string;
  code: string;
  name: string;
  type: string;
  balance: number | string;
}

interface PaymentRow {
  subscriptionId: string;
  tenantCompanyId: string;
  tenantName?: string;
  planName?: string;
  planCode?: string;
  amount: number | null;
  currency?: string;
  status: string;
  gateway?: string | null;
  orderId?: string | null;
  journalPosted: boolean;
  journalReference?: string | null;
  updatedAt: string;
}

export default function PlatformAccountingPage() {
  const toast = useToast();
  const hasAccess = useSuperAdminAccess();
  const [tab, setTab] = useState<Tab>('payments');
  const [loading, setLoading] = useState(true);
  const [platformCompany, setPlatformCompany] = useState<PlatformCompany | null>(null);
  const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
  const [entries, setEntries] = useState<any[]>([]);
  const [payments, setPayments] = useState<PaymentRow[]>([]);
  const [pnl, setPnl] = useState<{
    revenue: LedgerAccount[];
    costOfGoodsSold: LedgerAccount[];
    otherIncome: LedgerAccount[];
    operatingExpenses: LedgerAccount[];
  } | null>(null);
  const [dateRange, setDateRange] = useState({
    startDate: format(startOfMonth(new Date()), 'yyyy-MM-dd'),
    endDate: format(endOfMonth(new Date()), 'yyyy-MM-dd'),
  });

  const load = async () => {
    try {
      setLoading(true);
      await api.post('/platform/accounting/ensure');

      if (tab === 'accounts') {
        const res = await api.get('/platform/accounting/accounts');
        setPlatformCompany(res.data.platformCompany);
        setAccounts(res.data.accounts || []);
      } else if (tab === 'journal') {
        const res = await api.get('/platform/accounting/journal');
        setPlatformCompany(res.data.platformCompany);
        setEntries(res.data.entries || []);
      } else if (tab === 'pnl') {
        const res = await api.get('/platform/accounting/profit-loss', {
          params: dateRange,
        });
        setPlatformCompany(res.data.platformCompany);
        setPnl({
          revenue: res.data.revenue || [],
          costOfGoodsSold: res.data.costOfGoodsSold || [],
          otherIncome: res.data.otherIncome || [],
          operatingExpenses: res.data.operatingExpenses || [],
        });
      } else {
        const res = await api.get('/platform/accounting/payments');
        setPlatformCompany(res.data.platformCompany);
        setPayments(res.data.payments || []);
      }
    } catch (error: any) {
      console.error(error);
      toast.error(error.response?.data?.error || 'Failed to load platform accounting');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!hasAccess) return;
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasAccess, tab, dateRange.startDate, dateRange.endDate]);

  const sumBalances = (rows: LedgerAccount[]) =>
    rows.reduce((s, a) => s + Number(a.balance || 0), 0);

  const tabs: { id: Tab; label: string; icon: any }[] = [
    { id: 'payments', label: 'Subscription payments', icon: CreditCard },
    { id: 'accounts', label: 'Platform COA', icon: BookOpen },
    { id: 'journal', label: 'Platform journal', icon: FileText },
    { id: 'pnl', label: 'Platform P&L', icon: LineChart },
  ];

  if (!hasAccess) {
    return <AccessDenied />;
  }

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="Platform accounting"
        subtitle="Applizor SaaS books — subscription revenue separate from tenant company ledgers"
        icon={BookOpen}
        actions={
          <Button variant="secondary" size="sm" onClick={load} className="gap-1.5 whitespace-nowrap">
            <RefreshCw size={14} aria-hidden="true" /> Refresh
          </Button>
        }
      />

      {platformCompany && (
        <div className="ent-card px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 text-[12.5px] text-[#334155]">
            <span className="w-7 h-7 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
              <Building2 size={13.5} aria-hidden="true" />
            </span>
            <span>
              Books company: <strong className="text-[#0f172a] font-semibold">{platformCompany.name}</strong>
            </span>
          </div>
          <span className="ent-badge ent-badge-neutral">Platform ledger</span>
        </div>
      )}

      <div className="ent-card p-4 flex items-start gap-3 bg-[#fff2e5]/65 border-[#fed7aa]/60">
        <span className="w-8 h-8 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0 mt-0.5">
          <AlertTriangle size={15} aria-hidden="true" />
        </span>
        <div className="text-[12.5px] text-[#7c2d12]">
          <p className="font-semibold text-[#0f172a]">Separate from tenant accounting</p>
          <p className="text-[#9a3412] mt-0.5 leading-relaxed">
            Tenant Chart of Accounts, Journal, and P&amp;L live under each company&apos;s{' '}
            <Link href="/accounting/chart-of-accounts" className="underline font-medium text-[#0f172a]">
              Accounting
            </Link>{' '}
            module. Country COA templates are managed at{' '}
            <Link href="/superadmin/coa" className="underline font-medium text-[#0f172a]">
              COA templates
            </Link>
            . Subscription payments post revenue here only.
          </p>
        </div>
      </div>

      {/* Segmented Tabs */}
      <div className="overflow-x-auto pb-1">
        <div className="ent-seg-tabs" role="tablist" aria-label="Platform accounting sections">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active}
                onClick={() => setTab(t.id)}
                className="ent-seg-tab inline-flex items-center gap-1.5"
              >
                <Icon size={13} aria-hidden="true" />
                {t.label}
              </button>
            );
          })}
        </div>
      </div>

      {loading ? (
        <div className="ent-card flex justify-center items-center min-h-[280px]">
          <LoadingSpinner />
        </div>
      ) : (
        <>
          {tab === 'payments' && (
            <div className="ent-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex items-center justify-between gap-3">
                <h2 className="text-[14px] font-semibold text-[#0f172a]">Tenant SaaS subscription payments</h2>
                <span className="ent-badge ent-badge-neutral tabular-nums">{payments.length} payments</span>
              </div>
              {payments.length === 0 ? (
                <p className="text-[13px] text-[#64748b] py-10 px-5 text-center">
                  No gateway-paid subscriptions yet. When a tenant pays via billing checkout,
                  revenue posts here with reference SUB-&#123;orderId&#125;.
                </p>
              ) : (
                <>
                  <div className="hidden md:block overflow-x-auto">
                    <table className="ent-table">
                      <thead>
                        <tr>
                          <th className="text-left">Tenant</th>
                          <th className="text-left">Plan</th>
                          <th className="text-right">Amount</th>
                          <th className="text-left">Gateway</th>
                          <th className="text-left">Journal</th>
                          <th className="text-left">Updated</th>
                        </tr>
                      </thead>
                      <tbody>
                        {payments.map((p) => (
                          <tr key={p.subscriptionId}>
                            <td className="font-medium text-[#0f172a]">{p.tenantName || p.tenantCompanyId}</td>
                            <td className="text-[#334155]">{p.planName || p.planCode || '—'}</td>
                            <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">
                              {p.amount != null
                                ? `${p.currency || ''} ${Number(p.amount).toFixed(2)}`
                                : '—'}
                            </td>
                            <td className="capitalize text-[#475569]">{p.gateway || '—'}</td>
                            <td>
                              {p.journalPosted ? (
                                <span className="ent-badge ent-badge-success">
                                  {p.journalReference || 'Posted'}
                                </span>
                              ) : (
                                <span className="ent-badge ent-badge-neutral">
                                  Not posted
                                </span>
                              )}
                            </td>
                            <td className="text-[#64748b] tabular-nums">
                              {p.updatedAt ? format(new Date(p.updatedAt), 'dd MMM yyyy') : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Mobile card layout (< md) */}
                  <MobileCardList label="Tenant subscription payments">
                    {payments.map((p) => (
                      <MobileCard key={p.subscriptionId}>
                        <MobileCardHeader
                          primary={p.tenantName || p.tenantCompanyId}
                          secondary={`${p.planName || p.planCode || '—'} · ${p.gateway || '—'}`}
                          right={
                            <span className="font-mono text-[13px] font-semibold text-[#0f172a] tabular-nums">
                              {p.amount != null ? `${p.currency || ''} ${Number(p.amount).toFixed(2)}` : '—'}
                            </span>
                          }
                        />
                        <div className="flex items-center justify-between gap-3">
                          {p.journalPosted ? (
                            <span className="ent-badge ent-badge-success">
                              {p.journalReference || 'Posted'}
                            </span>
                          ) : (
                            <span className="ent-badge ent-badge-neutral">
                              Not posted
                            </span>
                          )}
                          <span className="text-[12px] text-[#64748b] tabular-nums">
                            {p.updatedAt ? format(new Date(p.updatedAt), 'dd MMM yyyy') : '—'}
                          </span>
                        </div>
                      </MobileCard>
                    ))}
                  </MobileCardList>
                </>
              )}
            </div>
          )}

          {tab === 'accounts' && (
            <div className="ent-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex items-center justify-between gap-3">
                <h2 className="text-[14px] font-semibold text-[#0f172a]">Platform chart of accounts</h2>
                <span className="ent-badge ent-badge-neutral tabular-nums">{accounts.length} accounts</span>
              </div>
              <div className="hidden md:block overflow-x-auto">
                <table className="ent-table">
                  <thead>
                    <tr>
                      <th className="text-left">Code</th>
                      <th className="text-left">Name</th>
                      <th className="text-left">Type</th>
                      <th className="text-right">Balance</th>
                    </tr>
                  </thead>
                  <tbody>
                    {accounts.map((a) => (
                      <tr key={a.id}>
                        <td className="font-mono text-[12px] text-[#64748b]">{a.code}</td>
                        <td className="font-medium text-[#0f172a]">{a.name}</td>
                        <td>
                          <span className="ent-badge ent-badge-neutral capitalize">{a.type}</span>
                        </td>
                        <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">
                          {Number(a.balance || 0).toFixed(2)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Mobile card layout (< md) */}
              <MobileCardList label="Platform chart of accounts">
                {accounts.map((a) => (
                  <MobileCard key={a.id}>
                    <MobileCardHeader
                      primary={`${a.code} · ${a.name}`}
                      secondary={a.type}
                      right={
                        <span className="font-mono text-[13px] font-semibold text-[#0f172a] tabular-nums">
                          {Number(a.balance || 0).toFixed(2)}
                        </span>
                      }
                    />
                  </MobileCard>
                ))}
              </MobileCardList>
            </div>
          )}

          {tab === 'journal' && (
            <Card>
              <CardHeader>
                <CardTitle>Platform journal entries</CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {entries.length === 0 ? (
                  <p className="text-[13px] text-[#64748b] py-8 text-center">No platform journals yet.</p>
                ) : (
                  entries.map((e) => (
                    <div key={e.id} className="rounded-xl border border-slate-900/[0.07] bg-white/65 p-4 space-y-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-[12.5px] font-semibold text-[#0f172a]">
                            {e.reference || '—'}
                          </span>
                          <span className="text-[12px] text-[#64748b]">
                            {e.date ? format(new Date(e.date), 'dd MMM yyyy') : ''}
                          </span>
                        </div>
                        <span className="ent-badge ent-badge-success capitalize">
                          {e.status}
                        </span>
                      </div>
                      <p className="text-[13px] text-[#334155]">{e.description}</p>
                      <div className="overflow-x-auto rounded-lg border border-slate-900/[0.06] bg-white/80">
                        <table className="ent-table">
                          <thead>
                            <tr>
                              <th className="text-left">Account</th>
                              <th className="text-right">Debit</th>
                              <th className="text-right">Credit</th>
                            </tr>
                          </thead>
                          <tbody>
                            {(e.lines || []).map((l: any) => (
                              <tr key={l.id}>
                                <td>
                                  {l.account?.code} — {l.account?.name}
                                </td>
                                <td className="text-right font-mono tabular-nums">
                                  {Number(l.debit) > 0 ? Number(l.debit).toFixed(2) : ''}
                                </td>
                                <td className="text-right font-mono tabular-nums">
                                  {Number(l.credit) > 0 ? Number(l.credit).toFixed(2) : ''}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ))
                )}
              </CardContent>
            </Card>
          )}

          {tab === 'pnl' && pnl && (
            <div className="space-y-4">
              <div className="ent-card p-3.5 flex flex-wrap gap-4 items-end">
                <div className="ent-form-group w-44">
                  <label htmlFor="platform-pnl-from" className="ent-label">From</label>
                  <input
                    id="platform-pnl-from"
                    type="date"
                    className="ent-input h-9"
                    value={dateRange.startDate}
                    onChange={(ev) =>
                      setDateRange((d) => ({ ...d, startDate: ev.target.value }))
                    }
                  />
                </div>
                <div className="ent-form-group w-44">
                  <label htmlFor="platform-pnl-to" className="ent-label">To</label>
                  <input
                    id="platform-pnl-to"
                    type="date"
                    className="ent-input h-9"
                    value={dateRange.endDate}
                    onChange={(ev) =>
                      setDateRange((d) => ({ ...d, endDate: ev.target.value }))
                    }
                  />
                </div>
              </div>
              <div className="grid gap-4 md:grid-cols-2">
                <Card>
                  <CardHeader>
                    <CardTitle>Revenue</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {(pnl.revenue || []).concat(pnl.otherIncome || []).map((a) => (
                      <div key={a.id} className="flex justify-between text-[13px] py-2 border-b border-slate-900/[0.05]">
                        <span className="text-[#334155]">
                          {a.code} {a.name}
                        </span>
                        <span className="font-mono font-medium text-[#0f172a] tabular-nums">{Number(a.balance || 0).toFixed(2)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between text-[13.5px] font-semibold text-[#0f172a] pt-3">
                      <span>Total income</span>
                      <span className="font-mono tabular-nums">
                        {(
                          sumBalances(pnl.revenue || []) + sumBalances(pnl.otherIncome || [])
                        ).toFixed(2)}
                      </span>
                    </div>
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader>
                    <CardTitle>Expenses</CardTitle>
                  </CardHeader>
                  <CardContent>
                    {(pnl.costOfGoodsSold || []).concat(pnl.operatingExpenses || []).map((a) => (
                      <div key={a.id} className="flex justify-between text-[13px] py-2 border-b border-slate-900/[0.05]">
                        <span className="text-[#334155]">
                          {a.code} {a.name}
                        </span>
                        <span className="font-mono font-medium text-[#0f172a] tabular-nums">{Number(a.balance || 0).toFixed(2)}</span>
                      </div>
                    ))}
                    <div className="flex justify-between text-[13.5px] font-semibold text-[#0f172a] pt-3">
                      <span>Total expenses</span>
                      <span className="font-mono tabular-nums">
                        {(
                          sumBalances(pnl.costOfGoodsSold || []) +
                          sumBalances(pnl.operatingExpenses || [])
                        ).toFixed(2)}
                      </span>
                    </div>
                  </CardContent>
                </Card>
              </div>
              <div className="ent-card ent-hero-tint p-5 flex justify-between items-center">
                <span className="text-[14px] font-semibold text-[#0f172a]">Net income (period)</span>
                <span className="text-[22px] font-semibold text-[#0f172a] font-mono tabular-nums tracking-[-0.02em]">
                  {(
                    sumBalances(pnl.revenue || []) +
                    sumBalances(pnl.otherIncome || []) -
                    sumBalances(pnl.costOfGoodsSold || []) -
                    sumBalances(pnl.operatingExpenses || [])
                  ).toFixed(2)}
                </span>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
}
