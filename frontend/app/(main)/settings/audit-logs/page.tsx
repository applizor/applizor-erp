'use client';

import { useState, useEffect } from 'react';
import {
    History,
    User,
    Globe,
    Monitor
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import api from '@/lib/api';
import { formatDate, formatTime } from '@/lib/format';
import { Pagination } from '@/components/ui/Pagination';

export default function AuditLogsPage() {
    const [logs, setLogs] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [pagination, setPagination] = useState({ page: 1, limit: 20, total: 0, pages: 1 });

    useEffect(() => {
        fetchLogs(pagination.page);
    }, [pagination.page]);

    const fetchLogs = async (page: number) => {
        setLoading(true);
        try {
            const res = await api.get('/audit-logs', {
                params: { page, limit: pagination.limit }
            });
            const data = res.data;
            setLogs(data.logs);
            setPagination(data.pagination);
        } catch (error) {
            console.error('Failed to fetch audit logs');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="animate-fade-in pb-12">
            <div className="max-w-7xl mx-auto space-y-5">
                <PageHeader
                    title="Audit logs"
                    subtitle={
                        pagination.total > 0
                            ? `Administrative actions and security events · ${pagination.total} events`
                            : 'Administrative actions and security events'
                    }
                    icon={History}
                />

                <div className="ent-card overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-900/[0.06] flex items-center justify-between bg-slate-50/60">
                        <h3 className="text-[14px] font-semibold text-[#0f172a]">Activity stream</h3>
                        <div className="flex items-center gap-2">
                            <span className="text-[12px] font-medium text-[#64748b]">Live feed</span>
                            <div className="h-2 w-2 rounded-full bg-[#16a34a] live-pulse-dot" />
                        </div>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">User</th>
                                    <th className="text-left">Action</th>
                                    <th className="text-left">Module</th>
                                    <th className="text-left">Details</th>
                                    <th className="text-left">IP address</th>
                                    <th className="text-right">Timestamp</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <tr>
                                        <td colSpan={6} className="px-6 py-12 text-center text-[#64748b] text-[13px]">Loading audit logs…</td>
                                    </tr>
                                ) : logs.length === 0 ? (
                                    <tr>
                                        <td colSpan={6} className="px-6 py-12 text-center">
                                            <div className="flex flex-col items-center">
                                                <div className="w-11 h-11 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-2.5">
                                                    <History size={18} />
                                                </div>
                                                <p className="text-[13px] font-medium text-[#64748b]">No audit events recorded</p>
                                            </div>
                                        </td>
                                    </tr>
                                ) : (
                                    logs.map((log) => (
                                        <tr key={log.id} className="group">
                                            <td className="whitespace-nowrap">
                                                <div className="flex items-center gap-3">
                                                    <div className="w-8 h-8 rounded-full bg-[#eef2f6] text-[#111827] flex items-center justify-center shrink-0">
                                                        <User size={14} />
                                                    </div>
                                                    <div>
                                                        <div className="text-[13px] font-semibold text-[#0f172a]">
                                                            {log.user ? `${log.user.firstName} ${log.user.lastName}` : 'System'}
                                                        </div>
                                                        <div className="text-[11.5px] text-[#64748b]">
                                                            {log.user?.email || '—'}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <span className={`ent-badge ${log.action === 'LOGIN'
                                                    ? 'ent-badge-success'
                                                    : log.action.includes('DELETE')
                                                        ? 'ent-badge-danger'
                                                        : 'ent-badge-info'
                                                    }`}>
                                                    {log.action}
                                                </span>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-[#334155]">
                                                    <Globe size={12} className="text-[#64748b]" />
                                                    {log.module}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[12.5px] text-[#475569] max-w-xs truncate">
                                                    {log.details || '—'}
                                                </div>
                                            </td>
                                            <td className="whitespace-nowrap">
                                                <div className="flex items-center gap-1.5 text-[12px] text-[#64748b] font-mono">
                                                    <Monitor size={12} />
                                                    {log.ipAddress || '0.0.0.0'}
                                                </div>
                                            </td>
                                            <td className="text-right whitespace-nowrap">
                                                <div className="text-[12.5px] font-medium text-[#0f172a] tabular-nums">
                                                    {formatDate(log.createdAt)}
                                                </div>
                                                <div className="text-[11.5px] text-[#64748b] tabular-nums">
                                                    {formatTime(log.createdAt, { hour: '2-digit', minute: '2-digit' })}
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    {/* Pagination - Redesigned for High Density */}
                    <Pagination
                        page={pagination.page}
                        pageSize={pagination.limit}
                        total={pagination.total}
                        onPageChange={(nextPage) => setPagination({ ...pagination, page: nextPage })}
                    />
                </div>
            </div>
        </div>
    );
}
