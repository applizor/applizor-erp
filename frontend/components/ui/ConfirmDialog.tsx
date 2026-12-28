'use client';

import React from 'react';
import { Dialog } from './Dialog';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { useTheme } from '@/context/ThemeContext';

interface ConfirmDialogProps {
    isOpen: boolean;
    onClose: () => void;
    onConfirm: () => void;
    title: string;
    message: string;
    type?: 'danger' | 'warning' | 'info' | 'success';
    confirmText?: string;
    cancelText?: string;
    isLoading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
    isOpen,
    onClose,
    onConfirm,
    title,
    message,
    type = 'warning',
    confirmText = 'Confirm',
    cancelText = 'Cancel',
    isLoading = false,
}) => {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const getIcon = () => {
        const shell = (light: string) =>
            `flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border ${
                isGlass ? 'bg-[color:var(--glass-accent-soft)] border-transparent text-[color:var(--glass-accent)]' : light
            }`;

        switch (type) {
            case 'danger':
                return (
                    <div className={shell('bg-rose-50 border-rose-100 text-rose-600')}>
                        <AlertTriangle size={20} aria-hidden="true" />
                    </div>
                );
            case 'warning':
                return (
                    <div className={shell('bg-amber-50 border-amber-100 text-amber-600')}>
                        <AlertTriangle size={20} aria-hidden="true" />
                    </div>
                );
            case 'success':
                return (
                    <div className={shell('bg-emerald-50 border-emerald-100 text-emerald-600')}>
                        <CheckCircle2 size={20} aria-hidden="true" />
                    </div>
                );
            default:
                return (
                    <div className={shell('bg-sky-50 border-sky-100 text-sky-600')}>
                        <Info size={20} aria-hidden="true" />
                    </div>
                );
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title={title} maxWidth="sm">
            <div className="space-y-5">
                <div className="flex items-start gap-3.5">
                    {getIcon()}
                    <p
                        className={`text-[13.5px] leading-relaxed pt-1 ${
                            isGlass ? 'text-[color:var(--glass-text)]' : 'text-slate-600'
                        }`}
                    >
                        {message}
                    </p>
                </div>

                <div className="flex items-center justify-end gap-2.5 pt-4 border-t border-slate-100">
                    <Button onClick={onClose} disabled={isLoading} variant="secondary">
                        {cancelText}
                    </Button>
                    <Button
                        onClick={onConfirm}
                        disabled={isLoading}
                        isLoading={isLoading}
                        variant={type === 'danger' ? 'danger' : 'primary'}
                        className={
                            type === 'danger'
                                ? '!bg-rose-600 !border-rose-600 !text-white hover:!bg-rose-700'
                                : type === 'success'
                                ? '!bg-emerald-600 !border-emerald-600 hover:!bg-emerald-700'
                                : ''
                        }
                    >
                        {confirmText}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
};
