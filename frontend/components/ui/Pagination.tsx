'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';

export interface PaginationProps {
    /** Current page (1-based). */
    page: number;
    /** Rows per page. */
    pageSize: number;
    /** Total number of rows across all pages. */
    total: number;
    /** Called with the requested page (always within 1..totalPages). */
    onPageChange: (page: number) => void;
    /** When provided, a rows-per-page selector is rendered. */
    onPageSizeChange?: (pageSize: number) => void;
    /** Options for the rows-per-page selector. */
    pageSizeOptions?: number[];
    /** Disables every control (e.g. while a request is in flight). */
    disabled?: boolean;
    /** Extra classes appended to the footer container (layout only). */
    className?: string;
}

/**
 * Shared accessible pagination footer for dense ERP tables.
 * Purely presentational: it owns no page state, it only reports intent.
 */
export function Pagination({
    page,
    pageSize,
    total,
    onPageChange,
    onPageSizeChange,
    pageSizeOptions = [10, 25, 50, 100],
    disabled = false,
    className = '',
}: PaginationProps) {
    const safePageSize = Math.max(1, pageSize);
    const totalPages = Math.max(1, Math.ceil(total / safePageSize));
    const currentPage = Math.min(Math.max(1, page), totalPages);
    const isFirst = currentPage <= 1;
    const isLast = currentPage >= totalPages;
    // Keep the current size selectable even if the caller forgot it in the options.
    const sizeOptions = pageSizeOptions.includes(safePageSize)
        ? pageSizeOptions
        : [...pageSizeOptions, safePageSize].sort((a, b) => a - b);

    const controlClass =
        'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-white bg-white/88 text-[#475569] shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)] transition-[background-color,color,border-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-white hover:text-[#0f172a] active:scale-[0.94] disabled:active:scale-100 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20';

    return (
        <nav
            aria-label="Pagination"
            className={`flex flex-wrap items-center justify-between gap-3 border-t border-slate-900/[0.06] bg-white/40 px-4 py-3 ${className}`}
        >
            <p aria-live="polite" className="text-[12px] font-normal text-[#64748b] tabular-nums">
                Page <span aria-current="page" className="font-semibold text-[#0f172a]">{currentPage}</span> of{' '}
                <span className="font-semibold text-[#0f172a]">{totalPages}</span>
                <span aria-hidden="true"> · </span>
                <span className="sr-only">Total: </span>
                <span className="font-semibold text-[#0f172a]">{total}</span> {total === 1 ? 'item' : 'items'}
            </p>

            <div className="flex items-center gap-2">
                {onPageSizeChange && (
                    <div className="w-[118px]">
                        <CustomSelect
                            searchable={false}
                            disabled={disabled}
                            ariaLabel="Rows per page"
                            value={String(safePageSize)}
                            onChange={(val) => onPageSizeChange(Number(val))}
                            options={sizeOptions.map((option) => ({
                                value: String(option),
                                label: `${option} / page`,
                            }))}
                        />
                    </div>
                )}

                <div className="flex items-center gap-2">
                    <button
                        type="button"
                        aria-label="Previous page"
                        onClick={() => onPageChange(currentPage - 1)}
                        disabled={disabled || isFirst}
                        className={controlClass}
                    >
                        <ChevronLeft size={14} aria-hidden="true" />
                    </button>
                    <button
                        type="button"
                        aria-label="Next page"
                        onClick={() => onPageChange(currentPage + 1)}
                        disabled={disabled || isLast}
                        className={controlClass}
                    >
                        <ChevronRight size={14} aria-hidden="true" />
                    </button>
                </div>
            </div>
        </nav>
    );
}

export default Pagination;
