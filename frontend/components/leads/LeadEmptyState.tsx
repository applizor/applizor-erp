import React from 'react';
import Link from 'next/link';
import { Activity, Plus, Upload } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

export function LeadEmptyState() {
    return (
        <EmptyState
            icon={Activity}
            title="Registry Empty"
            description="The opportunity pipeline currently holds zero intelligence records. Initialize acquisition protocols to begin tracking."
            action={
                <>
                    <Link
                        href="/leads/create"
                        className="flex items-center gap-2 px-5 py-2.5 bg-primary-900 text-white rounded text-[10px] font-black uppercase tracking-widest hover:bg-black transition-all shadow-xl shadow-primary-900/10 active:scale-95"
                    >
                        <Plus size={14} />
                        Acquire Intelligence
                    </Link>
                    <button
                        type="button"
                        className="flex items-center gap-2 px-5 py-2.5 bg-white text-gray-600 rounded text-[10px] font-black uppercase tracking-widest hover:bg-gray-50 hover:text-gray-900 transition-all border border-gray-200 shadow-sm active:scale-95"
                    >
                        <Upload size={14} />
                        Import Batch
                    </button>
                </>
            }
        />
    );
}
