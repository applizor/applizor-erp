'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { formatDistanceToNow } from 'date-fns';
import { AlertCircle, Bell, CheckCheck } from 'lucide-react';
import { useSocket } from '@/context/SocketContext';
import { useToast } from '@/hooks/useToast';
import { useTheme } from '@/context/ThemeContext';
import {
    getPortalNotifications,
    markAllPortalNotificationsRead,
    markPortalNotificationRead,
} from '@/lib/api/portal-notifications';
import type { PortalNotification } from '@/lib/api/portal-notifications';

type LoadState = 'loading' | 'ready' | 'error';

/** Socket disconnected ho to fallback polling (staff center 30s; portal 60s). */
const POLL_INTERVAL_MS = 60_000;

const formatRelativeTime = (dateStr?: string) => {
    if (!dateStr) return '';
    const date = new Date(dateStr);
    if (Number.isNaN(date.getTime())) return '';
    return formatDistanceToNow(date, { addSuffix: true });
};

/**
 * Client Portal notification bell: badge, dropdown list, mark-read actions.
 * Staff NotificationCenter se alag — portal rooms (`client:` / `client_member:`)
 * aur portal API use karta hai, aur `notification` socket event par khud toast
 * dikhata hai (SocketProvider portal ke liye toast nahi karta).
 */
