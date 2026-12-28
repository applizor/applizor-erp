'use client';

import { ButtonHTMLAttributes, forwardRef } from 'react';
import { LucideIcon } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    variant?: 'primary' | 'secondary' | 'danger' | 'ghost' | 'outline';
    size?: 'default' | 'sm' | 'lg' | 'icon';
    isLoading?: boolean;
    icon?: LucideIcon;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(
    ({ className = '', variant = 'primary', size = 'default', isLoading, icon: Icon, children, disabled, ...props }, ref) => {
        const { theme } = useTheme();
        const isGlass = theme !== 'default';

        const baseStyles =
            'inline-flex items-center justify-center font-medium rounded-lg whitespace-nowrap disabled:opacity-50 disabled:pointer-events-none disabled:cursor-not-allowed transition-[background-color,border-color,box-shadow,transform,opacity,color] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-[0.985] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/30 focus-visible:ring-offset-1';

        const sizes = {
            default: 'text-[13px] px-4 py-2 h-9',
            sm: 'text-[12px] px-3 py-1.5 h-8',
            lg: 'text-[14px] px-5 py-2.5 h-10',
            icon: 'h-9 w-9 p-0',
        };

        const variants = {
            primary: 'ent-button-primary',
            secondary: 'ent-button-secondary',
            danger: 'ent-button-danger',
            outline:
                'border border-slate-300/90 bg-white hover:bg-slate-50 hover:border-slate-400/70 text-slate-800 shadow-[0_1px_2px_rgb(15_23_42/0.04)]',
            ghost: 'bg-transparent text-slate-600 hover:bg-slate-100 hover:text-slate-900',
        };

        const variantClass = variants[variant];
        const sizeClass = sizes[size];
        const glassClass = isGlass && (variant === 'secondary' || variant === 'outline') ? 'glass-button' : '';
        const spinnerColor =
            variant === 'primary' ? 'border-white/30 border-t-white' : 'border-slate-300 border-t-primary-600';

        return (
            <button
                ref={ref}
                className={`${baseStyles} ${variantClass} ${sizeClass} ${glassClass} ${className} ${isLoading ? 'cursor-wait opacity-80' : ''}`}
                disabled={disabled || isLoading}
                {...props}
            >
                {isLoading && (
                    <span
                        className={`mr-2 h-3.5 w-3.5 animate-spin rounded-full border-2 ${spinnerColor}`}
                        aria-hidden="true"
                    />
                )}
                {!isLoading && Icon && <Icon className={children ? 'mr-2 h-4 w-4 shrink-0' : 'h-4 w-4 shrink-0'} aria-hidden="true" />}
                {children}
            </button>
        );
    }
);

Button.displayName = 'Button';
