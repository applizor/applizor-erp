import { TableRowSkeleton } from '@/components/ui/Skeleton';

/** Loading state for the credit notes table. */
export function CreditNoteListSkeleton({ rows = 6 }: { rows?: number }) {
    return <TableRowSkeleton rows={rows} columns={7} />;
}