export default function PortalNotificationCenter() {
    const router = useRouter();
    const toast = useToast();
    const { socket, isConnected } = useSocket();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';

    const [notifications, setNotifications] = useState<PortalNotification[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [isOpen, setIsOpen] = useState(false);
    const [loadState, setLoadState] = useState<LoadState>('loading');
    const [markingAll, setMarkingAll] = useState(false);

    const dropdownRef = useRef<HTMLDivElement>(null);
    const wasConnected = useRef(isConnected);

    const fetchNotifications = useCallback(async ({ silent = false }: { silent?: boolean } = {}) => {
        if (!silent) setLoadState('loading');
        try {
            const res = await getPortalNotifications();
            setNotifications(res.data ?? []);
            setUnreadCount(res.unreadCount ?? 0);
            setLoadState('ready');
        } catch (error) {
            console.error('Failed to fetch portal notifications', error);
            // Silent refresh (poll/socket) failure par purana list dikhta rehna chahiye.
            if (!silent) setLoadState('error');
        }
    }, []);

    useEffect(() => {
        fetchNotifications();
    }, [fetchNotifications]);

    // Live updates: naya notification aaya to toast + unread count refresh.
    useEffect(() => {
        if (!socket) return;

        const handler = (notification: PortalNotification) => {
            toast.notification(`${notification.title}: ${notification.message}`);
            fetchNotifications({ silent: true });
        };

        socket.on('notification', handler);

        return () => {
            socket.off('notification', handler);
        };
    }, [socket, toast, fetchNotifications]);

    // Reconnect par jo events offline me miss hue woh resync karo.
    useEffect(() => {
        if (isConnected && !wasConnected.current) {
            fetchNotifications({ silent: true });
        }
        wasConnected.current = isConnected;
    }, [isConnected, fetchNotifications]);

    // Polling fallback sirf jab socket connected na ho (hidden tab me paused).
    useEffect(() => {
        if (isConnected) return;

        const interval = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchNotifications({ silent: true });
        }, POLL_INTERVAL_MS);

        return () => clearInterval(interval);
    }, [isConnected, fetchNotifications]);

    // Open hone par hi outside-click / Escape listeners.
    useEffect(() => {
        if (!isOpen) return;

        const handleClickOutside = (event: MouseEvent | TouchEvent) => {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        };
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setIsOpen(false);
        };

        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside, { passive: true });
        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
            document.removeEventListener('keydown', handleKeyDown);
        };
    }, [isOpen]);

    const toggleOpen = () => {
        if (!isOpen) fetchNotifications({ silent: true });
        setIsOpen((prev) => !prev);
    };

    const handleNotificationClick = async (notification: PortalNotification) => {
        setIsOpen(false);

        if (!notification.isRead) {
            // Optimistic: UI turant read dikhaye; failure par server se resync.
            setNotifications((prev) =>
                prev.map((row) => (row.id === notification.id ? { ...row, isRead: true } : row))
            );
            setUnreadCount((prev) => Math.max(0, prev - 1));
            try {
                await markPortalNotificationRead(notification.id);
            } catch (error) {
                console.error('Failed to mark portal notification as read', error);
                fetchNotifications({ silent: true });
            }
        }

        if (
            typeof notification.link === 'string' &&
            (notification.link === '/portal' ||
                notification.link.startsWith('/portal/') ||
                notification.link.startsWith('/portal?'))
        ) {
            router.push(notification.link);
        }
    };

    const handleMarkAllRead = async () => {
        if (markingAll) return;
        setMarkingAll(true);
        try {
            await markAllPortalNotificationsRead();
            setNotifications((prev) => prev.map((row) => ({ ...row, isRead: true })));
            setUnreadCount(0);
            toast.success('All notifications marked as read');
        } catch (error) {
            console.error('Failed to mark all portal notifications as read', error);
            toast.error('Could not mark notifications as read');
        } finally {
            setMarkingAll(false);
        }
    };

    return (
        <div className="relative" ref={dropdownRef}>
            <button
                type="button"
                onClick={toggleOpen}
                aria-haspopup="true"
                aria-expanded={isOpen}
                aria-controls="portal-notifications-panel"
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                className="relative flex items-center justify-center w-8 h-8 min-h-[40px] min-w-[40px] md:min-h-0 md:min-w-0 text-[#475569] bg-white/88 border border-white rounded-lg shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)] hover:bg-white hover:text-[#0f172a] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-600/30"
            >
                <Bell size={18} aria-hidden="true" />
                {unreadCount > 0 && (
                    <span
                        aria-hidden="true"
                        className="absolute top-1 right-1 md:-top-0.5 md:-right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-rose-600 text-white text-[10px] font-semibold leading-4 text-center tabular-nums"
                    >
                        {unreadCount > 99 ? '99+' : unreadCount}
                    </span>
                )}
            </button>

            {isOpen && (
                <div
                    id="portal-notifications-panel"
                    role="region"
                    aria-label="Notifications"
                    aria-busy={loadState === 'loading'}
                    className={`absolute right-0 top-full mt-2 w-80 max-w-[calc(100vw-2rem)] bg-white/[0.95] rounded-xl shadow-[0_24px_56px_-16px_rgba(15,23,42,0.22)] border border-white overflow-hidden animate-fluent-popover origin-top-right z-50 ${isGlass ? 'glass-overlay' : ''}`}
                >
                    <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 border-b border-slate-100 bg-slate-50/60">
                        <h3 className="text-[13px] font-semibold text-slate-800">
                            Notifications
                        </h3>
                        {unreadCount > 0 && (
                            <button
                                type="button"
                                onClick={handleMarkAllRead}
                                disabled={markingAll}
                                className="text-[11px] font-medium text-primary-600 hover:text-primary-800 flex items-center gap-1 px-2 py-1 rounded hover:bg-white transition-colors disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                            >
                                <CheckCheck size={12} aria-hidden="true" />
                                {markingAll ? 'Marking…' : 'Mark all read'}
                            </button>
                        )}
                    </div>

                    <div className="max-h-[60vh] overflow-y-auto custom-scrollbar">
                        {loadState === 'loading' ? (
                            <div className="p-3 space-y-3" aria-hidden="true">
                                {[0, 1, 2].map((row) => (
                                    <div key={row} className="animate-pulse motion-reduce:animate-none">
                                        <div className="h-2.5 bg-slate-100 rounded w-2/3 mb-2" />
                                        <div className="h-2 bg-slate-50 rounded w-full" />
                                    </div>
                                ))}
                            </div>
                        ) : loadState === 'error' ? (
                            <div className="p-6 text-center">
                                <AlertCircle size={20} aria-hidden="true" className="mx-auto mb-2 text-rose-400" />
                                <p className="text-xs font-medium text-slate-500 mb-2">
                                    Couldn&apos;t load notifications
                                </p>
                                <button
                                    type="button"
                                    onClick={() => fetchNotifications()}
                                    className="text-[10px] font-bold text-primary-600 hover:text-primary-800 px-2 py-1 rounded hover:bg-slate-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                                >
                                    Retry
                                </button>
                            </div>
                        ) : notifications.length === 0 ? (
                            <div className="p-8 text-center text-slate-500">
                                <Bell size={24} aria-hidden="true" className="mx-auto mb-2 opacity-20" />
                                <p className="text-xs font-medium">No notifications yet</p>
                            </div>
                        ) : (
                            <ul className="divide-y divide-slate-50">
                                {notifications.map((notification, idx) => (
                                    <li key={notification.id}>
                                        <button
                                            type="button"
                                            onClick={() => handleNotificationClick(notification)}
                                            className={`w-full text-left p-3 hover:bg-slate-50 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500 ${!notification.isRead ? 'bg-primary-50/40' : ''} ${idx < 3 ? 'animate-fade-in-down' : ''}`}
                                        >
                                            <div className="flex items-start justify-between gap-2 mb-0.5">
                                                <span className="flex items-center gap-1.5 min-w-0">
                                                    {!notification.isRead && (
                                                        <span
                                                            aria-hidden="true"
                                                            className="w-1.5 h-1.5 rounded-full bg-primary-500 flex-shrink-0"
                                                        />
                                                    )}
                                                    <span
                                                        className={`text-xs truncate ${!notification.isRead ? 'font-bold text-slate-900' : 'font-medium text-slate-600'}`}
                                                    >
                                                        {notification.title}
                                                    </span>
                                                </span>
                                                <time
                                                    dateTime={notification.createdAt}
                                                    className="text-[11px] font-normal text-slate-500 whitespace-nowrap flex-shrink-0"
                                                >
                                                    {formatRelativeTime(notification.createdAt)}
                                                </time>
                                            </div>
                                            <p className="text-[11px] text-slate-500 leading-relaxed line-clamp-2">
                                                {notification.message}
                                            </p>
                                            <span className="sr-only">
                                                {notification.isRead ? 'Read' : 'Unread'}
                                            </span>
                                        </button>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
