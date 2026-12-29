import React from 'react';
import Link from 'next/link';
import { Users, Plus, FileText } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

export function ClientEmptyState() {
    return (
        <EmptyState
            icon={Users}
            title="No clients yet"
            description="Get started by adding your first client. Manage customers, vendors, or partners in one directory."
            action={
                <>
                    <Link
                        href="/clients/create"
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Plus size={14} aria-hidden="true" />
                        Add client
                    </Link>
                    <a
                        href="#"
                        className="btn-secondary gap-1.5 whitespace-nowrap"
                    >
                        <FileText size={14} aria-hidden="true" />
                        Import CSV
                    </a>
                </>
            }
        />
    );
}
