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
                <div className="w-14 h-14 rounded-full bg-white border border-slate-100 shadow-sm flex items-center justify-center mb-4">
                    <Icon size={26} className="text-slate-400" aria-hidden="true" />
                </div>
            )}
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest">{title}</h3>
            {description && (
                <p className="text-xs text-slate-500 font-medium mt-1.5 max-w-sm">{description}</p>
            )}
            {action && (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">{action}</div>
            )}
        </div>
    );
}
