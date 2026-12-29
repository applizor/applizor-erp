import React from 'react';
import { Skeleton } from '../ui/Skeleton';

export function InvoiceListSkeleton() {
    return (
        <div className="space-y-6 animate-pulse">
            {/* Stats Skeletons */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {[1, 2, 3, 4].map((i) => (
                    <div key={i} className="ent-card p-5 space-y-3">
                        <Skeleton className="h-3 w-20" />
                        <Skeleton className="h-8 w-24" />
                        <Skeleton className="h-2 w-full" />
                    </div>
                ))}
            </div>

            {/* Table Skeleton */}
            <div className="ent-card overflow-hidden">
                <div className="p-5 sm:p-6 border-b border-slate-900/[0.06] flex justify-between items-center">
                    <Skeleton className="h-7 w-48" />
                    <div className="flex gap-3">
                        <Skeleton className="h-9 w-32 rounded-lg" />
                        <Skeleton className="h-9 w-36 rounded-lg" />
                    </div>
                </div>

                <div className="overflow-x-auto">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                {['Invoice #', 'Client', 'Date', 'Amount', 'Status', 'Actions'].map((header, i) => (
                                    <th key={i} className="px-6 py-4">
                                        <Skeleton className="h-3 w-16" />
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {[1, 2, 3, 4, 5, 6].map((row) => (
                                <tr key={row}>
                                    <td className="px-6 py-4"><Skeleton className="h-4 w-24" /></td>
                                    <td className="px-6 py-4"><Skeleton className="h-4 w-32" /></td>
                                    <td className="px-6 py-4"><Skeleton className="h-4 w-20" /></td>
                                    <td className="px-6 py-4"><Skeleton className="h-4 w-24" /></td>
                                    <td className="px-6 py-4"><Skeleton className="h-6 w-20 rounded-[6px]" /></td>
                                    <td className="px-6 py-4"><Skeleton className="h-8 w-10 rounded-lg" /></td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
