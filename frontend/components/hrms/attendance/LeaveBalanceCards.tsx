import React from 'react';
import { AlertCircle } from 'lucide-react';

interface LeaveBalance {
    id: string;
    leaveType: {
        id: string;
        name: string;
        days: number;
        color: string;
        accrualType?: string;
        accrualRate?: number;
    };
    used: number;
    pending: number;
    remaining: number;
}

interface LeaveBalanceCardsProps {
    balances: LeaveBalance[];
    loading: boolean;
}

export const LeaveBalanceCards: React.FC<LeaveBalanceCardsProps> = ({ balances, loading }) => {
    if (loading) {
        return (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
                {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="bg-white/60 p-3.5 rounded-xl border border-white animate-pulse">
                        <div className="h-3 bg-slate-200/70 rounded w-20 mb-2.5" />
                        <div className="flex justify-between items-end">
                            <div className="h-6 bg-slate-200/70 rounded w-12" />
                            <div className="h-3 bg-slate-200/70 rounded w-10" />
                        </div>
                    </div>
                ))}
            </div>
        );
    }

    if (balances.length === 0) {
        return (
            <div className="bg-[#f8fafc] border border-slate-900/[0.06] rounded-xl p-3.5 flex items-center text-[#64748b] text-[12.5px]">
                <AlertCircle size={14} className="mr-2 shrink-0" />
                <span>No active leave allocations found.</span>
            </div>
        );
    }

    return (
        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3">
            {balances.map((balance: any) => {
                const total = balance.total ?? balance.leaveType.days;
                const color = balance.leaveType?.color || '#111827';
                const remainingPct = total > 0 ? Math.min(100, Math.round((balance.remaining / total) * 100)) : 0;

                return (
                    <div
                        key={balance.id}
                        className="rounded-xl bg-[#f8fafc]/90 border border-white p-3.5 space-y-2.5 transition-colors hover:bg-white"
                    >
                        <div className="flex items-center justify-between gap-2">
                            <div className="flex items-center gap-2 min-w-0">
                                <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: color }}
                                    aria-hidden="true"
                                />
                                <h4 className="text-[12.5px] font-medium text-[#334155] truncate">
                                    {balance.leaveType?.name || 'Leave'}
                                </h4>
                            </div>
                            {balance.leaveType?.accrualRate > 0 && (
                                <span className="ent-badge ent-badge-info shrink-0">
                                    +{balance.leaveType.accrualRate}/{balance.leaveType.accrualType === 'monthly' ? 'mo' : 'd'}
                                </span>
                            )}
                        </div>

                        <div className="flex items-baseline justify-between gap-2 tabular-nums">
                            <div className="flex items-baseline gap-1">
                                <span className="text-[21px] font-semibold text-[#0f172a] leading-none">
                                    {balance.remaining}
                                </span>
                                <span className="text-[12px] text-[#64748b]">/ {total}</span>
                            </div>
                            <span className="text-[11px] font-medium text-[#64748b]">days left</span>
                        </div>

                        <div className="w-full bg-slate-900/[0.07] rounded-full h-1.5 overflow-hidden">
                            <div
                                className="h-full rounded-full transition-all duration-500"
                                style={{
                                    width: `${remainingPct}%`,
                                    backgroundColor: color,
                                }}
                            />
                        </div>

                        <div className="flex items-center justify-between text-[11px] text-[#64748b] tabular-nums">
                            <span>{balance.used} used</span>
                            {balance.pending > 0 && (
                                <span className="text-[#c2410c] font-medium">{balance.pending} pending</span>
                            )}
                        </div>
                    </div>
                );
            })}
        </div>
    );
};
