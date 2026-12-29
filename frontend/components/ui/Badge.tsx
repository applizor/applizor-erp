'use client';

import React from 'react';
import { useTheme } from '@/context/ThemeContext';

interface BadgeProps extends React.HTMLAttributes<HTMLDivElement> {
    variant?: 'default' | 'secondary' | 'outline' | 'destructive' | 'success';
}

export const Badge = ({ className = '', variant = 'default', ...props }: BadgeProps) => {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const variants = {
        default: 'bg-[#e8f2ff] text-[#1d4ed8] border-transparent',
        secondary: 'bg-[#eef2f6] text-[#475569] border-transparent',
        destructive: 'bg-[#fdecec] text-[#be123c] border-transparent',
        success: 'bg-[#e6f7ee] text-[#15803d] border-transparent',
        outline: 'text-[#334155] border-slate-900/[0.1] bg-white/80',
    };

    const glassClass = isGlass && (variant === 'secondary' || variant === 'outline') ? 'glass-badge' : '';

    return (
        <div
            className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-semibold leading-4 whitespace-nowrap transition-colors ${variants[variant]} ${glassClass} ${className}`}
            {...props}
        />
    );
};
