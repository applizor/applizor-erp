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
        default: 'border-transparent bg-primary-600 text-white hover:bg-primary-700',
        secondary: 'border-transparent bg-slate-100 text-slate-900 hover:bg-slate-200',
        destructive: 'border-transparent bg-red-600 text-white hover:bg-red-700',
        success: 'border-transparent bg-green-700 text-white hover:bg-green-800',
        outline: 'text-slate-900 border-slate-200 bg-transparent'
    };

    // Glass tint only for neutral badges; solid status fills stay as-is.
    const glassClass = isGlass && (variant === 'secondary' || variant === 'outline') ? 'glass-badge' : '';

    return (
        <div
            className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors focus:outline-none focus:ring-2 focus:ring-slate-400 focus:ring-offset-2 ${variants[variant]} ${glassClass} ${className}`}
            {...props}
        />
    );
};
