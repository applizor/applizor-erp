'use client';

import { ChevronLeft, ChevronRight } from 'lucide-react';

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
        'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-slate-300/90 bg-white text-slate-600 shadow-[0_1px_2px_rgb(15_23_42/0.04)] transition-colors duration-150 hover:border-slate-400 hover:bg-slate-50 hover:text-slate-900 disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/30';

    return (
        <nav
            aria-label="Pagination"
            className={`flex flex-wrap items-center justify-between gap-3 border-t border-slate-200/80 bg-slate-50/60 px-4 py-3 ${className}`}
        >
            <p aria-live="polite" className="text-[12px] font-normal text-slate-500 tabular-nums">
                Page <span aria-current="page" className="font-semibold text-slate-900">{currentPage}</span> of{' '}
                <span className="font-semibold text-slate-900">{totalPages}</span>
                <span aria-hidden="true"> · </span>
                <span className="sr-only">Total: </span>
                <span className="font-semibold text-slate-900">{total}</span> {total === 1 ? 'item' : 'items'}
            </p>

            <div className="flex items-center gap-2">
                {onPageSizeChange && (
                    <label className="flex items-center gap-2">
                        <span className="sr-only">Rows per page</span>
                        <select
                            value={safePageSize}
                            onChange={(e) => onPageSizeChange(Number(e.target.value))}
                            disabled={disabled}
                            className="h-8 rounded-lg border border-slate-300/90 bg-white px-2.5 text-[12px] font-medium text-slate-700 shadow-[0_1px_2px_rgb(15_23_42/0.04)] transition-colors duration-150 hover:border-slate-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/30 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                            {sizeOptions.map((option) => (
                                <option key={option} value={option}>
                                    {option} / page
                                </option>
                            ))}
                        </select>
                    </label>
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
