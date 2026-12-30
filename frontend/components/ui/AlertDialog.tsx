'use client';

import { useEffect, useId, useRef, useState } from 'react';
import { X, AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useModalHistoryTrap } from '@/hooks/useModalHistoryTrap';

interface AlertDialogProps {
    isOpen: boolean;
    onClose: () => void;
    title?: string;
    message: string;
    type?: 'success' | 'error' | 'warning' | 'info';
    confirmText?: string;
    cancelText?: string;
    onConfirm?: () => void;
    showCancel?: boolean;
}

export default function AlertDialog({
    isOpen,
    onClose,
    title,
    message,
    type = 'info',
    confirmText = 'OK',
    cancelText = 'Cancel',
    onConfirm,
    showCancel = false,
}: AlertDialogProps) {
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
            timeout = setTimeout(() => setVisible(false), 200);
            document.body.style.overflow = 'unset';
        }
        return () => {
            clearTimeout(timeout);
            if (frame !== undefined) cancelAnimationFrame(frame);
            document.body.style.overflow = 'unset';
        };
    }, [isOpen]);

    useEffect(() => {
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        if (isOpen) document.addEventListener('keydown', handleEscape);
        return () => document.removeEventListener('keydown', handleEscape);
    }, [isOpen, onClose]);

    if (!visible) return null;

    const handleConfirm = () => {
        if (onConfirm) onConfirm();
        onClose();
    };

    const meta = {
        success: {
            iconWrap: 'bg-[#e6f7ee] text-[#15803d]',
            button: 'bg-[#15803d] hover:bg-[#166534] text-white shadow-[0_6px_14px_-4px_rgba(21,128,61,0.4)] focus-visible:ring-emerald-600/35',
            Icon: CheckCircle2,
        },
        error: {
            iconWrap: 'bg-[#fdecec] text-[#be123c]',
            button: 'bg-[#be123c] hover:bg-[#9f1239] text-white shadow-[0_6px_14px_-4px_rgba(190,18,60,0.4)] focus-visible:ring-rose-600/35',
            Icon: AlertCircle,
        },
        warning: {
            iconWrap: 'bg-[#fff2e5] text-[#c2410c]',
            button: 'bg-[#c2410c] hover:bg-[#9a3412] text-white shadow-[0_6px_14px_-4px_rgba(194,65,12,0.4)] focus-visible:ring-amber-600/35',
            Icon: AlertTriangle,
        },
        info: {
            iconWrap: 'bg-[#e8f2ff] text-[#1d4ed8]',
            button: 'ent-button-primary',
            Icon: Info,
        },
    }[type];

    const Icon = meta.Icon;

    return (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
            <div
                className={`absolute inset-0 bg-slate-900/30 transition-opacity duration-200 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    active ? 'opacity-100' : 'opacity-0'
                }`}
                onClick={onClose}
                aria-hidden="true"
            />

            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={title ? titleId : undefined}
                aria-label={title ? undefined : 'Alert'}
                className={`relative bg-white/[0.97] rounded-[14px] border border-white shadow-[0_24px_60px_-16px_rgba(15,23,42,0.22),0_4px_16px_-4px_rgba(15,23,42,0.08)] max-w-md w-full overflow-hidden transform transition-[opacity,transform] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]${
                    isGlass ? ' glass-overlay' : ''
                } ${active ? 'opacity-100 scale-100 translate-y-0' : 'opacity-0 scale-[0.985] translate-y-2'}`}
            >
                <div className="flex items-start gap-4 p-6">
                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${meta.iconWrap}`} aria-hidden="true">
                        <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                        {title && (
                            <h3 id={title ? titleId : undefined} className="text-[15.5px] font-semibold text-[#0f172a] tracking-[-0.02em] mb-1 leading-snug">
                                {title}
                            </h3>
                        )}
                        <p className="text-[13px] text-[#475569] leading-relaxed whitespace-pre-wrap break-words">{message}</p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close dialog"
                        className="shrink-0 rounded-full p-1.5 text-[#64748b] hover:bg-slate-900/[0.06] hover:text-[#0f172a] active:scale-[0.92] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    >
                        <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                </div>

                <div className="ent-modal-footer flex justify-end gap-2 px-6 py-3.5">
                    {showCancel && (
                        <button
                            type="button"
                            onClick={onClose}
                            className="btn-secondary"
                        >
                            {cancelText}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={handleConfirm}
                        className={`px-4 py-2 text-[12.5px] font-medium rounded-lg transition-[background-color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${meta.button}`}
                    >
                        {confirmText}
                    </button>
                </div>
            </div>
        </div>
    );
}
