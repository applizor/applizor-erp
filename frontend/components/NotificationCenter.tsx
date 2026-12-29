
'use client';

import { useState, useEffect, useRef } from 'react';
import { Bell, Check, Trash2, X } from 'lucide-react';
import api from '@/lib/api';
import { useSocket } from '@/context/SocketContext';
import { useToast } from '@/hooks/useToast';
import Link from 'next/link';
import { formatDistanceToNow } from 'date-fns';
import { useRouter } from 'next/navigation';

interface Notification {
    id: string;
    title: string;
    message: string;
    type: string;
    isRead: boolean;
    link?: string;
    createdAt: string;
}

const formatNotificationDate = (dateStr?: string) => {
    if (!dateStr) return '';
    try {
        const d = new Date(dateStr);
        if (isNaN(d.getTime())) return '';
        return formatDistanceToNow(d, { addSuffix: true });
    } catch {
        return '';
    }
};

export default function NotificationCenter() {
    const [notifications, setNotifications] = useState<Notification[]>([]);
    const [unreadCount, setUnreadCount] = useState(0);
    const [isOpen, setIsOpen] = useState(false);
    const [loading, setLoading] = useState(false);
    const dropdownRef = useRef<HTMLDivElement>(null);
    const { socket, isConnected } = useSocket();
    const router = useRouter();
    const toast = useToast();

    const fetchNotifications = async () => {
        try {
            setLoading(true);
            const res = await api.get('/notifications');
            setNotifications(res.data.data || []);
            setUnreadCount(res.data.unreadCount);
        } catch (error) {
            console.error('Failed to fetch notifications', error);
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchNotifications();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    // Live socket updates (list only — the SocketProvider already shows the toast/ping)
    useEffect(() => {
        if (!socket) return;

        const handler = (newNotification: Notification) => {
            setNotifications(prev => [newNotification, ...prev]);
            setUnreadCount(prev => prev + 1);
        };

        socket.on('notification', handler);

        return () => {
            socket.off('notification', handler);
        };
    }, [socket]);

    // Polling fallback — only when the socket is not connected (paused while tab hidden)
    useEffect(() => {
        if (isConnected) return;

        const interval = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchNotifications();
        }, 30000);

        return () => clearInterval(interval);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isConnected]);

    // Close dropdown when clicking outside
    useEffect(() => {
        function handleClickOutside(event: MouseEvent | TouchEvent) {
            if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
                setIsOpen(false);
            }
        }
        document.addEventListener('mousedown', handleClickOutside);
        document.addEventListener('touchstart', handleClickOutside, { passive: true });
        return () => {
            document.removeEventListener('mousedown', handleClickOutside);
            document.removeEventListener('touchstart', handleClickOutside);
        };
    }, []);

    const markAsRead = async (id: string) => {
        try {
            await api.put(`/notifications/${id}/read`);
            setNotifications(prev => prev.map(n =>
                n.id === id ? { ...n, isRead: true } : n
            ));
            setUnreadCount(prev => Math.max(0, prev - 1));
        } catch (error) {
            console.error('Failed to mark as read');
        }
    };

    const markAllAsRead = async () => {
        try {
            await api.put('/notifications/read-all');
            setNotifications(prev => prev.map(n => ({ ...n, isRead: true })));
            setUnreadCount(0);
            toast.success('All notifications marked as read');
        } catch (error) {
            console.error('Failed to mark all as read');
        }
    };

    const clearAll = async () => {
        try {
            await api.delete('/notifications/clear-all');
            setNotifications([]);
            setUnreadCount(0);
            toast.success('Notifications cleared');
        } catch (error) {
            console.error('Failed to clear notifications');
        }
    };

    const resolveNotificationLink = (notification: Notification) => {
        if (notification.link) return notification.link;
        const t = (notification.type || '').toLowerCase();
        const msg = `${notification.title || ''} ${notification.message || ''}`.toLowerCase();
        if (t.includes('leave') || msg.includes('leave')) return '/hrms/leaves/approvals';
        if (t.includes('invoice') || msg.includes('invoice')) return '/invoices';
        if (t.includes('task') || msg.includes('task')) return '/tasks';
        if (t.includes('payroll') || msg.includes('payslip') || msg.includes('payroll')) return '/payroll/my-payslips';
        if (t.includes('ticket') || msg.includes('ticket') || msg.includes('helpdesk')) return '/helpdesk';
        if (t.includes('recruit') || msg.includes('candidate') || msg.includes('interview')) return '/recruitment/board';
        if (t.includes('lead') || msg.includes('lead')) return '/leads/list';
        return '/notifications';
    };

    const handleNotificationClick = (notification: Notification) => {
        if (!notification.isRead) {
            markAsRead(notification.id);
        }
        router.push(resolveNotificationLink(notification));
        setIsOpen(false);
    };

    return (
        <div className="relative" ref={dropdownRef}>
            <button
                type="button"
                onClick={() => setIsOpen(!isOpen)}
                aria-haspopup="menu"
                aria-expanded={isOpen}
                aria-label={unreadCount > 0 ? `Notifications, ${unreadCount} unread` : 'Notifications'}
                className="w-8 h-8 flex items-center justify-center text-[#475569] bg-white/88 border border-white rounded-lg shadow-[0_4px_12px_-4px_rgba(15,23,42,0.08)] hover:bg-white hover:text-[#0f172a] transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.94] relative"
            >
                <Bell size={18} aria-hidden="true" />
                {unreadCount > 0 && (
                    <>
                        <span className="absolute top-2 right-2 w-2 h-2 bg-rose-500 rounded-full border-2 border-white" aria-hidden="true"></span>
                        <span className="sr-only">{unreadCount} unread notifications</span>
                    </>
                )}
            </button>

            {isOpen && (
                <div className="absolute right-0 top-full mt-2 w-80 md:w-96 bg-white/[0.97] rounded-xl shadow-[0_24px_56px_-16px_rgba(15,23,42,0.22)] border border-white animate-fluent-popover origin-top-right z-50 overflow-hidden">
                    <div className="px-3.5 py-2.5 border-b border-[#eef0f4] flex items-center justify-between bg-[#f8fafc]">
                        <h3 className="text-[13px] font-semibold text-[#101828]">Notifications</h3>
                        <div className="flex gap-2">
                            {unreadCount > 0 && (
                                <button
                                    type="button"
                                    onClick={markAllAsRead}
                                    className="text-[11.5px] font-medium text-[#0f172a] hover:bg-slate-100 flex items-center gap-1 px-2.5 py-1 rounded-lg transition-colors"
                                >
                                    <Check size={12} aria-hidden="true" /> Mark all read
                                </button>
                            )}
                            {notifications.length > 0 && (
                                <button
                                    type="button"
                                    onClick={clearAll}
                                    className="text-[#64748b] hover:text-[#be123c] p-1.5 rounded-lg hover:bg-[#fdecec] transition-colors"
                                    title="Clear all notifications"
                                    aria-label="Clear all notifications"
                                >
                                    <Trash2 size={12} aria-hidden="true" />
                                </button>
                            )}
                        </div>
                    </div>

                    <div className="max-h-[60vh] overflow-y-auto custom-scrollbar">
                        {loading ? (
                            <div className="p-8 text-center text-[#64748b] text-xs">Loading...</div>
                        ) : notifications.length === 0 ? (
                            <div className="p-8 text-center text-[#64748b]">
                                <Bell size={24} aria-hidden="true" className="mx-auto mb-2 opacity-20" />
                                <p className="text-xs font-medium">No notifications yet</p>
                            </div>
                        ) : (
                            <div className="divide-y divide-slate-900/[0.06]">
                                {notifications.map((notification, idx) => (
                                    <div
                                        key={notification.id}
                                        className={`p-3 hover:bg-white/80 transition-colors duration-150 group relative ${!notification.isRead ? 'bg-[#e8f2ff]/35' : ''} ${idx < 3 ? 'animate-fade-in-down' : ''}`}
                                    >
                                        <div onClick={() => handleNotificationClick(notification)} className="cursor-pointer">
                                            <div className="flex justify-between items-start gap-2 mb-1">
                                                <h4 className={`text-xs ${!notification.isRead ? 'font-semibold text-slate-900' : 'font-medium text-slate-600'}`}>
                                                    {notification.title}
                                                </h4>
                                                <span className="text-[10.5px] font-medium text-[#64748b] whitespace-nowrap tabular-nums">
                                                    {formatNotificationDate(notification.createdAt)}
                                                </span>
                                            </div>
                                            <p className="text-[11.5px] text-slate-500 leading-relaxed line-clamp-2">
                                                {notification.message}
                                            </p>
                                        </div>

                                        {!notification.isRead && (
                                            <button
                                                type="button"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    markAsRead(notification.id);
                                                }}
                                                className="absolute right-2 bottom-2 opacity-80 group-hover:opacity-100 focus:opacity-100 text-[#0f172a] hover:bg-slate-200/70 p-1 rounded-lg transition-[opacity,background-color,transform] duration-150 active:scale-[0.92]"
                                                title="Mark as read"
                                                aria-label={`Mark "${notification.title}" as read`}
                                            >
                                                <Check size={10} aria-hidden="true" />
                                            </button>
                                        )}
                                    </div>
                                ))}
                            </div>
                        )}
                    </div>

                    <div className="border-t border-[#eef0f4] bg-[#f8fafc] p-1.5">
                        <Link
                            href="/settings/notifications"
                            onClick={() => setIsOpen(false)}
                            className="flex items-center gap-2 px-3 py-1.5 rounded-lg text-[12px] font-medium text-[#475467] hover:text-primary-700 hover:bg-white transition-colors"
                        >
                            <Bell size={12} aria-hidden="true" />
                            Notification settings
                        </Link>
                    </div>
                </div>
            )}
        </div>
    );
}
