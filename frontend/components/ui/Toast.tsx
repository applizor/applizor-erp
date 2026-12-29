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
            accent: 'bg-[#16a34a]',
            iconWrap: 'bg-[#e6f7ee] text-[#15803d]',
            progress: 'bg-[#16a34a]/60',
            title: 'Success',
            Icon: CheckCircle2,
        },
        error: {
            accent: 'bg-[#e11d48]',
            iconWrap: 'bg-[#fdecec] text-[#be123c]',
            progress: 'bg-[#e11d48]/60',
            title: 'Action failed',
            Icon: XCircle,
        },
        warning: {
            accent: 'bg-[#ea580c]',
            iconWrap: 'bg-[#fff2e5] text-[#c2410c]',
            progress: 'bg-[#ea580c]/60',
            title: 'Attention',
            Icon: AlertTriangle,
        },
        info: {
            accent: 'bg-[#2563eb]',
            iconWrap: 'bg-[#e8f2ff] text-[#1d4ed8]',
            progress: 'bg-[#2563eb]/60',
            title: 'Info',
            Icon: Info,
        },
        notification: {
            accent: 'bg-[#111827]',
            iconWrap: 'bg-[#f1f5f9] text-[#111827]',
            progress: 'bg-[#111827]/50',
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
            className={`pointer-events-auto relative overflow-hidden w-full sm:w-[360px] max-w-[calc(100vw-2rem)] rounded-xl border border-white bg-white/[0.96] text-[#0f172a] shadow-[0_18px_44px_-12px_rgba(15,23,42,0.18),0_4px_12px_-4px_rgba(15,23,42,0.08)] ${
                exiting ? 'animate-toast-out' : 'animate-slide-in-right'
            }${isGlass ? ' glass-toast' : ''}`}
        >
            <div className="flex items-start gap-3 py-3.5 px-4">
                <div className={`mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full ${meta.iconWrap}`} aria-hidden="true">
                    <Icon className="h-4 w-4" strokeWidth={2} />
                </div>
                <div className="min-w-0 flex-1">
                    <p className="text-[12.5px] font-semibold text-[#0f172a] leading-tight">{meta.title}</p>
                    <p className="mt-0.5 text-[12.5px] font-normal text-[#475569] leading-snug break-words">{message}</p>
                </div>
                <button
                    type="button"
                    onClick={dismiss}
                    aria-label={`Dismiss ${typeLabel}`}
                    className="shrink-0 rounded-full p-1 text-[#94a3b8] transition-colors duration-150 hover:bg-slate-900/[0.06] hover:text-[#0f172a] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
            </div>

            {/* Subtle auto-dismiss progress bar (pauses on hover) */}
            <div className="h-[2px] w-full bg-slate-900/[0.05]" aria-hidden="true">
                <div
                    className={`h-full w-full ${meta.progress} animate-toast-progress`}
                    style={{ animationPlayState: paused ? 'paused' : 'running' }}
                />
            </div>
        </div>
    );
}
