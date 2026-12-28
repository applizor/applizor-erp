import React from 'react';
import { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

interface EmptyStateProps {
    icon?: LucideIcon;
    title: string;
    description?: string;
    action?: React.ReactNode;
    className?: string;
}

/**
 * Shared empty state for list/board/table surfaces.
 * Uses `ent-card` so the default theme keeps its white panel and the liquid-glass
 * themes pick up the app-wide glass surface + text contrast overrides.
 */
export function EmptyState({ icon: Icon, title, description, action, className }: EmptyStateProps) {
    return (
        <div
            className={cn(
                'ent-card border-dashed px-6 py-12 flex flex-col items-center justify-center text-center animate-fade-in',
                className
            )}
        >
            {Icon && (
                <div className="w-12 h-12 rounded-xl bg-slate-50 border border-slate-200/80 flex items-center justify-center mb-4">
                    <Icon size={22} className="text-slate-400" aria-hidden="true" />
                </div>
            )}
            <h3 className="text-[15px] font-semibold text-slate-900">{title}</h3>
            {description && (
                <p className="text-[13px] text-slate-500 font-normal mt-1.5 max-w-md leading-relaxed">{description}</p>
            )}
            {action && (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">{action}</div>
            )}
        </div>
    );
}
