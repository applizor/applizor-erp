'use client';

import { useEffect, useId, useRef } from 'react';
import { X, AlertCircle, CheckCircle2, Info, AlertTriangle } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { useFocusTrap } from '@/hooks/useFocusTrap';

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
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const panelRef = useRef<HTMLDivElement>(null);
    const titleId = useId();

    useFocusTrap(panelRef, isOpen);
    useEffect(() => {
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
        const handleEscape = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        if (isOpen) document.addEventListener('keydown', handleEscape);
        return () => document.removeEventListener('keydown', handleEscape);
    }, [isOpen, onClose]);

    if (!isOpen) return null;

    const handleConfirm = () => {
        if (onConfirm) onConfirm();
        onClose();
    };

    const meta = {
        success: {
            iconWrap: 'bg-emerald-50 border-emerald-100 text-emerald-600',
            button: 'bg-emerald-600 hover:bg-emerald-700 focus-visible:ring-emerald-600/35',
            Icon: CheckCircle2,
        },
        error: {
            iconWrap: 'bg-rose-50 border-rose-100 text-rose-600',
            button: 'bg-rose-600 hover:bg-rose-700 focus-visible:ring-rose-600/35',
            Icon: AlertCircle,
        },
        warning: {
            iconWrap: 'bg-amber-50 border-amber-100 text-amber-600',
            button: 'bg-amber-600 hover:bg-amber-700 focus-visible:ring-amber-600/35',
            Icon: AlertTriangle,
        },
        info: {
            iconWrap: 'bg-sky-50 border-sky-100 text-sky-600',
            button: 'bg-primary-600 hover:bg-primary-700 focus-visible:ring-primary-600/35',
            Icon: Info,
        },
    }[type];

    const Icon = meta.Icon;

    return (
        <div className="fixed inset-0 z-[9999] flex items-center justify-center p-4">
            <div
                className="absolute inset-0 bg-slate-900/40 transition-opacity"
                onClick={onClose}
                aria-hidden="true"
            />

            <div
                ref={panelRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={title ? titleId : undefined}
                aria-label={title ? undefined : 'Alert'}
                className={`relative bg-white rounded-xl border border-slate-200/85 shadow-[0_24px_48px_-12px_rgb(15_23_42/0.2),0_8px_18px_-6px_rgb(15_23_42/0.08)] max-w-md w-full overflow-hidden animate-fluent-dialog${isGlass ? ' glass-overlay' : ''}`}
            >
                <div className="flex items-start gap-3.5 p-6">
                    <div className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${meta.iconWrap}`} aria-hidden="true">
                        <Icon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0 flex-1">
                        {title && (
                            <h3 id={title ? titleId : undefined} className="text-[15px] font-semibold text-slate-900 mb-1 leading-snug">
                                {title}
                            </h3>
                        )}
                        <p className="text-[13px] text-slate-600 leading-relaxed whitespace-pre-wrap break-words">{message}</p>
                    </div>
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close dialog"
                        className="shrink-0 rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 transition-colors"
                    >
                        <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                </div>

                <div className="flex justify-end gap-2.5 px-6 py-3.5 bg-slate-50/80 border-t border-slate-100">
                    {showCancel && (
                        <button
                            type="button"
                            onClick={onClose}
                            className="px-4 py-2 text-[13px] font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/30"
                        >
                            {cancelText}
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={handleConfirm}
                        className={`px-4 py-2 text-[13px] font-semibold text-white rounded-lg transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 ${meta.button}`}
                    >
                        {confirmText}
                    </button>
                </div>
            </div>
        </div>
    );
}
