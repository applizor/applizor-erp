'use client';

import React, { InputHTMLAttributes, forwardRef } from 'react';
import { useTheme } from '@/context/ThemeContext';

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> { }

export const Input = forwardRef<HTMLInputElement, InputProps>(
    ({ className = '', type, ...props }, ref) => {
        const { theme } = useTheme();
        const glassClass = theme !== 'default' ? 'glass-input' : '';
        return (
            <input
                type={type}
                className={`ent-input h-10 ${glassClass} ${className}`}
                ref={ref}
                {...props}
            />
        );
    }
);

Input.displayName = 'Input';
