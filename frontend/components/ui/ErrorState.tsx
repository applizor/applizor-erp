import React from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { cn } from '@/lib/utils';

interface ErrorStateProps {
    title?: string;
    message?: string;
    onRetry?: () => void;
    className?: string;
}

/**
 * Shared error state for list/board/table/form surfaces.
 * Mirrors EmptyState so error and empty states read as one system: `ent-card`
 * keeps the default white panel and the liquid-glass themes pick up the
 * app-wide glass surface + text contrast overrides. `role="alert"` announces
 * the failure, and the retry action re-runs the caller's load function.
 */
export function ErrorState({
    title = 'Something went wrong',
    message,
    onRetry,
    className,
}: ErrorStateProps) {
    return (
        <div
            role="alert"
            className={cn(
                'ent-card px-6 py-12 flex flex-col items-center justify-center text-center animate-fade-in',
                className
            )}
        >
            <div className="w-12 h-12 rounded-xl bg-rose-50 border border-rose-100 flex items-center justify-center mb-4">
                <AlertTriangle size={22} className="text-rose-600" aria-hidden="true" />
            </div>
            <h3 className="text-[15px] font-semibold text-slate-900">{title}</h3>
            {message && (
                <p className="text-[13px] text-slate-500 font-normal mt-1.5 max-w-md leading-relaxed">{message}</p>
            )}
            {onRetry && (
                <button
                    type="button"
                    onClick={onRetry}
                    className="mt-5 inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-[13px] font-medium text-slate-700 shadow-[0_1px_2px_rgb(15_23_42/0.04)] transition-colors duration-150 hover:bg-slate-50 hover:border-slate-400/70 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/30 focus-visible:ring-offset-1"
                >
                    <RefreshCw size={14} aria-hidden="true" />
                    Retry
                </button>
            )}
        </div>
    );
}
