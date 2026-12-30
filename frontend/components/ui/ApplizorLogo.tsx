'use client';

import React from 'react';

interface ApplizorMarkProps {
    size?: 'xs' | 'sm' | 'md' | 'lg';
    dark?: boolean;
    className?: string;
}

const SIZE_CLASSES: Record<NonNullable<ApplizorMarkProps['size']>, string> = {
    xs: 'w-7 h-7 rounded-lg p-1',
    sm: 'w-8 h-8 rounded-[10px] p-1.5',
    md: 'w-9 h-9 rounded-[10px] p-1.5',
    lg: 'w-11 h-11 rounded-xl p-2',
};

/**
 * Brand square icon badge using Applizor's vector gradient cloud-A mark.
 * Stays crisp on light glass, default light, and dark glass themes.
 */
export function ApplizorMark({ size = 'sm', dark = false, className = '' }: ApplizorMarkProps) {
    return (
        <span
            className={`inline-flex items-center justify-center shrink-0 border ${SIZE_CLASSES[size]} ${
                dark
                    ? 'bg-[#0f172a] border-white/15 shadow-[0_6px_14px_-5px_rgba(2,6,23,0.65)]'
                    : 'bg-white border-slate-200/85 shadow-[0_4px_12px_-4px_rgba(15,23,42,0.12)]'
            } ${className}`}
        >
            <img
                src="/brand/applizor-mark-colour.svg"
                alt="Applizor logo"
                className="w-full h-full object-contain select-none"
                draggable={false}
            />
        </span>
    );
}
