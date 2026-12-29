'use client';

import { useEffect, useState } from 'react';
import { leavesApi } from '@/lib/api/attendance';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import PageHeader from '@/components/ui/PageHeader';
import { LeaveBalanceCards } from '@/components/hrms/attendance/LeaveBalanceCards';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { Search, RefreshCw, Users, Calendar } from 'lucide-react';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

export default function AllBalancesPage() {
    const { can } = usePermission();
    const [balances, setBalances] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [filters] = useState({
        employeeId: '',
        departmentId: '',
        year: new Date().getFullYear(),
    });
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const data = await leavesApi.getAllBalances(filters);
            setBalances(data);
        } catch (error) {
            console.error('Failed to load balances:', error);
        } finally {
            setLoading(false);
        }
    };

    if (!can('LeaveBalance', 'read')) {
        return <AccessDenied />;
    }

    const groupedBalances = balances.reduce((acc, curr) => {
        const empId = curr.employee?.id;
        if (!empId) return acc;

        if (!acc[empId]) {
            acc[empId] = {
                employee: curr.employee,
                balances: [],
            };
        }
        acc[empId].balances.push(curr);
        return acc;
    }, {} as Record<string, { employee: any; balances: any[] }>);

    if (loading) return <LoadingSpinner />;

    const filteredGroups = Object.values(groupedBalances).filter((group: any) => {
        const fullName = `${group.employee?.firstName || ''} ${group.employee?.lastName || ''}`.toLowerCase();
        const code = (group.employee?.employeeId || '').toLowerCase();
        const query = searchQuery.toLowerCase();
        return fullName.includes(query) || code.includes(query);
    });

    const totalAllocated = balances.reduce((sum, b) => sum + (Number(b.total ?? b.leaveType?.days) || 0), 0);
    const totalRemaining = balances.reduce((sum, b) => sum + (Number(b.remaining) || 0), 0);
    const totalPending = balances.reduce((sum, b) => sum + (Number(b.pending) || 0), 0);
    const remainingRate = totalAllocated > 0 ? Math.min(100, Math.round((totalRemaining / totalAllocated) * 100)) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Leave balances"
                subtitle={`Leave quotas and consumption across ${filteredGroups.length} employees`}
                icon={Users}
                actions={
                    <div className="flex items-center gap-2 w-full sm:w-auto">
                        <div className="relative flex-1 sm:w-64">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b] pointer-events-none" />
                            <input
                                type="text"
                                placeholder="Filter by employee…"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="ent-input pl-9 h-9 text-[12.5px]"
                            />
                        </div>
                        <button
                            onClick={loadData}
                            className="w-9 h-9 rounded-lg bg-white/90 border border-slate-900/[0.08] shadow-sm flex items-center justify-center text-[#475569] hover:text-[#0f172a] hover:bg-white transition-colors shrink-0"
                            title="Refresh"
                            aria-label="Refresh leave balances"
                        >
                            <RefreshCw className="w-4 h-4" />
                        </button>
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Tracked employees"
                    value={Object.keys(groupedBalances).length}
                    sublabel={`${filteredGroups.length} matching filter`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Remaining days"
                    value={Number(totalRemaining.toFixed(1))}
                    sublabel={`${remainingRate}% of ${Number(totalAllocated.toFixed(1))}d total quota`}
                    visual="ring"
                    progress={remainingRate}
                    highlight
                />
                <MicroBentoCard
                    label="Pending requests"
                    value={Number(totalPending.toFixed(1))}
                    sublabel="Days awaiting approval"
                    badge={totalPending > 0 ? 'Pending' : undefined}
                    badgeTone="warning"
                />
                <MicroBentoCard
                    label="Leave allocations"
                    value={balances.length}
                    sublabel={`${filters.year} entitlement cycle`}
                    visual="progress"
                    progress={100}
                />
            </div>

            <div className="space-y-4">
                {filteredGroups.map((group: any) => (
                    <div key={group.employee.id} className="ent-card p-5 space-y-4">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                            <div className="flex items-center gap-3 min-w-0">
                                <div className="h-9 w-9 rounded-full bg-[#111827] flex items-center justify-center text-white text-[11.5px] font-semibold shrink-0">
                                    {group.employee.firstName?.[0]}{group.employee.lastName?.[0]}
                                </div>
                                <div className="min-w-0">
                                    <h3 className="text-[14.5px] font-semibold text-[#0f172a] truncate">
                                        {group.employee.firstName} {group.employee.lastName}
                                    </h3>
                                    <div className="flex flex-wrap items-center gap-2 mt-0.5 text-[11.5px] text-[#64748b]">
                                        <span className="font-mono">{group.employee.employeeId}</span>
                                        <span className="ent-badge ent-badge-neutral">
                                            {group.employee.department?.name || 'Unassigned'}
                                        </span>
                                    </div>
                                </div>
                            </div>

                            <span className="ent-badge ent-badge-info gap-1 tabular-nums">
                                <Calendar className="w-3 h-3" /> {filters.year} cycle
                            </span>
                        </div>

                        <LeaveBalanceCards balances={group.balances} loading={false} />
                    </div>
                ))}

                {filteredGroups.length === 0 && (
                    <div className="ent-card text-center py-14 text-[#64748b] text-[13px]">
                        No leave balances match your search.
                    </div>
                )}
            </div>
        </div>
    );
}
