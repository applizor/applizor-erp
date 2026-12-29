'use client';

import * as React from 'react';

interface SwitchProps {
    checked: boolean;
    onCheckedChange: (checked: boolean) => void;
    disabled?: boolean;
    className?: string;
    size?: 'sm' | 'md' | 'lg';
    ariaLabel?: string;
}

export function Switch({
    checked,
    onCheckedChange,
    disabled = false,
    className = '',
    size = 'md',
    ariaLabel,
}: SwitchProps) {
    const sizes = {
        sm: { track: 'w-8 h-[18px]', thumb: 'w-3.5 h-3.5', on: 'translate-x-[15px]', off: 'translate-x-0.5' },
        md: { track: 'w-10 h-5', thumb: 'w-4 h-4', on: 'translate-x-[21px]', off: 'translate-x-0.5' },
        lg: { track: 'w-12 h-6', thumb: 'w-5 h-5', on: 'translate-x-[25px]', off: 'translate-x-0.5' },
    };

    const current = sizes[size];

    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={ariaLabel}
            disabled={disabled}
            onClick={() => !disabled && onCheckedChange(!checked)}
            className={`
                relative inline-flex shrink-0 items-center rounded-full border transition-[background-color,border-color,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.96] disabled:active:scale-100
                focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-slate-900/25
                ${checked ? 'bg-[#111827] border-[#111827]' : 'bg-slate-900/[0.12] border-transparent hover:bg-slate-900/[0.18]'}
                ${current.track}
                ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
                ${className}
            `}
        >
            <span
                className={`
                    pointer-events-none block rounded-full bg-white shadow-[0_1px_2px_rgb(15_23_42/0.2)]
                    transform transition-transform duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]
                    ${current.thumb}
                    ${checked ? current.on : current.off}
                `}
            />
        </button>
    );
}
