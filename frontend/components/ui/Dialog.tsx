'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useModalHistoryTrap } from '@/hooks/useModalHistoryTrap';
import Portal from '@/components/ui/Portal';

interface DialogProps {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    subtitle?: string;
    icon?: React.ReactNode;
    children: React.ReactNode;
    maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '4xl' | '6xl' | '7xl' | 'full';
}

export const Dialog: React.FC<DialogProps> = ({
    isOpen,
    onClose,
    title,
    subtitle,
    icon,
    children,
    maxWidth = 'md',
}) => {
    const [visible, setVisible] = useState(false);
    const [active, setActive] = useState(false);
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const panelRef = useRef<HTMLDivElement>(null);
    const titleId = useId();

    useFocusTrap(panelRef, isOpen && visible);
    useModalHistoryTrap(isOpen, onClose);

    useEffect(() => {
        let timeout: ReturnType<typeof setTimeout>;
        let frame: number | undefined;

        if (isOpen) {
            setVisible(true);
            frame = requestAnimationFrame(() => {
                frame = requestAnimationFrame(() => setActive(true));
            });
            document.body.style.overflow = 'hidden';
        } else {
            setActive(false);
            timeout = setTimeout(() => setVisible(false), 220);
            document.body.style.overflow = 'unset';
        }

        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };

        if (isOpen) document.addEventListener('keydown', handleEscape);
        return () => {
            clearTimeout(timeout);
            if (frame !== undefined) cancelAnimationFrame(frame);
            document.removeEventListener('keydown', handleEscape);
            document.body.style.overflow = 'unset';
        };
    }, [isOpen, onClose]);

    if (!visible) return null;

    const maxWidthClasses = {
        sm: 'max-w-md',
        md: 'max-w-xl',
        lg: 'max-w-3xl',
        xl: 'max-w-4xl',
        '2xl': 'max-w-5xl',
        '4xl': 'max-w-6xl',
        '6xl': 'max-w-7xl',
        '7xl': 'max-w-[94vw] xl:max-w-[1440px]',
        full: 'max-w-[96vw]',
    };

    return (
        <Portal>
            <div
                className={`fixed inset-0 z-[10000] overflow-y-auto bg-slate-900/30 transition-opacity duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    active ? 'opacity-100' : 'opacity-0'
                }`}
            >
                <div className="flex min-h-full items-center justify-center p-3 sm:p-5 md:p-6" onClick={onClose}>
                    <div
                        ref={panelRef}
                        className={`relative flex flex-col w-full ${maxWidthClasses[maxWidth]} max-h-[calc(100dvh-1.5rem)] sm:max-h-[90vh] rounded-[14px] bg-white/[0.97] border border-white shadow-[0_24px_60px_-16px_rgba(15,23,42,0.22),0_4px_16px_-4px_rgba(15,23,42,0.08)] overflow-hidden transform transition-[opacity,transform] duration-[220ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                            isGlass ? 'glass-overlay' : ''
                        } ${active ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-[0.985] translate-y-2'}`}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={title ? titleId : undefined}
                        aria-label={title ? undefined : 'Dialog'}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="ent-modal-header shrink-0 flex items-center justify-between gap-4 px-6 py-4">
                            <div className="flex items-center gap-3 min-w-0">
                                {icon && (
                                    <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0 shadow-[0_6px_14px_-5px_rgba(17,24,39,0.45)]">
                                        {icon}
                                    </div>
                                )}
                                <div className="min-w-0">
                                    <h3
                                        id={title ? titleId : undefined}
                                        className="text-[15.5px] font-semibold text-[#0f172a] tracking-[-0.02em] leading-snug truncate"
                                    >
                                        {title}
                                    </h3>
                                    {subtitle && (
                                        <p className="text-[12px] text-[#64748b] mt-0.5 truncate">{subtitle}</p>
                                    )}
                                </div>
                            </div>
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded-full p-1.5 text-[#64748b] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] hover:bg-slate-900/[0.06] hover:text-[#0f172a] active:scale-[0.92] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 shrink-0"
                                aria-label="Close dialog"
                            >
                                <X size={17} aria-hidden="true" />
                            </button>
                        </div>

                        <div className="px-6 py-5 overflow-y-auto custom-scrollbar flex-1 min-h-0">{children}</div>
                    </div>
                </div>
            </div>
        </Portal>
    );
};
