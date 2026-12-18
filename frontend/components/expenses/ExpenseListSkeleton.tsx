import { TableRowSkeleton } from '@/components/ui/Skeleton';

/** Loading state for the expenses table (skeleton rows, one per expected row). */
export function ExpenseListSkeleton({ rows = 6, columns = 6 }: { rows?: number; columns?: number }) {
    return <TableRowSkeleton rows={rows} columns={columns} />;
}
