import React from 'react';
import { cn } from '@/lib/utils';
import { Skeleton } from '@/components/ui/Skeleton';

/**
 * Responsive table/card standard (see `.agent/rules/ui-rules.md` → "Responsive tables").
 *
 * The desktop table stays the source of truth. These primitives only encode the
 * `< md` card list that mirrors it: same fields, same badges, same actions,
 * same permission gates and aria-labels.
 */

type MobileCardListProps = React.HTMLAttributes<HTMLUListElement> & {
    /** Entity name, same wording as the table caption / aria-label. */
    label: string;
};

export function MobileCardList({ label, className, children, ...props }: MobileCardListProps) {
    return (
        <ul aria-label={label} className={cn('md:hidden divide-y divide-slate-100', className)} {...props}>
            {children}
        </ul>
    );
}

type MobileCardProps = React.HTMLAttributes<HTMLLIElement>;

export function MobileCard({ className, children, ...props }: MobileCardProps) {
    return (
        <li className={cn('min-w-0 space-y-2 p-4', className)} {...props}>
            {children}
        </li>
    );
}

interface MobileCardHeaderProps {
    /** Primary identifier (usually the record number as a link). Truncates. */
    primary: React.ReactNode;
    /** Secondary line under the primary field, e.g. "INR · 18 Dec 2026". */
    secondary?: React.ReactNode;
    /** Right slot: amount, status badge, etc. Never shrinks. */
    right?: React.ReactNode;
    className?: string;
}

export function MobileCardHeader({ primary, secondary, right, className }: MobileCardHeaderProps) {
    return (
        <div className={cn('flex items-start justify-between gap-3', className)}>
            <div className="min-w-0">
                <div className="truncate text-[11px] font-bold text-slate-900">{primary}</div>
                {secondary && (
                    <p className="truncate text-[9px] font-bold uppercase tracking-widest text-slate-400">
                        {secondary}
                    </p>
                )}
            </div>
            {right && <div className="shrink-0 text-right">{right}</div>}
        </div>
    );
}

type MobileCardFieldsProps = React.HTMLAttributes<HTMLDListElement>;

export function MobileCardFields({ className, children, ...props }: MobileCardFieldsProps) {
    return (
        <dl className={cn('grid grid-cols-2 gap-x-4 gap-y-2', className)} {...props}>
            {children}
        </dl>
    );
}

interface MobileCardFieldProps {
    /** Short uppercase label, e.g. "Issued", "Taxable". */
    label: string;
    value: React.ReactNode;
    /** Right-align for money/quantity fields. */
    align?: 'left' | 'right';
    /** Monospace + tabular numbers (amounts, rates, IDs). */
    mono?: boolean;
    className?: string;
}

export function MobileCardField({ label, value, align = 'left', mono = false, className }: MobileCardFieldProps) {
    return (
        <div className={cn('min-w-0', className)}>
            <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</dt>
            <dd
                className={cn(
                    'truncate text-[11px] font-bold text-slate-700',
                    align === 'right' && 'text-right',
                    mono && 'font-mono tabular-nums'
                )}
            >
                {value}
            </dd>
        </div>
    );
}

type MobileCardActionsProps = React.HTMLAttributes<HTMLDivElement> & {
    /** Group name announced by screen readers. */
    label?: string;
};

export function MobileCardActions({ label = 'Actions', className, children, ...props }: MobileCardActionsProps) {
    return (
        <div
            role="group"
            aria-label={label}
            className={cn(
                'flex flex-wrap items-center justify-end gap-2 border-t border-slate-100 pt-2',
                className
            )}
            {...props}
        >
            {children}
        </div>
    );
}

interface MobileCardSkeletonProps {
    /** Status text announced by screen readers, e.g. "Loading credit notes". */
    label: string;
    rows?: number;
}

/** Mobile loading branch that pairs with the desktop skeleton table. */
export function MobileCardSkeleton({ label, rows = 4 }: MobileCardSkeletonProps) {
    return (
        <div className="ent-card md:hidden" role="status" aria-label={label}>
            <ul className="divide-y divide-slate-100">
                {Array.from({ length: rows }).map((_, index) => (
                    <li key={index} className="space-y-2 p-4">
                        <div className="flex items-center justify-between gap-3">
                            <Skeleton className="h-3 w-24" />
                            <Skeleton className="h-3 w-16" />
                        </div>
                        <Skeleton className="h-3 w-1/2" />
                        <Skeleton className="h-3 w-2/3" />
                    </li>
                ))}
            </ul>
        </div>
    );
}
