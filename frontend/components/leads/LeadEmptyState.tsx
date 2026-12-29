import React from 'react';
import Link from 'next/link';
import { Activity, Plus, Upload } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

export function LeadEmptyState() {
    return (
        <EmptyState
            icon={Activity}
            title="No leads yet"
            description="Add your first lead to start tracking prospects and opportunities in your sales pipeline."
            action={
                <>
                    <Link
                        href="/leads/create"
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" />
                        Add lead
                    </Link>
                    <button
                        type="button"
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        <Upload size={14} aria-hidden="true" />
                        Import batch
                    </button>
                </>
            }
        />
    );
}
