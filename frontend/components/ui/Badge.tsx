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
        default: 'border-primary-200/80 bg-primary-50 text-primary-800',
        secondary: 'border-slate-200/80 bg-slate-100 text-slate-700',
        destructive: 'border-rose-200/80 bg-rose-50 text-rose-800',
        success: 'border-emerald-200/80 bg-emerald-50 text-emerald-800',
        outline: 'text-slate-700 border-slate-300/90 bg-white',
    };

    const glassClass = isGlass && (variant === 'secondary' || variant === 'outline') ? 'glass-badge' : '';

    return (
        <div
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium leading-4 whitespace-nowrap transition-colors ${variants[variant]} ${glassClass} ${className}`}
            {...props}
        />
    );
};
