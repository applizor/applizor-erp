import { useState, useEffect } from 'react';
import {
    Eye,
    Mail,
    CheckCircle,
    Clock,
    Globe,
    Calendar,
    Smartphone,
    Monitor,
    XCircle,
    Activity
} from 'lucide-react';
import api from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { formatDate, formatDateTime } from '@/lib/format';

interface AnalyticsData {
    id: string;
    viewCount: number;
    lastViewedAt: string | null;
    emailOpens: number;
    lastEmailOpenedAt: string | null;
    status: string;
    clientViewedAt: string | null;
    clientAcceptedAt: string | null;
    clientRejectedAt: string | null;
    activities: {
        id: string;
        type: string;
        ipAddress: string | null;
        userAgent: string | null;
        location: string | null;
        deviceType: string | null;
        browser: string | null;
        createdAt: string;
    }[];
}

interface AnalyticsDashboardProps {
    quotationId: string;
}

export function AnalyticsDashboard({ quotationId }: AnalyticsDashboardProps) {
    const [data, setData] = useState<AnalyticsData | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    useEffect(() => {
        loadAnalytics();
    }, [quotationId]);

    const loadAnalytics = async () => {
        try {
            setLoading(true);
            const response = await api.get(`/quotations/${quotationId}/analytics`);
            setData(response.data.analytics);
        } catch (err: any) {
            console.error('Failed to load analytics:', err);
            setError('Failed to load analytics data');
        } finally {
            setLoading(false);
        }
    };

    if (loading) return <div className="p-8"><LoadingSpinner /></div>;
    if (error) return <div className="p-4 text-red-500 bg-red-50 rounded-lg">{error}</div>;
    if (!data) return null;

    const getActivityIcon = (type: string) => {
        switch (type) {
            case 'VIEWED': return <Eye className="w-4 h-4 text-[#1d4ed8]" />;
            case 'EMAIL_OPENED': return <Mail className="w-4 h-4 text-[#6d28d9]" />;
            case 'DOWNLOADED': return <CheckCircle className="w-4 h-4 text-[#15803d]" />;
            default: return <Activity className="w-4 h-4 text-[#475569]" />;
        }
    };

    const getActivityTypeLabel = (type: string) => {
        switch (type) {
            case 'VIEWED': return 'Viewed Quotation';
            case 'EMAIL_OPENED': return 'Email Opened';
            case 'DOWNLOADED': return 'Downloaded PDF';
            default: return type.replace(/_/g, ' ');
        }
    };

    return (
        <div className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
                {/* Views Card */}
                <div className="ent-card p-5">
                    <div className="flex justify-between items-start">
                        <div>
                            <p className="text-[12px] font-medium text-[#64748b]">Total Views</p>
                            <h3 className="text-2xl font-semibold text-[#0f172a] mt-2 tabular-nums">{data.viewCount}</h3>
                        </div>
                        <div className="p-2 bg-[#e8f2ff] rounded-lg">
                            <Eye className="w-5 h-5 text-[#1d4ed8]" />
                        </div>
                    </div>
                    {data.lastViewedAt && (
                        <p className="text-[11.5px] text-[#64748b] mt-3.5 flex items-center tabular-nums">
                            <Clock className="w-3 h-3 mr-1" />
                            Last viewed: {formatDateTime(data.lastViewedAt)}
                        </p>
                    )}
                </div>

                {/* Status Card */}
                <div className="ent-card p-5">
                    <div className="flex justify-between items-start">
                        <div>
                            <p className="text-[12px] font-medium text-[#64748b]">Current Status</p>
                            <h3 className="text-2xl font-semibold text-[#0f172a] mt-2 capitalize">{data.status}</h3>
                        </div>
                        <div className={`p-2 rounded-lg ${data.status === 'accepted' ? 'bg-[#e6f7ee]' :
                                data.status === 'rejected' ? 'bg-[#fdecec]' :
                                    data.status === 'viewed' ? 'bg-[#e8f2ff]' : 'bg-slate-100'
                            }`}>
                            {data.status === 'accepted' ? <CheckCircle className="w-5 h-5 text-[#15803d]" /> :
                                data.status === 'rejected' ? <XCircle className="w-5 h-5 text-[#be123c]" /> :
                                    <Activity className="w-5 h-5 text-[#475569]" />}
                        </div>
                    </div>
                    {data.clientAcceptedAt && (
                        <p className="text-[11.5px] text-[#15803d] mt-3.5 flex items-center tabular-nums">
                            <Calendar className="w-3 h-3 mr-1" />
                            Accepted on {formatDate(data.clientAcceptedAt)}
                        </p>
                    )}
                </div>

                {/* Email Opens */}
                <div className="ent-card p-5">
                    <div className="flex justify-between items-start">
                        <div>
                            <p className="text-[12px] font-medium text-[#64748b]">Email Opens</p>
                            <h3 className="text-2xl font-semibold text-[#0f172a] mt-2 tabular-nums">{data.emailOpens}</h3>
                        </div>
                        <div className="p-2 bg-[#f1ebff] rounded-lg">
                            <Mail className="w-5 h-5 text-[#6d28d9]" />
                        </div>
                    </div>
                    {data.lastEmailOpenedAt ? (
                        <p className="text-[11.5px] text-[#64748b] mt-3.5 flex items-center tabular-nums">
                            <Clock className="w-3 h-3 mr-1" />
                            Last opened: {formatDateTime(data.lastEmailOpenedAt)}
                        </p>
                    ) : (
                        <p className="text-[11.5px] text-[#64748b] mt-3.5">No email tracking data</p>
                    )}
                </div>

                {/* Engagement Score */}
                <div className="ent-card p-5">
                    <div className="flex justify-between items-start">
                        <div>
                            <p className="text-[12px] font-medium text-[#64748b]">Engagement</p>
                            <h3 className="text-2xl font-semibold text-[#0f172a] mt-2">
                                {data.viewCount > 0 ? 'High' : (data.emailOpens > 0 ? 'Medium' : 'Low')}
                            </h3>
                        </div>
                        <div className="p-2 bg-[#fff2e5] rounded-lg">
                            <Activity className="w-5 h-5 text-[#c2410c]" />
                        </div>
                    </div>
                    <p className="text-[11.5px] text-[#64748b] mt-3.5">
                        Based on views &amp; interactions
                    </p>
                </div>
            </div>

            {/* Activity Log */}
            <div className="ent-card overflow-hidden">
                <div className="px-5 py-4 border-b border-slate-900/[0.06]">
                    <h3 className="text-[14px] font-semibold text-[#0f172a]">Activity Log</h3>
                </div>
                <div className="divide-y divide-slate-900/[0.06] max-h-96 overflow-y-auto">
                    {data.activities.length === 0 ? (
                        <div className="p-8 text-center text-sm text-[#64748b]">
                            No activity recorded yet.
                        </div>
                    ) : (
                        data.activities.map((activity) => (
                            <div key={activity.id} className="p-4 hover:bg-white/70 transition-colors">
                                <div className="flex items-center justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="p-2 bg-white border border-slate-900/[0.08] rounded-lg shrink-0">
                                            {getActivityIcon(activity.type)}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-[13px] font-semibold text-[#0f172a]">
                                                {getActivityTypeLabel(activity.type)}
                                            </p>
                                            <div className="flex flex-wrap items-center gap-3 mt-1">
                                                {activity.deviceType && (
                                                    <span className="inline-flex items-center text-[11.5px] text-[#64748b]">
                                                        {activity.deviceType === 'Mobile' ? <Smartphone className="w-3 h-3 mr-1" /> : <Monitor className="w-3 h-3 mr-1" />}
                                                        {activity.deviceType}
                                                    </span>
                                                )}
                                                {activity.ipAddress && (
                                                    <span className="inline-flex items-center text-[11.5px] text-[#64748b] font-mono">
                                                        <Globe className="w-3 h-3 mr-1" />
                                                        {activity.ipAddress === '::1' ? 'Localhost' : activity.ipAddress}
                                                    </span>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                    <div className="text-[12px] text-[#64748b] tabular-nums shrink-0">
                                        {formatDateTime(activity.createdAt)}
                                    </div>
                                </div>
                            </div>
                        ))
                    )}
                </div>
            </div>
        </div>
    );
}
