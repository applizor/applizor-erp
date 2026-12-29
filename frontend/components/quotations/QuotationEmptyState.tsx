import React from 'react';
import Link from 'next/link';
import { FileText, Plus } from 'lucide-react';

export function QuotationEmptyState() {
    return (
        <div className="ent-card border-dashed border-slate-900/[0.14] text-center py-12 px-6">
            <div className="inline-flex items-center justify-center w-14 h-14 rounded-xl bg-white border border-slate-900/[0.08] text-[#64748b] mb-4 shadow-[var(--shadow-xs)]">
                <FileText className="w-6 h-6" aria-hidden="true" />
            </div>
            <h3 className="text-[15px] font-semibold text-[#0f172a] mb-1.5">No quotations yet</h3>
            <p className="text-[13px] text-[#64748b] mb-5 max-w-sm mx-auto">
                Create your first quotation to send proposals to leads and clients.
            </p>
            <Link
                href="/quotations/create"
                className="btn-primary inline-flex items-center gap-2"
            >
                <Plus size={15} aria-hidden="true" />
                Create first quotation
            </Link>
        </div>
    );
}
