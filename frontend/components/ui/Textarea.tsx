'use client';

import React, { TextareaHTMLAttributes, forwardRef } from 'react';
import { useTheme } from '@/context/ThemeContext';

export interface TextareaProps extends TextareaHTMLAttributes<HTMLTextAreaElement> {}

export const Textarea = forwardRef<HTMLTextAreaElement, TextareaProps>(
    ({ className = '', ...props }, ref) => {
        const { theme } = useTheme();
        const glassClass = theme !== 'default' ? 'glass-input' : '';
        return (
            <textarea
                className={`ent-textarea flex min-h-[88px] w-full ${glassClass} ${className}`}
                ref={ref}
                {...props}
            />
        );
    }
);

Textarea.displayName = 'Textarea';
