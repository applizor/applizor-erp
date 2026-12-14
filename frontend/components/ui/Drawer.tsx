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

    // Trap keyboard focus while open and restore it to the trigger on close.
    // `mounted` is required: the portal/panel exists only after first mount.
    useFocusTrap(panelRef, isOpen && mounted);

    useEffect(() => {
        setMounted(true);
        if (isOpen) {
            document.body.style.overflow = 'hidden';
        } else {
            document.body.style.overflow = 'unset';
        }
        return () => { document.body.style.overflow = 'unset'; };
    }, [isOpen]);

    // Keep the off-screen panel out of the tab order while closed.
    useEffect(() => {
        const panel = panelRef.current;
        if (!panel) return;
        if (isOpen) panel.removeAttribute('inert');
        else panel.setAttribute('inert', '');
    }, [isOpen, mounted]);

    // Escape closes the drawer (drawer previously had no keyboard dismissal).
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
            {/* Backdrop: Absolute maximum z-index to cover everything */}
            <div
                className={`fixed inset-0 bg-slate-900/80 ${isGlass ? '' : 'backdrop-blur-md'} transition-opacity duration-300 ${isOpen ? 'opacity-100' : 'opacity-0 pointer-events-none'}`}
                style={{ zIndex: 999998 }}
                onClick={onClose}
                aria-hidden="true"
            />

            {/* Drawer Panel: Absolute maximum z-index and solid white background */}
            <div
                ref={panelRef}
                className={`fixed inset-y-0 right-0 w-full md:w-[95vw] lg:w-[90vw] bg-white shadow-2xl transform transition-transform duration-500 ease-out font-sans ${isGlass ? 'glass-overlay' : ''} ${isOpen ? 'translate-x-0' : 'translate-x-full'}`}
                style={{ zIndex: 999999 }}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
            >
                <div className="flex flex-col h-full relative bg-white">
                    {/* Header: High-Density Enterprise Style */}
                    <div className="flex-shrink-0 flex items-center justify-between px-8 py-5 border-b border-slate-100 bg-white shadow-sm z-20">
                        <div className="flex flex-col">
                            <h2 id={titleId} className="text-xl font-black text-slate-900 uppercase tracking-tight leading-none">{title}</h2>
                            <p className="text-[10px] text-slate-400 font-bold uppercase tracking-widest mt-1.5">Enterprise Studio / Alpha v2</p>
                        </div>
                        <button
                            type="button"
                            onClick={onClose}
                            aria-label="Close drawer"
                            className="p-2.5 hover:bg-slate-50 text-slate-400 hover:text-slate-900 rounded-md border border-transparent hover:border-slate-200 transition-all active:scale-95"
                        >
                            <X size={20} strokeWidth={2.5} aria-hidden="true" />
                        </button>
                    </div>

                    {/* Content Area */}
                    <div className="flex-1 overflow-hidden bg-white">
                        {children}
                    </div>
                </div>
            </div>
        </>
    );

    return createPortal(drawerContent, document.body);
};

