import React from 'react';
import { Filter, X } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';

interface QuotationFilterBarProps {
    filters: {
        status: string;
        clientId: string;
    };
    clients: Array<{ id: string; name: string }>;
    onFilterChange: (key: string, value: string) => void;
    onClearFilters: () => void;
}

export function QuotationFilterBar({ filters, clients, onFilterChange, onClearFilters }: QuotationFilterBarProps) {
    const hasActiveFilters = filters.status !== '' || filters.clientId !== '';

    return (
        <div className="ent-card p-3.5 mb-5">
            <div className="flex items-center gap-3 flex-wrap">
                <div className="flex items-center text-[12.5px] font-medium text-[#475569]">
                    <Filter size={14} className="mr-1.5 text-[#64748b]" />
                    Filters
                </div>

                <CustomSelect
                    value={filters.status}
                    onChange={(val) => onFilterChange('status', val)}
                    options={[
                        { label: 'All Status', value: '' },
                        { label: 'Draft', value: 'draft' },
                        { label: 'Sent', value: 'sent' },
                        { label: 'Accepted', value: 'accepted' },
                        { label: 'Rejected', value: 'rejected' },
                        { label: 'Expired', value: 'expired' }
                    ]}
                    placeholder="All Status"
                    className="w-[180px]"
                />

                <CustomSelect
                    value={filters.clientId}
                    onChange={(val) => onFilterChange('clientId', val)}
                    options={[
                        { label: 'All Clients', value: '' },
                        ...clients.map(client => ({ label: client.name, value: client.id }))
                    ]}
                    placeholder="All Clients"
                    className="w-[200px]"
                />

                {hasActiveFilters && (
                    <button
                        onClick={onClearFilters}
                        className="inline-flex items-center px-3 py-1.5 text-sm text-[#475569] hover:text-[#0f172a] rounded-lg hover:bg-slate-100 transition-colors"
                    >
                        <X size={14} className="mr-1" />
                        Clear Filters
                    </button>
                )}

                {hasActiveFilters && (
                    <div className="text-sm text-[#64748b]">
                        {Object.values(filters).filter(v => v !== '').length} filter(s) active
                    </div>
                )}
            </div>
        </div>
    );
}
