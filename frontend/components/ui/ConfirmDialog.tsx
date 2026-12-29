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
            `flex h-10 w-10 shrink-0 items-center justify-center rounded-full ${
                isGlass ? 'bg-[color:var(--glass-accent-soft)] text-[color:var(--glass-accent)]' : light
            }`;

        switch (type) {
            case 'danger':
                return (
                    <div className={shell('bg-[#fdecec] text-[#be123c]')}>
                        <AlertTriangle size={18} aria-hidden="true" />
                    </div>
                );
            case 'warning':
                return (
                    <div className={shell('bg-[#fff2e5] text-[#c2410c]')}>
                        <AlertTriangle size={18} aria-hidden="true" />
                    </div>
                );
            case 'success':
                return (
                    <div className={shell('bg-[#e6f7ee] text-[#15803d]')}>
                        <CheckCircle2 size={18} aria-hidden="true" />
                    </div>
                );
            default:
                return (
                    <div className={shell('bg-[#e8f2ff] text-[#1d4ed8]')}>
                        <Info size={18} aria-hidden="true" />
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
                        className={`text-[13px] leading-relaxed pt-1 ${
                            isGlass ? 'text-[color:var(--glass-text)]' : 'text-[#475569]'
                        }`}
                    >
                        {message}
                    </p>
                </div>

                <div className="flex items-center justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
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
                                ? '!bg-[#be123c] !border-[#be123c] !text-white hover:!bg-[#9f1239]'
                                : type === 'success'
                                ? '!bg-[#15803d] !border-[#15803d] hover:!bg-[#166534]'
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
