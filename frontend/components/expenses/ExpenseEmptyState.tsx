import { ReactNode } from 'react';
import { Receipt } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

/** Empty state for expense lists (optionally with the submit CTA). */
export function ExpenseEmptyState({ action, title = 'No expenses', description }: { action?: ReactNode; title?: string; description?: string }) {
    return (
        <EmptyState
            icon={Receipt}
            title={title}
            description={description ?? 'Expense submissions will appear here once they are created.'}
            action={action}
        />
    );
}
