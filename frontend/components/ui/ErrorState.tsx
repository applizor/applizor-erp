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
            <div className="w-14 h-14 rounded-full bg-white border border-slate-100 shadow-sm flex items-center justify-center mb-4">
                <AlertTriangle size={26} className="text-rose-500" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest">{title}</h3>
            {message && (
                <p className="text-xs text-slate-500 font-medium mt-1.5 max-w-sm">{message}</p>
            )}
            {onRetry && (
                <button
                    type="button"
                    onClick={onRetry}
                    className="mt-5 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-[10px] font-black uppercase tracking-widest text-slate-700 shadow-sm transition-colors hover:bg-slate-50 hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                >
                    <RefreshCw size={12} aria-hidden="true" />
                    Retry
                </button>
            )}
        </div>
    );
}
