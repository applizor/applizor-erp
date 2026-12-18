import { ExpenseStatus } from '@/lib/api/expenses';

const STATUS_STYLES: Record<ExpenseStatus, { badge: string; dot: string; label: string }> = {
    pending: { badge: 'ent-badge-warning', dot: 'bg-amber-500', label: 'Pending' },
    under_review: { badge: 'ent-badge-info', dot: 'bg-sky-500', label: 'Under review' },
    approved: { badge: 'ent-badge-success', dot: 'bg-emerald-500', label: 'Approved' },
    rejected: { badge: 'ent-badge-danger', dot: 'bg-rose-500', label: 'Rejected' },
    paid: { badge: 'ent-badge-neutral', dot: 'bg-slate-500', label: 'Paid' },
};

/** Status badge = token background + dot + text label (never color-only). */
export function ExpenseStatusBadge({ status }: { status: ExpenseStatus }) {
    const style = STATUS_STYLES[status] ?? STATUS_STYLES.pending;
    return (
        <span className={`ent-badge inline-flex items-center gap-1.5 ${style.badge}`}>
            <span className={`w-1.5 h-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
            {style.label}
        </span>
    );
}
