'use client';

import React, { TextareaHTMLAttributes, forwardRef } from 'react';
import { useTheme } from '@/context/ThemeContext';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> { }

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
    ({ className = '', ...props }, ref) => {
        const { theme } = useTheme();
        const glassClass = theme !== 'default' ? 'glass-input' : '';
        return (
            <textarea
                className={`flex min-h-[80px] w-full rounded-md border border-slate-300 bg-white px-3 py-2 text-sm placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent disabled:cursor-not-allowed disabled:opacity-50 ${glassClass} ${className}`}
                ref={ref}
                {...props}
            />
        );
    }
);

Textarea.displayName = 'Textarea';
