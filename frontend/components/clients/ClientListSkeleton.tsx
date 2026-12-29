import React from 'react';
import { TableRowSkeleton, Skeleton } from '@/components/ui/Skeleton';

export function ClientListSkeleton() {
    return (
        <div className="ent-card overflow-hidden">
            <div className="ent-table-container">
                <table className="ent-table">
                    <thead>
                        <tr>
                            {['Client', 'Contact', 'Location', 'Type', 'Status', 'Actions'].map((header) => (
                                <th key={header}>
                                    <Skeleton className="h-3 w-20" />
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody>
                        <TableRowSkeleton columns={6} rows={5} />
                    </tbody>
                </table>
            </div>
        </div>
    );
}
