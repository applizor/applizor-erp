import { Check, Clock, X } from 'lucide-react';
import { ExpenseApproval } from '@/lib/api/expenses';
import { formatDateTime } from '@/lib/format';

const STEP_STYLES: Record<ExpenseApproval['status'], { badge: string; icon: typeof Check; iconClass: string; label: string }> = {
    approved: { badge: 'ent-badge-success', icon: Check, iconClass: 'bg-[#e6f7ee] text-[#15803d]', label: 'Approved' },
    rejected: { badge: 'ent-badge-danger', icon: X, iconClass: 'bg-[#fdecec] text-[#be123c]', label: 'Rejected' },
    pending: { badge: 'ent-badge-neutral', icon: Clock, iconClass: 'bg-[#eef2f6] text-[#475569]', label: 'Pending' },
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
            <div className="rounded-xl border border-dashed border-slate-900/[0.12] bg-[#f8fafc] px-4 py-6 text-center">
                <p className="text-[12.5px] font-medium text-[#334155]">No approval levels configured</p>
                <p className="mt-1 text-[12px] text-[#64748b]">This expense stays pending for administrators.</p>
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
                                className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full ${isActive ? 'bg-[#fff2e5] text-[#c2410c]' : step.iconClass}`}
                                aria-hidden="true"
                            >
                                <Icon size={13} />
                            </span>
                            {!isLast && <span className="w-px flex-1 bg-slate-900/[0.08]" aria-hidden="true" />}
                        </div>
                        <div className={`min-w-0 flex-1 ${isLast ? 'pb-0' : 'pb-4'}`}>
                            <div className="flex flex-wrap items-center gap-2">
                                <p className="text-[13px] font-semibold text-[#0f172a]">
                                    Level {approval.level} · {approval.approver?.firstName} {approval.approver?.lastName}
                                </p>
                                {isActive && (
                                    <span className="ent-badge ent-badge-warning">
                                        <span className="h-1.5 w-1.5 rounded-full bg-[#ea580c]" aria-hidden="true" />
                                        Awaiting approval
                                    </span>
                                )}
                                <span className={`ent-badge ${step.badge}`}>
                                    <span className="h-1.5 w-1.5 rounded-full bg-current opacity-70" aria-hidden="true" />
                                    {step.label}
                                </span>
                            </div>
                            <p className="mt-0.5 text-[11.5px] text-[#64748b]">
                                {approval.approver?.employeeId || 'Approver'}
                                {approval.actionAt ? ` · ${formatDateTime(approval.actionAt)}` : ' · Not actioned yet'}
                            </p>
                            {approval.comments && (
                                <p className="mt-2 rounded-xl bg-[#f8fafc] px-3.5 py-2.5 text-[12.5px] text-[#334155]">
                                    {approval.comments}
                                </p>
                            )}
                        </div>
                    </li>
                );
            })}
            <li className="pl-10 pt-1 text-[11.5px] text-[#64748b]">
                {totalLevels} level{totalLevels === 1 ? '' : 's'} · current level {currentLevel}
            </li>
        </ol>
    );
}
