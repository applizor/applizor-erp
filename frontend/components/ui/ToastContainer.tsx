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
        // glass-toast-stack isolates the stack so blur layers never nest.
        <div className={`fixed top-4 right-4 z-[999999] space-y-2${isGlass ? ' glass-toast-stack' : ''}`}>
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
