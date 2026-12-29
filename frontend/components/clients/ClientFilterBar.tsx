import React from 'react';
import { Filter, X } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';

interface ClientFilterBarProps {
    filters: {
        clientType: string;
        status: string;
    };
    onFilterChange: (key: string, value: string) => void;
    onClearFilters: () => void;
}

export function ClientFilterBar({ filters, onFilterChange, onClearFilters }: ClientFilterBarProps) {
    const hasActiveFilters = filters.clientType !== '' || filters.status !== '';

    return (
        <div className="ent-card p-3 flex items-center gap-3 flex-wrap">
            <div className="flex items-center text-[12px] font-medium text-[#64748b] px-1">
                <Filter size={14} className="mr-1.5 text-[#475569]" aria-hidden="true" />
                Filters
            </div>

            <CustomSelect
                value={filters.clientType}
                onChange={(val) => onFilterChange('clientType', val)}
                searchable={false}
                options={[
                    { label: 'All types', value: '' },
                    { label: 'Customer', value: 'customer' },
                    { label: 'Vendor', value: 'vendor' },
                    { label: 'Partner', value: 'partner' }
                ]}
                placeholder="All types"
                ariaLabel="Filter by client type"
                className="w-[165px]"
            />

            <CustomSelect
                value={filters.status}
                onChange={(val) => onFilterChange('status', val)}
                searchable={false}
                options={[
                    { label: 'All statuses', value: '' },
                    { label: 'Active', value: 'active' },
                    { label: 'Inactive', value: 'inactive' }
                ]}
                placeholder="All statuses"
                ariaLabel="Filter by client status"
                className="w-[165px]"
            />

            {hasActiveFilters && (
                <button
                    type="button"
                    onClick={onClearFilters}
                    className="btn-secondary h-9 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                >
                    <X size={13} aria-hidden="true" />
                    Reset
                </button>
            )}
        </div>
    );
}
