import { Check, Clock, X } from 'lucide-react';
import { ExpenseApproval } from '@/lib/api/expenses';
import { formatDateTime } from '@/lib/format';

const STEP_STYLES: Record<ExpenseApproval['status'], { badge: string; icon: typeof Check; iconClass: string; label: string }> = {
    approved: { badge: 'ent-badge-success', icon: Check, iconClass: 'bg-emerald-50 text-emerald-600 border-emerald-100', label: 'Approved' },
    rejected: { badge: 'ent-badge-danger', icon: X, iconClass: 'bg-rose-50 text-rose-600 border-rose-100', label: 'Rejected' },
    pending: { badge: 'ent-badge-neutral', icon: Clock, iconClass: 'bg-slate-50 text-slate-500 border-slate-200', label: 'Pending' },
};

interface ExpenseApprovalTimelineProps {
    approvals: ExpenseApproval[];
    currentLevel: number;
    totalLevels: number;
}

/**
 * Ordered approval steps with status badges. The active level is highlighted;
 * a pending step after a rejection stays visually muted.
 */
export function ExpenseApprovalTimeline({ approvals, currentLevel, totalLevels }: ExpenseApprovalTimelineProps) {
    if (approvals.length === 0) {
        return (
            <div className="rounded-md border border-dashed border-slate-200 bg-slate-50/50 px-4 py-5 text-center">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">No approval levels configured</p>
                <p className="mt-1 text-xs font-medium text-slate-400">This expense stays pending for administrators.</p>
            </div>
        );
    }

    return (
        <ol className="space-y-0">
            {approvals.map((approval, index) => {
                const step = STEP_STYLES[approval.status];
                const Icon = step.icon;
                const isActive = approval.status === 'pending' && approval.level === currentLevel;
                const isLast = index === approvals.length - 1;
                return (
                    <li key={approval.id} className="flex gap-3">
                        <div className="flex flex-col items-center">
                            <span
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full border ${isActive ? 'border-amber-200 bg-amber-50 text-amber-600' : step.iconClass}`}
                                aria-hidden="true"
                            >
                                <Icon size={13} />
                            </span>
                            {!isLast && <span className="w-px flex-1 bg-slate-200" aria-hidden="true" />}
                        </div>
                        <div className={`min-w-0 flex-1 ${isLast ? 'pb-0' : 'pb-4'}`}>
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="text-xs font-black text-slate-900">
                                    Level {approval.level} · {approval.approver?.firstName} {approval.approver?.lastName}
                                </p>
                                {isActive && (
                                    <span className="ent-badge ent-badge-warning inline-flex items-center gap-1.5">
                                        <span className="h-1.5 w-1.5 rounded-full bg-amber-500" aria-hidden="true" />
                                        Awaiting approval
                                    </span>
                                )}
                                <span className={`ent-badge inline-flex items-center gap-1.5 ${step.badge}`}>
                                    <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
                                    {step.label}
                                </span>
                            </div>
                            <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                {approval.approver?.employeeId || 'Approver'}
                                {approval.actionAt ? ` · ${formatDateTime(approval.actionAt)}` : ' · Not actioned yet'}
                            </p>
                            {approval.comments && (
                                <p className="mt-1.5 rounded-md bg-slate-50 px-3 py-2 text-xs font-medium text-slate-600">
                                    {approval.comments}
                                </p>
                            )}
                        </div>
                    </li>
                );
            })}
            <li className="pl-10 pt-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                {totalLevels} level{totalLevels === 1 ? '' : 's'} · current level {currentLevel}
            </li>
        </ol>
    );
}
