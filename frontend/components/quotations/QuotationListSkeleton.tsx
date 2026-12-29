import React from 'react';

export function QuotationListSkeleton() {
    return (
        <div className="ent-card overflow-hidden animate-pulse">
            <div className="overflow-x-auto">
                <table className="ent-table">
                    <thead>
                        <tr>
                            {['Quotation #', 'Lead/Client', 'Date', 'Valid Until', 'Total', 'Status', 'Actions'].map((header, i) => (
                                <th key={i} className="px-6 py-3 text-left">
                                    <div className="h-3.5 bg-slate-200/80 rounded w-24"></div>
                                </th>
                            ))}
                        </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-900/[0.06]">
                        {[1, 2, 3, 4, 5].map((row) => (
                            <tr key={row}>
                                <td className="px-6 py-4">
                                    <div className="h-4 bg-slate-200/70 rounded w-20"></div>
                                </td>
                                <td className="px-6 py-4">
                                    <div className="h-4 bg-slate-200/70 rounded w-32 mb-2"></div>
                                    <div className="h-3 bg-slate-200/50 rounded w-24"></div>
                                </td>
                                <td className="px-6 py-4">
                                    <div className="h-4 bg-slate-200/70 rounded w-24"></div>
                                </td>
                                <td className="px-6 py-4">
                                    <div className="h-4 bg-slate-200/70 rounded w-24"></div>
                                </td>
                                <td className="px-6 py-4">
                                    <div className="h-4 bg-slate-200/70 rounded w-28"></div>
                                </td>
                                <td className="px-6 py-4">
                                    <div className="h-6 bg-slate-200/70 rounded-[6px] w-20"></div>
                                </td>
                                <td className="px-6 py-4">
                                    <div className="h-8 bg-slate-200/70 rounded-lg w-24"></div>
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
        </div>
    );
}
