'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Pagination } from '@/components/ui/Pagination';
import { useToast } from '@/hooks/useToast';
import { useIsMainClient } from '@/lib/portal-access';
import { useTheme } from '@/context/ThemeContext';
import { FileText, Download, Filter, Search, ShieldAlert } from 'lucide-react';
import { formatCurrency, formatDate } from '@/lib/format';

const PAGE_SIZE = 10;

const invoiceStatusBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s === 'paid') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (s === 'overdue') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (s === 'partial') return 'bg-sky-50 text-sky-700 border-sky-200';
    if (s === 'sent' || s === 'pending') return 'bg-amber-50 text-amber-700 border-amber-200';
    return 'bg-slate-100 text-slate-600 border-slate-200';
};

export default function PortalInvoices() {
    const isMain = useIsMainClient();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const toast = useToast();

    const [invoices, setInvoices] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [page, setPage] = useState(1);
    const [stats, setStats] = useState({ total: 0, pages: 1 });
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('all');
    const [dateRange, setDateRange] = useState({ start: '', end: '' });
    const [showFilters, setShowFilters] = useState(false);

    const fetchInvoices = useCallback(async () => {
        if (!isMain) return;
        setLoading(true);
        setLoadError('');
        try {
            const params: any = { page, limit: PAGE_SIZE };
            if (search.trim()) params.search = search.trim();
            if (status !== 'all') params.status = status;
            if (dateRange.start) params.startDate = dateRange.start;
            if (dateRange.end) params.endDate = dateRange.end;

            const res = await api.get('/portal/invoices', { params });
            setInvoices(res.data?.invoices || []);
            setStats({ total: res.data?.total || 0, pages: res.data?.pages || 1 });
        } catch (err: any) {
            setLoadError(err?.response?.data?.error || 'Failed to load invoices');
        } finally {
            setLoading(false);
        }
    }, [isMain, search, status, dateRange, page]);

    useEffect(() => {
        setPage(1);
    }, [search, status, dateRange]);

    useEffect(() => {
        const timer = setTimeout(() => { fetchInvoices(); }, 300);
        return () => clearTimeout(timer);
    }, [fetchInvoices]);

    const handleExport = async () => {
        try {
            const params: any = {};
            if (search.trim()) params.search = search.trim();
            if (status !== 'all') params.status = status;
            if (dateRange.start) params.startDate = dateRange.start;
            if (dateRange.end) params.endDate = dateRange.end;

            const response = await api.get('/portal/invoices/export', { params, responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `invoices_export_${new Date().toISOString().split('T')[0]}.csv`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch {
            toast.error('Failed to export invoices CSV');
        }
    };

    const handleDownloadPdf = async (id: string, invoiceNumber: string) => {
        try {
            const response = await api.get(`/portal/invoices/${id}/pdf`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `Invoice-${invoiceNumber}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch {
            toast.error('Failed to download invoice PDF');
        }
    };

    if (!isMain) {
        return (
            <div className="ent-card p-10 text-center space-y-3 max-w-lg mx-auto my-8">
                <ShieldAlert className="mx-auto text-amber-500" size={32} />
                <h2 className="text-base font-semibold text-slate-900">Billing Access Restricted</h2>
                <p className="text-sm text-slate-600">Invoices are available only to the primary client administrator.</p>
                <Link href="/portal/dashboard" className="btn-secondary inline-flex px-4 py-2 text-xs">Back to Dashboard</Link>
            </div>
        );
    }

    return (
        <div className={`animate-fade-in space-y-5${isGlass ? ' portal-page' : ''}`}>
            <PageHeader
                title="My Invoices"
                subtitle="Track and manage your invoices and payment history."
                icon={FileText}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={() => setShowFilters(!showFilters)}
                            className={`ent-button-secondary inline-flex items-center whitespace-nowrap ${showFilters ? 'ring-2 ring-primary-500/40' : ''}`}
                        >
                            <Filter size={14} className="mr-1.5" /> Filters
                        </button>
                        <button type="button" onClick={handleExport} className="ent-button-secondary inline-flex items-center whitespace-nowrap">
                            <Download size={14} className="mr-1.5" /> Export CSV
                        </button>
                    </div>
                }
            />

            {showFilters && (
                <div className="ent-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 animate-fade-in-down">
                    <div className="relative">
                        <label htmlFor="inv-search" className="sr-only">Search invoice number</label>
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            id="inv-search"
                            type="text"
                            placeholder="Search invoice number..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="ent-input pl-9 w-full"
                        />
                    </div>
                    <div>
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Filter by invoice status"
                            value={status}
                            onChange={setStatus}
                            options={[
                                { label: 'All Statuses', value: 'all' },
                                { label: 'Paid', value: 'paid' },
                                { label: 'Unpaid / Sent', value: 'sent' },
                                { label: 'Partially Paid', value: 'partial' },
                                { label: 'Overdue', value: 'overdue' },
                                { label: 'Cancelled', value: 'cancelled' },
                            ]}
                        />
                    </div>
                    <div>
                        <label htmlFor="inv-start" className="sr-only">Start date</label>
                        <input
                            id="inv-start"
                            type="date"
                            aria-label="Start date"
                            value={dateRange.start}
                            onChange={(e) => setDateRange({ ...dateRange, start: e.target.value })}
                            className="ent-input w-full"
                        />
                    </div>
                    <div>
                        <label htmlFor="inv-end" className="sr-only">End date</label>
                        <input
                            id="inv-end"
                            type="date"
                            aria-label="End date"
                            value={dateRange.end}
                            onChange={(e) => setDateRange({ ...dateRange, end: e.target.value })}
                            className="ent-input w-full"
                        />
                    </div>
                </div>
            )}

            {loadError ? (
                <ErrorState message={loadError} onRetry={fetchInvoices} />
            ) : (
                <div className="ent-card overflow-hidden">
                    {loading ? (
                        <div className="py-16 flex justify-center"><LoadingSpinner /></div>
                    ) : invoices.length === 0 ? (
                        <div className="p-6">
                            <EmptyState icon={FileText} title="No invoices found" description="Invoices issued to your account will appear here." />
                        </div>
                    ) : (
                        <>
                            {/* Desktop table */}
                            <div className="hidden md:block overflow-x-auto">
                                <table className="ent-table w-full">
                                    <thead>
                                        <tr>
                                            <th>Document Ref</th>
                                            <th>Issue Date</th>
                                            <th>Status</th>
                                            <th className="text-right">Amount</th>
                                            <th className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {invoices.map((inv) => (
                                            <tr key={inv.id} className="hover:bg-slate-50/60 transition-colors">
                                                <td>
                                                    <div className="flex items-center gap-2.5">
                                                        <div className="p-2 bg-primary-50 rounded-lg text-primary-600 shrink-0">
                                                            <FileText size={15} />
                                                        </div>
                                                        <Link href={`/portal/invoices/${inv.id}`} className="text-sm font-semibold text-primary-700 font-mono hover:underline">
                                                            {inv.invoiceNumber}
                                                        </Link>
                                                    </div>
                                                </td>
                                                <td className="text-xs text-slate-600">{formatDate(inv.invoiceDate)}</td>
                                                <td>
                                                    <span className={`px-2 py-0.5 inline-flex text-[11px] font-medium capitalize rounded-md border ${invoiceStatusBadge(inv.status)}`}>
                                                        {inv.status}
                                                    </span>
                                                </td>
                                                <td className="text-right text-sm font-semibold text-slate-900 tabular-nums">
                                                    {formatCurrency(inv.total, inv.currency || 'INR')}
                                                </td>
                                                <td className="text-right">
                                                    <div className="flex items-center justify-end gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDownloadPdf(inv.id, inv.invoiceNumber)}
                                                            className="p-1.5 text-slate-500 hover:text-primary-600 rounded-md hover:bg-slate-100"
                                                            aria-label={`Download invoice ${inv.invoiceNumber}`}
                                                            title="Download PDF"
                                                        >
                                                            <Download size={15} />
                                                        </button>
                                                        <Link href={`/portal/invoices/${inv.id}`} className="btn-secondary px-3 py-1 text-xs">
                                                            View
                                                        </Link>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile cards (320px+) */}
                            <ul className="md:hidden divide-y divide-slate-100">
                                {invoices.map((inv) => (
                                    <li key={inv.id} className="p-4 space-y-2.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <Link href={`/portal/invoices/${inv.id}`} className="text-sm font-semibold text-primary-700 font-mono hover:underline truncate">
                                                {inv.invoiceNumber}
                                            </Link>
                                            <span className={`px-2 py-0.5 text-[11px] font-medium capitalize rounded-md border shrink-0 ${invoiceStatusBadge(inv.status)}`}>
                                                {inv.status}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between text-xs text-slate-500">
                                            <span>{formatDate(inv.invoiceDate)}</span>
                                            <span className="text-sm font-semibold text-slate-900 tabular-nums">
                                                {formatCurrency(inv.total, inv.currency || 'INR')}
                                            </span>
                                        </div>
                                        <div className="flex gap-2 pt-1">
                                            <Link href={`/portal/invoices/${inv.id}`} className="btn-primary flex-1 py-1.5 text-xs text-center">View</Link>
                                            <button
                                                type="button"
                                                onClick={() => handleDownloadPdf(inv.id, inv.invoiceNumber)}
                                                className="btn-secondary px-3 py-1.5 text-xs inline-flex items-center gap-1"
                                            >
                                                <Download size={13} /> PDF
                                            </button>
                                        </div>
                                    </li>
                                ))}
                            </ul>

                            {stats.pages > 1 && (
                                <Pagination page={page} pageSize={PAGE_SIZE} total={stats.total} onPageChange={setPage} />
                            )}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
