import { CustomSelect } from '@/components/ui/CustomSelect';
import { Filter, X } from 'lucide-react';

interface LeadFilterBarProps {
    filters: {
        status: string;
        source: string;
        priority: string;
    };
    onFilterChange: (key: string, value: string) => void;
    onClearFilters: () => void;
}

export function LeadFilterBar({ filters, onFilterChange, onClearFilters }: LeadFilterBarProps) {
    const hasActiveFilters = filters.status !== '' || filters.source !== '' || filters.priority !== '';

    return (
        <div className="ent-card p-3 flex flex-col md:flex-row items-center gap-3">
            <div className="flex items-center gap-2 px-2 md:border-r border-slate-900/[0.06] min-w-max">
                <Filter size={14} className="text-[#475569]" aria-hidden="true" />
                <span className="text-[12px] font-medium text-[#64748b]">Filters</span>
            </div>

            <div className="flex-1 grid grid-cols-1 sm:grid-cols-3 gap-2.5 w-full">
                <div className="relative">
                    <CustomSelect
                        value={filters.status}
                        onChange={(val) => onFilterChange('status', val)}
                        searchable={false}
                        options={[
                            { label: 'Status: All', value: '' },
                            { label: 'New', value: 'new' },
                            { label: 'Contacted', value: 'contacted' },
                            { label: 'Qualified', value: 'qualified' },
                            { label: 'Proposal', value: 'proposal' },
                            { label: 'Negotiation', value: 'negotiation' },
                            { label: 'Won', value: 'won' },
                            { label: 'Lost', value: 'lost' }
                        ]}
                        placeholder="Status: All"
                        ariaLabel="Filter by lead status"
                        className="w-full"
                    />
                </div>

                <div className="relative">
                    <CustomSelect
                        value={filters.priority}
                        onChange={(val) => onFilterChange('priority', val)}
                        searchable={false}
                        options={[
                            { label: 'Priority: All', value: '' },
                            { label: 'Low', value: 'low' },
                            { label: 'Medium', value: 'medium' },
                            { label: 'High', value: 'high' }
                        ]}
                        placeholder="Priority: All"
                        ariaLabel="Filter by lead priority"
                        className="w-full"
                    />
                </div>

                <div className="relative">
                    <CustomSelect
                        value={filters.source}
                        onChange={(val) => onFilterChange('source', val)}
                        searchable={false}
                        options={[
                            { label: 'Source: All', value: '' },
                            { label: 'Website', value: 'website' },
                            { label: 'Referral', value: 'referral' },
                            { label: 'LinkedIn', value: 'linkedin' },
                            { label: 'Cold call', value: 'cold_call' },
                            { label: 'Other', value: 'other' }
                        ]}
                        placeholder="Source: All"
                        ariaLabel="Filter by lead source"
                        className="w-full"
                    />
                </div>
            </div>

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
