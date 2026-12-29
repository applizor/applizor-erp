import React from 'react';
import { TableRowSkeleton, Skeleton } from '@/components/ui/Skeleton';

export function LeadListSkeleton() {
    return (
        <div className="ent-card overflow-hidden">
            <div className="ent-table-container">
                <table className="ent-table">
                    <thead>
                        <tr>
                            {['Lead', 'Contact', 'Company', 'Stage', 'Source', 'Value', 'Actions'].map((header) => (
                                <th key={header}>
                                    <Skeleton className="h-3 w-16" />
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        <TableRowSkeleton columns={7} rows={6} />
                    </tbody>
                </table>
            </div>
        </div>
    );
}
