'use client';

import { Toast } from './Toast';
import { useTheme } from '@/context/ThemeContext';

interface ToastData {
    id: string;
    type: 'success' | 'error' | 'warning' | 'info' | 'notification';
    message: string;
}

interface ToastContainerProps {
    toasts: ToastData[];
    onClose: (id: string) => void;
}

export function ToastContainer({ toasts, onClose }: ToastContainerProps) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    return (
        <div
            aria-live="polite"
            aria-relevant="additions"
            className={`pointer-events-none fixed top-4 left-4 right-4 sm:left-auto sm:right-4 z-[999999] flex flex-col items-stretch sm:items-end gap-2.5${isGlass ? ' glass-toast-stack' : ''}`}
        >
            {toasts.map((toast) => (
                <Toast
                    key={toast.id}
                    id={toast.id}
                    type={toast.type}
                    message={toast.message}
                    onClose={onClose}
                />
            ))}
        </div>
    );
}
