'use client';

import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ErrorState } from '@/components/ui/ErrorState';
import PageHeader from '@/components/ui/PageHeader';
import api from '@/lib/api';
import { Bell, CheckCheck, MailOpen, Loader2, Clock, UserPlus, FileText, DollarSign, MessageSquare } from 'lucide-react';

const iconMap: Record<string, { icon: any; pillClass: string }> = {
    user_joined: { icon: UserPlus, pillClass: 'bg-[#e8f2ff] text-[#1d4ed8]' },
    invoice_created: { icon: DollarSign, pillClass: 'bg-[#e6f7ee] text-[#15803d]' },
    document_shared: { icon: FileText, pillClass: 'bg-[#fff2e5] text-[#c2410c]' },
    ticket_assigned: { icon: MessageSquare, pillClass: 'bg-[#f1ebff] text-[#6d28d9]' },
    default: { icon: Bell, pillClass: 'bg-[#eef2f6] text-[#475569]' },
};

export default function NotificationsPage() {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [notifications, setNotifications] = useState<any[]>([]);
    const [markingAll, setMarkingAll] = useState(false);

    useEffect(() => { loadNotifications(); }, []);

    const loadNotifications = async () => {
        try {
            setLoading(true);
            setLoadError('');
            const res = await api.get('/notifications');
            setNotifications(Array.isArray(res.data) ? res.data : res.data?.data || []);
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load notifications');
        }
        finally { setLoading(false); }
    };

    const handleMarkAllRead = async () => {
        try {
            setMarkingAll(true);
            await api.post('/notifications/mark-all-read');
            setNotifications(prev => prev.map(n => ({ ...n, read: true })));
            toast.success('All marked as read');
        } catch { toast.error('Failed to mark as read'); }
        finally { setMarkingAll(false); }
    };

    const handleMarkRead = async (id: string) => {
        try {
            await api.put(`/notifications/${id}`, { read: true });
            setNotifications(prev => prev.map(n => n.id === id ? { ...n, read: true } : n));
        } catch { /* silent */ }
    };

    const timeAgo = (date: string) => {
        const diff = Date.now() - new Date(date).getTime();
        const mins = Math.floor(diff / 60000);
        if (mins < 60) return `${mins}m ago`;
        const hours = Math.floor(mins / 60);
        if (hours < 24) return `${hours}h ago`;
        return `${Math.floor(hours / 24)}d ago`;
    };

    const unreadCount = notifications.filter(n => !n.read).length;

    return (
        <div className="space-y-5 pb-6">
            <PageHeader
                title="Notifications"
                subtitle={`${unreadCount} unread · ${notifications.length} total`}
                icon={Bell}
                actions={
                    unreadCount > 0 ? (
                        <button onClick={handleMarkAllRead} disabled={markingAll} className="btn-secondary gap-2 whitespace-nowrap">
                            {markingAll ? <Loader2 size={14} className="animate-spin" /> : <CheckCheck size={14} />}
                            Mark all read
                        </button>
                    ) : undefined
                }
            />

            {loadError ? (
                <ErrorState
                    title="Couldn't load notifications"
                    message={loadError}
                    onRetry={loadNotifications}
                />
            ) : (
            <div className="ent-card overflow-hidden">
                {loading ? (
                    <div className="p-12 flex flex-col items-center">
                        <LoadingSpinner size="lg" />
                        <p className="mt-4 text-[12.5px] font-medium text-[#64748b]">Loading notifications…</p>
                    </div>
                ) : notifications.length === 0 ? (
                    <div className="p-12 flex flex-col items-center text-center">
                        <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                            <Bell size={20} />
                        </div>
                        <p className="text-[14px] font-semibold text-[#0f172a]">No notifications yet</p>
                        <p className="text-[12.5px] text-[#64748b] mt-1">Updates about your workspace activity will appear here.</p>
                    </div>
                ) : (
                    <div className="divide-y divide-slate-100/80">
                        {notifications.map((n) => {
                            const meta = iconMap[n.type] || iconMap.default;
                            const Icon = meta.icon;
                            return (
                                <div key={n.id} className={`flex items-start gap-4 p-4 ${!n.read ? 'bg-[#f8fafc]/80' : ''} hover:bg-white/80 transition-colors cursor-pointer`}
                                    onClick={() => !n.read && handleMarkRead(n.id)}>
                                    <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${!n.read ? meta.pillClass : 'bg-[#eef2f6] text-[#64748b]'}`}>
                                        <Icon size={16} />
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2">
                                            <p className={`text-[13.5px] truncate ${!n.read ? 'font-semibold text-[#0f172a]' : 'font-medium text-[#475569]'}`}>
                                                {n.title || n.message || 'Notification'}
                                            </p>
                                            {!n.read && <span className="w-2 h-2 bg-[#111827] rounded-full shrink-0" />}
                                        </div>
                                        {n.message && n.message !== n.title && (
                                            <p className="text-[12.5px] text-[#64748b] mt-0.5 line-clamp-2">{n.message}</p>
                                        )}
                                        <div className="flex items-center gap-1.5 mt-1.5">
                                            <Clock size={11} className="text-[#94a3b8]" />
                                            <span className="text-[11.5px] text-[#64748b] tabular-nums">{timeAgo(n.createdAt || n.timestamp)}</span>
                                        </div>
                                    </div>
                                    {!n.read && (
                                        <button
                                            onClick={(e) => { e.stopPropagation(); handleMarkRead(n.id); }}
                                            className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#475569] hover:text-[#0f172a] flex items-center justify-center transition-colors shrink-0"
                                            title="Mark as read"
                                            aria-label="Mark as read"
                                        >
                                            <MailOpen size={14} />
                                        </button>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}
            </div>
            )}
        </div>
    );
}
