'use client';

import React, { SelectHTMLAttributes, forwardRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';

export interface SelectProps extends SelectHTMLAttributes<HTMLSelectElement> {}

export const Select = forwardRef<HTMLSelectElement, SelectProps>(
    ({ className = '', children, ...props }, ref) => {
        const { theme } = useTheme();
        const isGlass = theme !== 'default';
        return (
            <div className="relative">
                <select
                    className={`ent-select flex h-9 w-full appearance-none pr-8 ${isGlass ? 'glass-input' : ''} ${className}`}
                    ref={ref}
                    {...props}
                >
                    {children}
                </select>
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center pr-2.5">
                    <ChevronDown
                        className={`h-4 w-4 ${isGlass ? 'text-[color:var(--glass-text-muted)]' : 'text-slate-500'}`}
                        aria-hidden="true"
                    />
                </div>
            </div>
        );
    }
);

Select.displayName = 'Select';
