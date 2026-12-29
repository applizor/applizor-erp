'use client';

import { useEffect, useState } from 'react';
import { RotateCcw, Search } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import type { CompanyUserOption } from '@/lib/api/helpdesk';

export interface HelpdeskFilters {
    status: string;
    priority: string;
    assignedToId: string;
    breached: boolean;
    q: string;
}

export const DEFAULT_HELPDESK_FILTERS: HelpdeskFilters = {
    status: 'open',
    priority: '',
    assignedToId: '',
    breached: false,
    q: '',
};

interface HelpdeskFilterBarProps {
    filters: HelpdeskFilters;
    /** Company users for the assignee select (empty while loading). */
    assignees: CompanyUserOption[];
    /** Shown under the assignee select when the user list could not be loaded. */
    assigneesError?: string;
    onChange: (patch: Partial<HelpdeskFilters>) => void;
    onClear: () => void;
}

/**
 * `/helpdesk` filter bar (spec §9.1): status, priority, assignee, SLA-breached
 * toggle and a debounced subject search (only 0 or >= 2 characters reach the
 * API). Presentational: it owns the search input's local value, never the
 * applied filter state.
 */
export function HelpdeskFilterBar({
    filters,
    assignees,
    assigneesError,
    onChange,
    onClear,
}: HelpdeskFilterBarProps) {
    const [search, setSearch] = useState(filters.q);

    // Parent resets (Clear) flow back into the input.
    useEffect(() => {
        setSearch(filters.q);
    }, [filters.q]);

    // Debounce the search: the input stays responsive, the request waits for a pause.
    useEffect(() => {
        const trimmed = search.trim();
        if (trimmed === filters.q) return;
        const timeoutId = setTimeout(() => onChange({ q: trimmed }), 300);
        return () => clearTimeout(timeoutId);
    }, [search, filters.q, onChange]);

    const hasActiveFilters =
        filters.status !== DEFAULT_HELPDESK_FILTERS.status ||
        Boolean(filters.priority) ||
        Boolean(filters.assignedToId) ||
        filters.breached ||
        Boolean(filters.q);

    return (
        <div className="ent-card p-3">
            <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
                <div className="min-w-0 md:w-40">
                    <span className="ent-label block">
                        Status
                    </span>
                    <CustomSelect
                        searchable={false}
                        ariaLabel="Status filter"
                        value={filters.status}
                        onChange={(val) => onChange({ status: val })}
                        options={[
                            { label: 'Open', value: 'open' },
                            { label: 'In progress', value: 'in-progress' },
                            { label: 'Resolved', value: 'resolved' },
                            { label: 'Closed', value: 'closed' },
                            { label: 'All statuses', value: '' },
                        ]}
                    />
                </div>

                <div className="min-w-0 md:w-40">
                    <span className="ent-label block">
                        Priority
                    </span>
                    <CustomSelect
                        searchable={false}
                        ariaLabel="Priority filter"
                        value={filters.priority}
                        onChange={(val) => onChange({ priority: val })}
                        options={[
                            { label: 'Any priority', value: '' },
                            { label: 'Low', value: 'low' },
                            { label: 'Medium', value: 'medium' },
                            { label: 'High', value: 'high' },
                            { label: 'Urgent', value: 'urgent' },
                        ]}
                    />
                </div>

                <div className="min-w-0 md:w-52">
                    <span className="ent-label block">
                        Assignee
                    </span>
                    <CustomSelect
                        searchable
                        ariaLabel="Assignee filter"
                        value={filters.assignedToId}
                        onChange={(val) => onChange({ assignedToId: val })}
                        options={[
                            { label: 'All assignees', value: '' },
                            ...assignees.map((user) => ({
                                label: user.name,
                                value: user.id,
                            })),
                        ]}
                    />
                    {assigneesError && (
                        <p role="status" className="mt-1 text-[11px] font-medium text-rose-600">
                            {assigneesError}
                        </p>
                    )}
                </div>

                <div className="flex min-w-0 items-center md:h-[36px]">
                    <label
                        htmlFor="helpdesk-breached"
                        className="inline-flex h-full min-h-[36px] cursor-pointer select-none items-center gap-2 rounded-lg border border-slate-900/[0.08] bg-white px-3 text-[12px] font-medium text-slate-600 transition-colors hover:border-slate-300 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-slate-900/20"
                    >
                        <input
                            id="helpdesk-breached"
                            type="checkbox"
                            className="h-3.5 w-3.5 accent-rose-600"
                            checked={filters.breached}
                            onChange={(e) => onChange({ breached: e.target.checked })}
                        />
                        SLA breached
                    </label>
                </div>

                <div className="min-w-0 md:min-w-[200px] md:flex-1">
                    <label htmlFor="helpdesk-search" className="ent-label">
                        Search
                    </label>
                    <div className="relative">
                        <Search
                            size={13}
                            aria-hidden="true"
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                            id="helpdesk-search"
                            type="search"
                            maxLength={100}
                            placeholder="Subject (2+ characters)"
                            className="ent-input w-full pl-8"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                    </div>
                </div>

                {hasActiveFilters && (
                    <button
                        type="button"
                        onClick={onClear}
                        className="ent-button-secondary inline-flex items-center gap-1.5"
                    >
                        <RotateCcw size={13} aria-hidden="true" />
                        Clear
                    </button>
                )}
            </div>
        </div>
    );
}

export default HelpdeskFilterBar;
