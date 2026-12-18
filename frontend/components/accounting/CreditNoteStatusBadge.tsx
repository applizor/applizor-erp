import { CreditNoteStatus } from '@/lib/api/accounting';

const STATUS_STYLES: Record<CreditNoteStatus, { badge: string; dot: string; label: string }> = {
    draft: { badge: 'ent-badge-neutral', dot: 'bg-slate-400', label: 'Draft' },
    applied: { badge: 'ent-badge-success', dot: 'bg-emerald-500', label: 'Applied' },
};

/** Credit note status = token background + dot + text label (never color-only). */
export function CreditNoteStatusBadge({ status }: { status: CreditNoteStatus }) {
    const style = STATUS_STYLES[status] ?? STATUS_STYLES.draft;
    return (
        <span className={`ent-badge inline-flex items-center gap-1.5 ${style.badge}`}>
            <span className={`h-1.5 w-1.5 rounded-full ${style.dot}`} aria-hidden="true" />
            {style.label}
        </span>
    );
}
