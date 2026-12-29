'use client';

import React, { type ReactNode } from 'react';
import { Check, Sparkles } from 'lucide-react';
import { cn } from '@/lib/utils';

export type BentoBadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'lavender' | 'neutral';

const TONE_CLASS: Record<BentoBadgeTone, string> = {
    success: 'ent-badge-success',
    warning: 'ent-badge-warning',
    danger: 'ent-badge-danger',
    info: 'ent-badge-info',
    lavender: 'ent-badge-lavender',
    neutral: 'ent-badge-neutral',
};

/**
 * Clean key-value cell for read-only profile and detail screens (ui-library.html Section 05).
 * Replaces disabled `<input>` boxes in View Mode.
 */
export function InfoField({
    label,
    value,
    hint,
    icon,
    className,
    valueClassName,
}: {
    label: string;
    value: ReactNode;
    hint?: string;
    icon?: ReactNode;
    className?: string;
    valueClassName?: string;
}) {
    const empty = value === null || value === undefined || value === '';
    return (
        <div className={cn('px-4 py-3 border-b border-slate-900/[0.06]', className)}>
            <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-[#64748b]">
                {icon && <span className="shrink-0 text-[#94a3b8]">{icon}</span>}
                <span>{label}</span>
            </div>
            <div
                className={cn(
                    'mt-1 text-[13px] font-medium leading-snug break-words',
                    empty ? 'text-[#94a3b8]' : 'text-[#0f172a]',
                    valueClassName
                )}
            >
                {empty ? '—' : value}
            </div>
            {hint && <p className="mt-0.5 text-[11px] text-[#64748b]">{hint}</p>}
        </div>
    );
}

/**
 * 2-column hairline key-value container matching `ui-library.html` `.info-grid`.
 */
export function InfoGrid({
    children,
    columns = 2,
    className,
}: {
    children: ReactNode;
    columns?: 1 | 2 | 3;
    className?: string;
}) {
    const colClass =
        columns === 1
            ? 'grid-cols-1'
            : columns === 3
                ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
                : 'grid-cols-1 sm:grid-cols-2';
    return (
        <div className={cn('grid rounded-xl border border-slate-900/[0.06] bg-white/55 overflow-hidden', colClass, className)}>
            {children}
        </div>
    );
}

export interface StageStep {
    key: string;
    label: string;
}

/**
 * Horizontal Mo CRM pipeline stage stepper (Slide 04 / 05).
 */
export function StageStepper({
    stages,
    currentStage,
    terminalLostKey = 'lost',
    onSelectStage,
    disabled = false,
    className,
}: {
    stages: StageStep[];
    currentStage: string;
    terminalLostKey?: string;
    onSelectStage?: (stageKey: string) => void;
    disabled?: boolean;
    className?: string;
}) {
    const isLost = currentStage === terminalLostKey;
    const activeIdx = stages.findIndex((s) => s.key === currentStage);

    return (
        <div
            className={cn(
                'inline-flex flex-wrap items-center gap-1 rounded-[10px] border border-white bg-white/60 p-1 shadow-[var(--shadow-pill)]',
                className
            )}
            role="group"
            aria-label="Pipeline stage"
        >
            {stages.map((stage, idx) => {
                const isDone = !isLost && activeIdx > idx;
                const isActive = !isLost && stage.key === currentStage;
                const clickable = Boolean(onSelectStage) && !disabled && !isActive;

                return (
                    <button
                        key={stage.key}
                        type="button"
                        disabled={!clickable}
                        onClick={() => clickable && onSelectStage?.(stage.key)}
                        aria-current={isActive ? 'step' : undefined}
                        className={cn(
                            'inline-flex items-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[11.5px] font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.975] disabled:active:scale-100 whitespace-nowrap',
                            isActive
                                ? 'bg-[#111827] text-white font-semibold shadow-sm'
                                : isDone
                                    ? 'text-[#0f172a] hover:bg-white/80'
                                    : 'text-[#64748b] hover:bg-white/70 hover:text-[#0f172a]',
                            !clickable && !isActive && 'cursor-default'
                        )}
                    >
                        {isDone && <Check size={11} className="text-[#15803d] shrink-0" aria-hidden="true" />}
                        <span>{stage.label}</span>
                    </button>
                );
            })}
            {isLost && (
                <span className="ent-badge ent-badge-danger ml-1">Closed lost</span>
            )}
        </div>
    );
}

/**
 * Compact Bento KPI summary card with optional lightweight SVG micro-visual (Slide 03 / 06).
 */
export function MicroBentoCard({
    label,
    value,
    sublabel,
    badge,
    badgeTone = 'neutral',
    visual = 'none',
    progress = 0,
    highlight = false,
    className,
}: {
    label: string;
    value: ReactNode;
    sublabel?: string;
    badge?: string;
    badgeTone?: BentoBadgeTone;
    visual?: 'none' | 'bars' | 'ring' | 'progress' | 'whisker';
    progress?: number;
    highlight?: boolean;
    className?: string;
}) {
    const pct = Math.max(0, Math.min(100, Math.round(progress)));

    return (
        <div
            className={cn(
                'ent-card p-3.5 flex flex-col justify-between gap-2 min-w-0',
                highlight && 'ent-hero-tint',
                className
            )}
        >
            <div className="flex items-center justify-between gap-2">
                <span className="text-[11.5px] font-medium text-[#64748b] truncate">{label}</span>
                {badge && (
                    <span className={cn('ent-badge shrink-0', TONE_CLASS[badgeTone])}>{badge}</span>
                )}
            </div>

            <div className="flex items-end justify-between gap-2 min-w-0">
                <div className="min-w-0">
                    <div className="text-[20px] font-semibold tracking-[-0.025em] text-[#0f172a] leading-tight tabular-nums truncate">
                        {value}
                    </div>
                    {sublabel && (
                        <div className="mt-0.5 text-[11px] text-[#64748b] truncate">{sublabel}</div>
                    )}
                </div>

                {visual === 'bars' && (
                    <svg width="50" height="24" viewBox="0 0 50 24" className="shrink-0" aria-hidden="true">
                        <rect x="2" y="13" width="4" height="11" rx="1.5" fill="#cbd5e1" />
                        <rect x="10" y="9" width="4" height="15" rx="1.5" fill="#cbd5e1" />
                        <rect x="18" y="11" width="4" height="13" rx="1.5" fill="#94a3b8" />
                        <rect x="26" y="6" width="4" height="18" rx="1.5" fill="#64748b" />
                        <rect x="34" y="8" width="4" height="16" rx="1.5" fill="#334155" />
                        <rect x="42" y="2" width="4" height="22" rx="1.5" fill="#111827" />
                    </svg>
                )}

                {visual === 'whisker' && (
                    <svg width="54" height="22" viewBox="0 0 54 22" className="shrink-0" aria-hidden="true">
                        <line x1="4" y1="11" x2="50" y2="11" stroke="#cbd5e1" strokeWidth="2" strokeLinecap="round" />
                        <line x1="14" y1="11" x2="40" y2="11" stroke="#111827" strokeWidth="2.5" strokeLinecap="round" />
                        <circle cx="14" cy="11" r="2.8" fill="#fff" stroke="#111827" strokeWidth="1.5" />
                        <circle cx="28" cy="11" r="3.2" fill="#111827" />
                        <circle cx="40" cy="11" r="2.8" fill="#fff" stroke="#111827" strokeWidth="1.5" />
                    </svg>
                )}

                {visual === 'ring' && (
                    <svg width="32" height="32" viewBox="0 0 36 36" className="shrink-0" aria-hidden="true">
                        <circle cx="18" cy="18" r="14" fill="none" stroke="rgba(15,23,42,0.08)" strokeWidth="4" />
                        <circle
                            cx="18"
                            cy="18"
                            r="14"
                            fill="none"
                            stroke="#111827"
                            strokeWidth="4"
                            strokeDasharray={`${Math.round((pct / 100) * 88)} 100`}
                            strokeLinecap="round"
                            transform="rotate(-90 18 18)"
                        />
                    </svg>
                )}
            </div>

            {visual === 'progress' && (
                <div className="h-1.5 w-full rounded-full bg-slate-900/[0.07] overflow-hidden">
                    <div
                        className="h-full rounded-full bg-[#111827] transition-[width] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        style={{ width: `${pct}%` }}
                    />
                </div>
            )}
        </div>
    );
}

/**
 * Lavender-tinted Next Best Step advisory card (Slide 05 / 06).
 */
export function NextBestStepCard({
    title = 'Next best step',
    badge = 'Recommended',
    description,
    actions,
    className,
}: {
    title?: string;
    badge?: string;
    description: string;
    actions?: ReactNode;
    className?: string;
}) {
    return (
        <div className={cn('ent-tip-card p-5 space-y-3', className)}>
            <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                    <Sparkles size={14} className="text-[#6d28d9] shrink-0" aria-hidden="true" />
                    <h3 className="text-[13.5px] font-semibold text-[#0f172a] truncate">{title}</h3>
                </div>
                {badge && <span className="ent-badge ent-badge-lavender shrink-0">{badge}</span>}
            </div>
            <p className="text-[12px] text-[#334155] leading-relaxed">{description}</p>
            {actions && <div className="flex flex-wrap items-center gap-2 pt-0.5">{actions}</div>}
        </div>
    );
}
