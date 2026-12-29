'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import {
    LayoutDashboard,
    Users,
    Target,
    TrendingUp,
    ArrowRight,
    Briefcase,
    Plus,
} from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { formatCurrency } from '@/lib/format';

export default function CRMDashboard() {
    const [stats, setStats] = useState<any>({
        leads: { total: 0, new: 0, won: 0 },
        contracts: { active: 0, expiring: 0 },
        targets: { active: 0, achievement: 0 }
    });
    const [recentLeads, setRecentLeads] = useState<any[]>([]);
    const [recentContracts, setRecentContracts] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        fetchDashboardData();
    }, []);

    const fetchDashboardData = async () => {
        try {
            const [leadsRes, contractsRes, targetsRes] = await Promise.all([
                api.get('/leads?limit=5'),
                api.get('/contracts?status=active&limit=5'),
                api.get('/sales/targets')
            ]);

            const leads = leadsRes.data.leads || [];
            const contracts = contractsRes.data || [];
            const targets = targetsRes.data || [];

            const totalLeads = leadsRes.data.pagination?.total || leads.length;
            const newLeads = leads.filter((l: any) => l.status === 'new').length;
            const wonLeads = leads.filter((l: any) => l.status === 'won').length;

            const activeContracts = contracts.length;

            const totalTargetAmount = targets.reduce((sum: number, t: any) => sum + (Number(t.targetAmount) || 0), 0);
            const totalAchieved = targets.reduce((sum: number, t: any) => sum + (Number(t.achievedAmount) || 0), 0);
            const achievementRate = totalTargetAmount > 0 ? (totalAchieved / totalTargetAmount) * 100 : 0;

            setStats({
                leads: { total: totalLeads, new: newLeads, won: wonLeads },
                contracts: { active: activeContracts, expiring: 0 },
                targets: { active: targets.length, achievement: achievementRate }
            });

            setRecentLeads(leads.slice(0, 5));
            setRecentContracts(contracts.slice(0, 5));
        } catch (error) {
            console.error('Dashboard load failed', error);
        } finally {
            setLoading(false);
        }
    };

    const getLeadStatusClass = (status: string) => {
        if (status === 'won') return 'ent-badge ent-badge-success';
        if (status === 'lost') return 'ent-badge ent-badge-danger';
        if (status === 'proposal' || status === 'negotiation') return 'ent-badge ent-badge-warning';
        if (status === 'new' || status === 'qualified') return 'ent-badge ent-badge-info';
        return 'ent-badge ent-badge-neutral';
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[360px]">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    return (
        <div className="space-y-5 animate-fade-in">
            <PageHeader
                title="CRM overview"
                subtitle="Customer relationships, pipeline velocity, and sales goals"
                icon={LayoutDashboard}
                actions={
                    <>
                        <Link href="/deals" className="btn-secondary gap-1.5 whitespace-nowrap">
                            View deals
                        </Link>
                        <Link href="/leads/create" className="btn-primary gap-1.5 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" />
                            New lead
                        </Link>
                    </>
                }
            />

            {/* KPI Grid */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {/* Sales Targets KPI (Hero focal card) */}
                <div className="ent-card ent-card-interactive ent-hero-tint p-5 flex flex-col justify-between gap-4">
                    <div className="flex items-start justify-between gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
                            <Target size={17} aria-hidden="true" />
                        </div>
                        <Link
                            href="/sales/targets"
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#475569] hover:text-[#0f172a] transition-colors whitespace-nowrap"
                        >
                            View targets <ArrowRight size={12} aria-hidden="true" />
                        </Link>
                    </div>
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Target achievement</p>
                        <h3 className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums leading-tight mt-0.5">
                            {stats.targets.achievement.toFixed(1)}%
                        </h3>
                    </div>
                    <div className="w-full bg-slate-900/[0.08] h-1.5 rounded-full overflow-hidden">
                        <div
                            className="bg-[#111827] h-full rounded-full transition-all duration-700"
                            style={{ width: `${Math.min(100, stats.targets.achievement)}%` }}
                        />
                    </div>
                </div>

                {/* Pipeline KPI */}
                <div className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4">
                    <div className="flex items-start justify-between gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                            <TrendingUp size={17} aria-hidden="true" />
                        </div>
                        <Link
                            href="/leads/kanban"
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#475569] hover:text-[#0f172a] transition-colors whitespace-nowrap"
                        >
                            Lead pipeline <ArrowRight size={12} aria-hidden="true" />
                        </Link>
                    </div>
                    <div className="grid grid-cols-3 gap-3">
                        <div>
                            <p className="text-[11.5px] font-medium text-[#64748b]">Total leads</p>
                            <p className="text-[22px] font-semibold text-[#0f172a] tabular-nums tracking-[-0.02em] mt-0.5">
                                {stats.leads.total}
                            </p>
                        </div>
                        <div>
                            <p className="text-[11.5px] font-medium text-[#64748b]">New</p>
                            <p className="text-[22px] font-semibold text-[#0f172a] tabular-nums tracking-[-0.02em] mt-0.5">
                                {stats.leads.new}
                            </p>
                        </div>
                        <div>
                            <p className="text-[11.5px] font-medium text-[#64748b]">Won</p>
                            <p className="text-[22px] font-semibold text-[#15803d] tabular-nums tracking-[-0.02em] mt-0.5">
                                {stats.leads.won}
                            </p>
                        </div>
                    </div>
                </div>

                {/* Contracts KPI */}
                <div className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4">
                    <div className="flex items-start justify-between gap-3">
                        <div className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                            <Briefcase size={17} aria-hidden="true" />
                        </div>
                        <Link
                            href="/crm/contracts"
                            className="inline-flex items-center gap-1 text-[12px] font-medium text-[#475569] hover:text-[#0f172a] transition-colors whitespace-nowrap"
                        >
                            Contracts <ArrowRight size={12} aria-hidden="true" />
                        </Link>
                    </div>
                    <div>
                        <p className="text-[12px] font-medium text-[#64748b]">Active contracts</p>
                        <h3 className="text-[28px] font-semibold text-[#0f172a] tracking-[-0.03em] tabular-nums leading-tight mt-0.5">
                            {stats.contracts.active}
                        </h3>
                    </div>
                    <p className="text-[11.5px] text-[#64748b]">Currently active client agreements</p>
                </div>
            </div>

            {/* Recent Lists Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Recent Leads */}
                <div className="ent-card overflow-hidden flex flex-col">
                    <div className="flex items-center justify-between px-5 py-4 border-b border-slate-900/[0.06]">
                        <div className="flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                <Users size={13.5} aria-hidden="true" />
                            </span>
                            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Recent leads</h3>
                        </div>
                        <Link
                            href="/leads/list"
                            className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a] transition-colors whitespace-nowrap"
                        >
                            View all
                        </Link>
                    </div>
                    <div className="divide-y divide-slate-900/[0.05]">
                        {recentLeads.length === 0 ? (
                            <p className="text-[12.5px] text-[#64748b] text-center py-12 px-5">
                                No recent leads found.
                            </p>
                        ) : (
                            recentLeads.map((lead: any) => (
                                <Link
                                    key={lead.id}
                                    href={`/leads/${lead.id}`}
                                    className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-white/70 transition-colors"
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="h-9 w-9 rounded-full bg-[#111827] text-white flex items-center justify-center font-medium text-[12px] shrink-0">
                                            {(lead.name || 'L').substring(0, 2).toUpperCase()}
                                        </div>
                                        <div className="min-w-0">
                                            <h4 className="text-[13px] font-medium text-[#0f172a] truncate">{lead.name}</h4>
                                            <p className="text-[11.5px] text-[#64748b] truncate">{lead.company || 'Individual'}</p>
                                        </div>
                                    </div>
                                    <span className={`${getLeadStatusClass(lead.status)} capitalize shrink-0`}>
                                        {lead.status}
                                    </span>
                                </Link>
                            ))
                        )}
                    </div>
                </div>

                {/* Active Contracts */}
                <div className="ent-card overflow-hidden flex flex-col">
                    <div className="flex items-center justify-between px-5 py-4 border-b border-slate-900/[0.06]">
                        <div className="flex items-center gap-2.5">
                            <span className="w-7 h-7 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                <Briefcase size={13.5} aria-hidden="true" />
                            </span>
                            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">Active contracts</h3>
                        </div>
                        <Link
                            href="/crm/contracts"
                            className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a] transition-colors whitespace-nowrap"
                        >
                            View all
                        </Link>
                    </div>
                    <div className="divide-y divide-slate-900/[0.05]">
                        {recentContracts.length === 0 ? (
                            <p className="text-[12.5px] text-[#64748b] text-center py-12 px-5">
                                No active contracts found.
                            </p>
                        ) : (
                            recentContracts.map((contract: any) => (
                                <Link
                                    key={contract.id}
                                    href={`/crm/contracts/${contract.id}`}
                                    className="flex items-center justify-between gap-3 px-5 py-3.5 hover:bg-white/70 transition-colors"
                                >
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="h-9 w-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                            <Briefcase size={14} aria-hidden="true" />
                                        </div>
                                        <div className="min-w-0">
                                            <h4 className="text-[13px] font-medium text-[#0f172a] truncate">{contract.title}</h4>
                                            <p className="text-[11.5px] text-[#64748b] truncate">
                                                {contract.client?.companyName || contract.client?.name || 'Client'}
                                            </p>
                                        </div>
                                    </div>
                                    <div className="text-right shrink-0">
                                        <p className="text-[13px] font-semibold text-[#0f172a] tabular-nums">
                                            {formatCurrency(contract.totalValue, contract.currency || 'INR')}
                                        </p>
                                        <p className="text-[11px] text-[#64748b]">Contract value</p>
                                    </div>
                                </Link>
                            ))
                        )}
                    </div>
                </div>
            </div>
        </div>
    );
}
