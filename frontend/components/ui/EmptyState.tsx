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
                <div className="w-11 h-11 rounded-full bg-white border border-white shadow-[0_6px_18px_-6px_rgba(15,23,42,0.12)] flex items-center justify-center mb-4">
                    <Icon size={20} className="text-[#111827]" aria-hidden="true" />
                </div>
            )}
            <h3 className="text-[14.5px] font-semibold text-[#0f172a]">{title}</h3>
            {description && (
                <p className="text-[12.5px] text-[#64748b] font-normal mt-1.5 max-w-md leading-relaxed">{description}</p>
            )}
            {action && (
                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">{action}</div>
            )}
        </div>
    );
}
