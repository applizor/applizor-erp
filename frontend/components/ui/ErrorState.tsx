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
            <div className="w-12 h-12 rounded-full bg-[#fdecec] flex items-center justify-center mb-4">
                <AlertTriangle size={20} className="text-[#be123c]" aria-hidden="true" />
            </div>
            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">{title}</h3>
            {message && (
                <p className="text-[12.5px] text-[#64748b] font-normal mt-1.5 max-w-md leading-relaxed">{message}</p>
            )}
            {onRetry && (
                <button
                    type="button"
                    onClick={onRetry}
                    className="btn-secondary mt-5 gap-2"
                >
                    <RefreshCw size={13.5} aria-hidden="true" />
                    Retry
                </button>
            )}
        </div>
    );
}
