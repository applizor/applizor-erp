'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import Portal from '@/components/ui/Portal';

interface DialogProps {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    children: React.ReactNode;
    maxWidth?: 'sm' | 'md' | 'lg' | 'xl' | '2xl' | '4xl' | '6xl' | '7xl' | 'full';
}

export const Dialog: React.FC<DialogProps> = ({
    isOpen,
    onClose,
    title,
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
            timeout = setTimeout(() => setVisible(false), 200);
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
        sm: 'max-w-sm',
        md: 'max-w-md',
        lg: 'max-w-lg',
        xl: 'max-w-xl',
        '2xl': 'max-w-2xl',
        '4xl': 'max-w-4xl',
        '6xl': 'max-w-6xl',
        '7xl': 'max-w-7xl',
        full: 'max-w-[95vw]',
    };

    return (
        <Portal>
            <div
                className={`fixed inset-0 z-[10000] overflow-y-auto bg-slate-900/45 transition-opacity duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    active ? 'opacity-100' : 'opacity-0'
                }`}
            >
                <div className="flex min-h-full items-center justify-center p-4 md:p-6" onClick={onClose}>
                    <div
                        ref={panelRef}
                        className={`relative w-full ${maxWidthClasses[maxWidth]} rounded-xl bg-white border border-slate-200/80 shadow-[0_24px_48px_-12px_rgb(15_23_42/0.2),0_8px_18px_-6px_rgb(15_23_42/0.08)] transform transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                            isGlass ? 'glass-overlay' : ''
                        } ${active ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-[0.975] translate-y-2'}`}
                        role="dialog"
                        aria-modal="true"
                        aria-labelledby={title ? titleId : undefined}
                        aria-label={title ? undefined : 'Dialog'}
                        onClick={(e) => e.stopPropagation()}
                    >
                        <div className="flex items-center justify-between gap-4 px-6 py-3.5 border-b border-slate-100">
                            <h3
                                id={title ? titleId : undefined}
                                className="text-[15px] font-semibold text-slate-900 tracking-[-0.012em] leading-snug"
                            >
                                {title}
                            </h3>
                            <button
                                type="button"
                                onClick={onClose}
                                className="rounded-lg p-1.5 text-slate-500 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/35"
                                aria-label="Close dialog"
                            >
                                <X size={18} aria-hidden="true" />
                            </button>
                        </div>

                        <div className="px-6 py-4">{children}</div>
                    </div>
                </div>
            </div>
        </Portal>
    );
};
