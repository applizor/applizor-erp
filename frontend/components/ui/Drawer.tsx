'use client';

import React, { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useFocusTrap } from '@/hooks/useFocusTrap';

interface DrawerProps {
    isOpen: boolean;
    onClose: () => void;
    title: string;
    children: React.ReactNode;
}

export const Drawer: React.FC<DrawerProps> = ({ isOpen, onClose, title, children }) => {
    const [mounted, setMounted] = useState(false);
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const panelRef = useRef<HTMLDivElement>(null);
    const titleId = useId();

    useFocusTrap(panelRef, isOpen && mounted);

    useEffect(() => {
        setMounted(true);
        if (isOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = 'unset';
        }
        return () => {
            document.body.style.overflow = 'unset';
        };
    }, [isOpen]);

    useEffect(() => {
        const panel = panelRef.current;
        if (!panel) return;
        if (isOpen) panel.removeAttribute('inert');
        else panel.setAttribute('inert', '');
    }, [isOpen, mounted]);

    useEffect(() => {
        if (!isOpen) return;
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        document.addEventListener('keydown', handleEscape);
        return () => document.removeEventListener('keydown', handleEscape);
    }, [isOpen, onClose]);

    if (!mounted) return null;

    const drawerContent = (
        <>
            <div
                className={`fixed inset-0 bg-slate-900/25 transition-opacity duration-200 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'
                }`}
                style={{ zIndex: 999998 }}
                onClick={onClose}
                aria-hidden="true"
            />

            <div
                ref={panelRef}
                className={`fixed inset-y-0 right-0 w-full md:w-[92vw] lg:w-[86vw] bg-white/[0.97] md:rounded-l-[14px] overflow-hidden shadow-[-20px_0_52px_-14px_rgba(15,23,42,0.18)] border-l border-white transform transition-transform duration-300 ease-[cubic-bezier(0.16,1,0.3,1)] ${
                    isGlass ? 'glass-overlay' : ''
                } ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}
                style={{ zIndex: 999999 }}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
            >
                <div className="flex flex-col h-full relative">
                    <div className="ent-modal-header flex-shrink-0 flex items-center justify-between px-6 py-4 z-20">
                        <h2 id={titleId} className="text-[16px] font-semibold text-[#0f172a] tracking-[-0.02em] leading-snug truncate">
                            {title}
                        </h2>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close drawer"
                            className="rounded-full p-2 text-[#64748b] transition-colors duration-150 hover:bg-slate-900/[0.06] hover:text-[#0f172a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                        >
                            <X size={17} aria-hidden="true" />
                        </button>
                    </div>

                    <div className="flex-1 overflow-hidden">{children}</div>
                </div>
            </div>
        </>
    );

    return createPortal(drawerContent, document.body);
};
