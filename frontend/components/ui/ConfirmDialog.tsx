
'use client';

import React from 'react';
import { Dialog } from './Dialog';
import { AlertTriangle, CheckCircle, Info } from 'lucide-react';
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
    isLoading = false
}) => {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const getIcon = () => {
        const shell = (light: string) =>
            `p-3 rounded-full ${isGlass ? 'bg-[color:var(--glass-accent-soft)] text-[color:var(--glass-accent)]' : light}`;

        switch (type) {
            case 'danger': return <div className={shell('bg-red-100 text-red-600')}><AlertTriangle size={24} /></div>;
            case 'warning': return <div className={shell('bg-amber-100 text-amber-600')}><AlertTriangle size={24} /></div>;
            case 'success': return <div className={shell('bg-green-100 text-green-600')}><CheckCircle size={24} /></div>;
            default: return <div className={shell('bg-blue-100 text-blue-600')}><Info size={24} /></div>;
        }
    };

    const getButtonClass = () => {
        switch (type) {
            case 'danger': return 'bg-red-600 hover:bg-red-700 focus:ring-red-500';
            case 'warning': return 'bg-amber-600 hover:bg-amber-700 focus:ring-amber-500';
            case 'success': return 'bg-green-600 hover:bg-green-700 focus:ring-green-500';
            default: return 'bg-blue-600 hover:bg-blue-700 focus:ring-blue-500';
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title={title} maxWidth="sm">
            <div className="flex flex-col items-center text-center space-y-4">
                {getIcon()}

                <div className="space-y-2">
                    <p className={`${isGlass ? 'text-[color:var(--glass-text)]' : 'text-gray-600'} leading-relaxed`}>
                        {message}
                    </p>
                </div>

                <div className="flex w-full space-x-3 pt-4">
                    <Button
                        onClick={onClose}
                        disabled={isLoading}
                        variant="secondary"
                        className="flex-1"
                    >
                        {cancelText}
                    </Button>
                    <Button
                        onClick={onConfirm}
                        disabled={isLoading}
                        isLoading={isLoading}
                        variant={type === 'danger' ? 'danger' : 'primary'}
                        className={`flex-1 ${type === 'success' ? 'bg-emerald-600 hover:bg-emerald-700' : ''}`}
                    >
                        {confirmText}
                    </Button>
                </div>
            </div>
        </Dialog>
    );
};
