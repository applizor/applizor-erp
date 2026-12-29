import { useState, useEffect } from 'react';
import {
    Eye,
    Mail,
    Download,
    Clock,
    Globe,
    Smartphone,
    Monitor,
    Activity,
    CreditCard,
    CheckCircle2,
    RefreshCw
} from 'lucide-react';
import api from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { formatDate, formatTime } from '@/lib/format';

interface ActivityRecord {
    id: string;
    type: string;
    ipAddress: string | null;
    userAgent: string | null;
    deviceType: string | null;
    browser: string | null;
    metadata: any;
    createdAt: string;
}

interface InvoiceActivityLogProps {
    invoiceId: string;
}

export function InvoiceActivityLog({ invoiceId }: InvoiceActivityLogProps) {
    const [activities, setActivities] = useState<ActivityRecord[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        loadActivities();
    }, [invoiceId]);

    const loadActivities = async () => {
        try {
            setLoading(true);
            const response = await api.get(`/invoices/${invoiceId}/activities`);
            setActivities(response.data.activities);
        } catch (err: any) {
            console.error('Failed to load activity log:', err);
            setError('Failed to load activity data');
        } finally {
            setLoading(false);
        }
    };

    if (loading) return <div className="p-8 flex justify-center"><LoadingSpinner /></div>;
    if (error) return <div className="p-4 text-red-500 bg-red-50 rounded-lg">{error}</div>;

    const getActivityIcon = (type: string, metadata: any) => {
        const action = metadata?.action;

        if (action === 'PAYMENT_RECORDED') return <CreditCard className="w-4 h-4 text-emerald-500" />;
        if (action === 'STATUS_UPDATE') return <RefreshCw className="w-4 h-4 text-amber-500" />;

        switch (type) {
            case 'VIEWED': return <Eye className="w-4 h-4 text-blue-500" />;
            case 'DOWNLOADED': return <Download className="w-4 h-4 text-emerald-500" />;
            case 'EMAIL_OPENED': return <Mail className="w-4 h-4 text-purple-500" />;
            case 'STATUS_CHANGE': return <CheckCircle2 className="w-4 h-4 text-blue-600" />;
            default: return <Activity className="w-4 h-4 text-[#94a3b8]" />;
        }
    };

    const getActivityLabel = (activity: ActivityRecord) => {
        const { type, metadata, browser } = activity;
        const action = metadata?.action;

        if (action === 'CREATED') return 'Invoice Created';
        if (action === 'UPDATED') return 'Invoice Updated';
        if (action === 'STATUS_UPDATE') return `Status Updated to ${metadata.new_status}`;
        if (action === 'PAYMENT_RECORDED') return `Payment Recorded: ${metadata.amount}`;
        if (action === 'PUBLIC_LINK_GENERATED') return 'Public Link Generated';
        if (action === 'PUBLIC_LINK_REVOKED') return 'Public Link Revoked';

        switch (type) {
            case 'VIEWED':
                return `Viewed via ${browser || 'Link'}`;
            case 'DOWNLOADED':
                return `PDF Downloaded (${browser || 'Direct'})`;
            case 'EMAIL_OPENED':
                return 'Email Opened';
            default:
                return action || type.replace(/_/g, ' ');
        }
    };

    return (
        <div className="ent-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center">
                <h3 className="text-[13.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                    <Activity size={15} className="text-[#111827]" />
                    Activity log &amp; analytics
                </h3>
                <button
                    onClick={loadActivities}
                    className="p-1.5 hover:bg-white/80 rounded-full transition-colors"
                    aria-label="Refresh activity log"
                >
                    <RefreshCw size={14} className="text-[#64748b]" />
                </button>
            </div>

            <div className="divide-y divide-slate-900/[0.05] max-h-[600px] overflow-y-auto">
                {activities.length === 0 ? (
                    <div className="p-12 text-center">
                        <Activity className="w-10 h-10 text-[#cbd5e1] mx-auto mb-3" />
                        <p className="text-[13px] font-medium text-[#64748b]">No activity recorded yet</p>
                    </div>
                ) : (
                    activities.map((activity) => (
                        <div key={activity.id} className="p-4 hover:bg-white/60 transition-colors">
                            <div className="flex items-start justify-between gap-3">
                                <div className="flex items-start space-x-3">
                                    <div className={`p-2 rounded-full mt-0.5 ${activity.type === 'VIEWED' ? 'bg-[#e8f2ff]' :
                                            activity.type === 'DOWNLOADED' ? 'bg-[#e6f7ee]' :
                                                'bg-[#eef2f6]'
                                        }`}>
                                        {getActivityIcon(activity.type, activity.metadata)}
                                    </div>
                                    <div>
                                        <p className="text-[13px] font-medium text-[#0f172a] leading-snug">
                                            {getActivityLabel(activity)}
                                        </p>

                                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1.5">
                                            {activity.deviceType && (
                                                <span className="inline-flex items-center text-[11px] font-medium text-[#64748b]">
                                                    {activity.deviceType === 'Mobile' ? <Smartphone className="w-3 h-3 mr-1" /> : <Monitor className="w-3 h-3 mr-1" />}
                                                    {activity.deviceType}
                                                </span>
                                            )}

                                            {activity.browser && (
                                                <span className="ent-badge ent-badge-info">
                                                    {activity.browser}
                                                </span>
                                            )}

                                            {activity.ipAddress && (
                                                <span className="inline-flex items-center text-[11px] font-medium text-[#64748b]">
                                                    <Globe className="w-3 h-3 mr-1 opacity-60" />
                                                    {activity.ipAddress === '::1' || activity.ipAddress === '127.0.0.1' ? 'Localhost' : activity.ipAddress}
                                                </span>
                                            )}
                                        </div>

                                        {activity.metadata?.userName && (
                                            <p className="text-[11px] text-[#64748b] mt-1">
                                                By <span className="font-medium text-[#0f172a]">{activity.metadata.userName}</span>
                                            </p>
                                        )}
                                    </div>
                                </div>
                                <div className="text-right shrink-0">
                                    <div className="flex items-center justify-end text-[11px] font-medium text-[#64748b] tabular-nums">
                                        <Clock className="w-3 h-3 mr-1" />
                                        {formatDate(activity.createdAt)}
                                    </div>
                                    <div className="text-[11px] font-medium text-[#0f172a] mt-0.5 tabular-nums">
                                        {formatTime(activity.createdAt, { hour: '2-digit', minute: '2-digit' })}
                                    </div>
                                </div>
                            </div>
                        </div>
                    ))
                )}
            </div>
        </div>
    );
}
