import React from 'react';
import Link from 'next/link';
import { Users, Plus, FileText } from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';

export function ClientEmptyState() {
    return (
        <EmptyState
            icon={Users}
            title="No clients yet"
            description="Get started by creating your first client. You can add customers, vendors, or partners to manage your business relationships."
            action={
                <>
                    <Link
                        href="/clients/create"
                        className="inline-flex items-center px-4 py-2 border border-transparent rounded-md shadow-sm text-sm font-medium text-white bg-primary-600 hover:bg-primary-700 transition-colors"
                    >
                        <Plus size={18} className="mr-2" />
                        Add Your First Client
                    </Link>
                    <a
                        href="#"
                        className="inline-flex items-center px-4 py-2 border border-gray-300 rounded-md shadow-sm text-sm font-medium text-gray-700 bg-white hover:bg-gray-50 transition-colors"
                    >
                        <FileText size={18} className="mr-2" />
                        Import from CSV
                    </a>
                </>
            }
        />
    );
}
