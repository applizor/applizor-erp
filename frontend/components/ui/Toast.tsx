'use client';

import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Bell, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';

interface ToastProps {
    id: string;
    type: 'success' | 'error' | 'warning' | 'info' | 'notification';
    message: string;
    onClose: (id: string) => void;
}

const DURATION_MS = 5000;

export function Toast({ id, type, message, onClose }: ToastProps) {
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [exiting, setExiting] = useState(false);
    const [paused, setPaused] = useState(false);
    const remainingRef = useRef(DURATION_MS);
    const startedRef = useRef<number | null>(null);
    const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

    const dismiss = () => {
        if (exiting) return;
        setExiting(true);
        exitTimerRef.current = setTimeout(() => onClose(id), 180);
    };

    useEffect(() => {
        if (paused || exiting) return;
        startedRef.current = Date.now();
        const timer = setTimeout(() => {
            setExiting(true);
            exitTimerRef.current = setTimeout(() => onClose(id), 180);
        }, remainingRef.current);
        return () => {
            clearTimeout(timer);
            if (startedRef.current !== null) {
                remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedRef.current));
                startedRef.current = null;
            }
        };
    }, [paused, exiting, id, onClose]);

    useEffect(() => {
        return () => {
            if (exitTimerRef.current) clearTimeout(exitTimerRef.current);
        };
    }, []);

    const meta = {
        success: {
            accent: 'bg-emerald-500',
            iconWrap: 'bg-emerald-50 text-emerald-600',
            progress: 'bg-emerald-500/70',
            title: 'Success',
            Icon: CheckCircle2,
        },
        error: {
            accent: 'bg-rose-500',
            iconWrap: 'bg-rose-50 text-rose-600',
            progress: 'bg-rose-500/70',
            title: 'Action failed',
            Icon: XCircle,
        },
        warning: {
            accent: 'bg-amber-500',
            iconWrap: 'bg-amber-50 text-amber-600',
            progress: 'bg-amber-500/70',
            title: 'Attention',
            Icon: AlertTriangle,
        },
        info: {
            accent: 'bg-sky-500',
            iconWrap: 'bg-sky-50 text-sky-600',
            progress: 'bg-sky-500/70',
            title: 'Info',
            Icon: Info,
        },
        notification: {
            accent: 'bg-primary-600',
            iconWrap: 'bg-primary-50 text-primary-700',
            progress: 'bg-primary-600/70',
            title: 'Notification',
            Icon: Bell,
        },
    }[type];

    const Icon = meta.Icon;
    const typeLabel = type === 'notification' ? 'notification' : `${type} notification`;

    return (
        <div
            role={type === 'error' ? 'alert' : 'status'}
            aria-live={type === 'error' ? 'assertive' : 'polite'}
            aria-atomic="true"
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
            className={`pointer-events-auto relative overflow-hidden w-full sm:w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-slate-200/90 bg-white text-slate-900 shadow-[0_12px_32px_-6px_rgb(15_23_42/0.14),0_2px_8px_-2px_rgb(15_23_42/0.06)] ${
                exiting ? 'animate-toast-out' : 'animate-slide-in-right'
            }${isGlass ? ' glass-toast' : ''}`}
        >
            {/* Fluent 2 left accent bar */}
            <span className={`absolute left-0 top-0 bottom-0 w-1 ${meta.accent}`} aria-hidden="true" />

            <div className="flex items-start gap-3 py-3.5 pl-4 pr-3">
                <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg ${meta.iconWrap}`} aria-hidden="true">
                    <Icon className="h-4 w-4" strokeWidth={2} />
                </div>
                <div className="min-w-0 flex-1">
                    <p className="text-[12px] font-semibold text-slate-900 leading-tight">{meta.title}</p>
                    <p className="mt-0.5 text-[12.5px] font-normal text-slate-600 leading-snug break-words">{message}</p>
                </div>
                <button
                    type="button"
                    onClick={dismiss}
                    aria-label={`Dismiss ${typeLabel}`}
                    className="shrink-0 rounded-md p-1 text-slate-400 transition-colors duration-150 hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/35"
                >
                    <X className="h-4 w-4" aria-hidden="true" />
                </button>
            </div>

            {/* Subtle auto-dismiss progress bar (pauses on hover) */}
            <div className="h-[2px] w-full bg-slate-100/80" aria-hidden="true">
                <div
                    className={`h-full w-full ${meta.progress} animate-toast-progress`}
                    style={{ animationPlayState: paused ? 'paused' : 'running' }}
                />
            </div>
        </div>
    );
}
