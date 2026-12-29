'use client';

import { useState, useEffect } from 'react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import AccessDenied from '@/components/AccessDenied';
import { useSuperAdminAccess } from '@/hooks/useSuperAdminAccess';
import PageHeader from '@/components/ui/PageHeader';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/Card';
import { EmptyState } from '@/components/ui/EmptyState';
import { Building2, Users, Shield, FileText, ArrowRight } from 'lucide-react';
import Link from 'next/link';
import { formatDate } from '@/lib/format';

interface PlatformStats {
  totalCompanies: number;
  activeCompanies: number;
  suspendedCompanies: number;
  totalUsers: number;
  totalEmployees: number;
  totalInvoices: number;
  planDistribution: {
    id: string;
    name: string;
    code: string;
    price: string;
    _count: {
      subscriptions: number;
    };
  }[];
  recentCompanies: {
    id: string;
    name: string;
    email: string;
    phone: string;
    createdAt: string;
    _count: {
      users: number;
      employees: number;
    };
  }[];
}

export default function SuperAdminDashboard() {
  const [stats, setStats] = useState<PlatformStats | null>(null);
  const [loading, setLoading] = useState(true);
  const toast = useToast();
  const hasAccess = useSuperAdminAccess();

  useEffect(() => {
    if (!hasAccess) return;
    const fetchStats = async () => {
      try {
        setLoading(true);
        const res = await api.get('/platform/stats');
        setStats(res.data);
      } catch (error) {
        console.error('Failed to fetch platform stats:', error);
        toast.error('Failed to load platform dashboard statistics.');
      } finally {
        setLoading(false);
      }
    };
    fetchStats();
  }, [hasAccess]);

  if (!hasAccess) {
    return <AccessDenied />;
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center min-h-[360px]">
        <LoadingSpinner />
      </div>
    );
  }

  if (!stats) {
    return (
      <EmptyState
        icon={Shield}
        title="No platform statistics available"
        description="Statistics will appear once tenant organizations and subscriptions are created."
      />
    );
  }

  return (
    <div className="space-y-5 pb-12 animate-fade-in">
      <PageHeader
        title="Platform admin overview"
        subtitle="Global metrics, tenant distribution, and system activity"
        icon={Shield}
      />

      {/* Stats Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="ent-card ent-card-interactive ent-hero-tint p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Total tenants</p>
              <p className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums mt-0.5">
                {stats.totalCompanies}
              </p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
              <Building2 size={17} aria-hidden="true" />
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="ent-badge ent-badge-success">
              {stats.activeCompanies} active
            </span>
            <span className="ent-badge ent-badge-danger">
              {stats.suspendedCompanies} suspended
            </span>
          </div>
        </div>

        <div className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Platform users</p>
              <p className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums mt-0.5">
                {stats.totalUsers}
              </p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
              <Users size={17} aria-hidden="true" />
            </span>
          </div>
          <p className="text-[12px] text-[#64748b]">Admin &amp; staff login accounts</p>
        </div>

        <div className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Total employees</p>
              <p className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums mt-0.5">
                {stats.totalEmployees}
              </p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
              <Users size={17} aria-hidden="true" />
            </span>
          </div>
          <p className="text-[12px] text-[#64748b]">Managed employee profiles</p>
        </div>

        <div className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-[12px] font-medium text-[#64748b]">Invoices issued</p>
              <p className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums mt-0.5">
                {stats.totalInvoices}
              </p>
            </div>
            <span className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
              <FileText size={17} aria-hidden="true" />
            </span>
          </div>
          <p className="text-[12px] text-[#64748b]">Total transaction documents</p>
        </div>
      </div>

      {/* Main Grid: Plan Distribution and Recent Companies */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Plan Distribution */}
        <Card className="lg:col-span-1">
          <CardHeader>
            <CardTitle>Plan distribution</CardTitle>
            <CardDescription>Active tenant subscription counts</CardDescription>
          </CardHeader>
          <CardContent className="space-y-2.5">
            {stats.planDistribution.map((plan) => (
              <div
                key={plan.id}
                className="flex items-center justify-between gap-3 px-4 py-3 bg-white/60 rounded-xl border border-slate-900/[0.06]"
              >
                <div className="min-w-0">
                  <h4 className="text-[13px] font-semibold text-[#0f172a] truncate">{plan.name}</h4>
                  <p className="text-[11.5px] text-[#64748b] tabular-nums mt-0.5">
                    ${parseFloat(plan.price).toFixed(2)}/mo
                  </p>
                </div>
                <div className="flex items-baseline gap-1.5 shrink-0">
                  <span className="text-[18px] font-semibold text-[#0f172a] tabular-nums">
                    {plan._count.subscriptions}
                  </span>
                  <span className="text-[11.5px] text-[#64748b]">tenants</span>
                </div>
              </div>
            ))}

            {stats.planDistribution.length === 0 && (
              <p className="text-[12.5px] text-[#64748b] text-center py-8">
                No plans created yet
              </p>
            )}
          </CardContent>
        </Card>

        {/* Recent Companies */}
        <Card className="lg:col-span-2 overflow-hidden">
          <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0">
            <div>
              <CardTitle>Recently onboarded tenants</CardTitle>
              <CardDescription>Most recent company signups</CardDescription>
            </div>
            <Link
              href="/superadmin/tenants"
              className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
            >
              Manage tenants <ArrowRight size={13} aria-hidden="true" />
            </Link>
          </CardHeader>
          <div className="overflow-x-auto">
            <table className="ent-table">
              <thead>
                <tr>
                  <th className="text-left">Company</th>
                  <th className="text-left">Contact</th>
                  <th className="text-left">Users / Employees</th>
                  <th className="text-left">Joined</th>
                </tr>
              </thead>
              <tbody>
                {stats.recentCompanies.map((company) => (
                  <tr key={company.id}>
                    <td>
                      <div className="font-medium text-[#0f172a] text-[13px]">{company.name}</div>
                      <div className="text-[11px] text-[#64748b] font-mono mt-0.5">{company.id}</div>
                    </td>
                    <td>
                      <div className="text-[#334155] text-[13px]">{company.email}</div>
                      {company.phone && (
                        <div className="text-[11.5px] text-[#64748b] mt-0.5">
                          {company.phone}
                        </div>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap gap-1.5">
                        <span className="ent-badge ent-badge-neutral tabular-nums">
                          {company._count.users} users
                        </span>
                        <span className="ent-badge ent-badge-neutral tabular-nums">
                          {company._count.employees} employees
                        </span>
                      </div>
                    </td>
                    <td className="text-[12.5px] text-[#475569] tabular-nums">
                      {formatDate(company.createdAt, {
                        year: 'numeric',
                        month: 'short',
                        day: 'numeric',
                      })}
                    </td>
                  </tr>
                ))}

                {stats.recentCompanies.length === 0 && (
                  <tr>
                    <td colSpan={4} className="text-center py-10 text-[#64748b] text-[12.5px]">
                      No recent tenants found
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </Card>
      </div>
    </div>
  );
}
