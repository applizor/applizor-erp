import { TableRowSkeleton } from '@/components/ui/Skeleton';

/** Loading state for the credit notes table. */
export function CreditNoteListSkeleton({ rows = 6, columns = 8 }: { rows?: number; columns?: number }) {
    return <TableRowSkeleton rows={rows} columns={columns} />;
}
