'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Pagination } from '@/components/ui/Pagination';
import { useToast } from '@/hooks/useToast';
import { useIsMainClient } from '@/lib/portal-access';
import { useTheme } from '@/context/ThemeContext';
import { FileText, Download, Filter, Search, ArrowRight, ShieldAlert } from 'lucide-react';
import { formatCurrency, formatDate } from '@/lib/format';

const PAGE_SIZE = 10;

const quoteBadge = (status: string) => {
    const s = (status || '').toLowerCase();
    if (s === 'accepted') return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (s === 'rejected') return 'bg-rose-50 text-rose-700 border-rose-200';
    if (s === 'expired') return 'bg-slate-100 text-slate-600 border-slate-200';
    return 'bg-amber-50 text-amber-700 border-amber-200';
};

export default function PortalQuotations() {
    const isMain = useIsMainClient();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const toast = useToast();

    const [quotations, setQuotations] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [page, setPage] = useState(1);
    const [stats, setStats] = useState({ total: 0, pages: 1 });
    const [search, setSearch] = useState('');
    const [status, setStatus] = useState('all');
    const [showFilters, setShowFilters] = useState(false);

    const fetchQuotations = useCallback(async () => {
        if (!isMain) return;
        setLoading(true);
        setLoadError('');
        try {
            const params: any = { page, limit: PAGE_SIZE };
            if (search.trim()) params.search = search.trim();
            if (status !== 'all') params.status = status;

            const res = await api.get('/portal/quotations', { params });
            setQuotations(res.data?.quotations || []);
            setStats({ total: res.data?.total || 0, pages: res.data?.pages || 1 });
        } catch (err: any) {
            setLoadError(err?.response?.data?.error || 'Failed to load quotations');
        } finally {
            setLoading(false);
        }
    }, [isMain, search, status, page]);

    useEffect(() => {
        setPage(1);
    }, [search, status]);

    useEffect(() => {
        const timer = setTimeout(() => { fetchQuotations(); }, 300);
        return () => clearTimeout(timer);
    }, [fetchQuotations]);

    const handleDownloadPdf = async (id: string, number: string) => {
        try {
            const response = await api.get(`/portal/quotations/${id}/pdf`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `Quotation-${number}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch {
            toast.error('Failed to download quotation PDF');
        }
    };

    if (!isMain) {
        return (
            <div className="ent-card p-10 text-center space-y-3 max-w-lg mx-auto my-8">
                <ShieldAlert className="mx-auto text-amber-500" size={32} />
                <h2 className="text-base font-semibold text-slate-900">Billing Access Restricted</h2>
                <p className="text-sm text-slate-600">Quotations are available only to the primary client administrator.</p>
                <Link href="/portal/dashboard" className="btn-secondary inline-flex px-4 py-2 text-xs">Back to Dashboard</Link>
            </div>
        );
    }

    return (
        <div className={`animate-fade-in space-y-5${isGlass ? ' portal-page' : ''}`}>
            <PageHeader
                title="My Quotations"
                subtitle="Review and accept estimates and proposals."
                icon={FileText}
                actions={
                    <button
                        type="button"
                        onClick={() => setShowFilters(!showFilters)}
                        className={`ent-button-secondary ${showFilters ? 'border-[#111827]/30 bg-slate-900/[0.04]' : ''}`}
                    >
                        <Filter size={14} className="mr-1.5" /> Filters
                    </button>
                }
            />

            {!loadError && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <MicroBentoCard
                        label="Total quotations"
                        value={loading ? '—' : stats.total}
                        sublabel="Shared estimates & proposals"
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Accepted"
                        value={
                            loading
                                ? '—'
                                : quotations.filter((q) => (q.status || '').toLowerCase() === 'accepted').length
                        }
                        sublabel="On current view"
                        badgeTone="success"
                        badge={
                            quotations.length > 0
                                ? `${Math.round(
                                      (quotations.filter((q) => (q.status || '').toLowerCase() === 'accepted')
                                          .length /
                                          quotations.length) *
                                          100
                                  )}%`
                                : '0%'
                        }
                        visual="ring"
                        progress={
                            quotations.length > 0
                                ? (quotations.filter((q) => (q.status || '').toLowerCase() === 'accepted').length /
                                      quotations.length) *
                                  100
                                : 0
                        }
                    />
                    <MicroBentoCard
                        label="Pending decision"
                        value={
                            loading
                                ? '—'
                                : quotations.filter((q) =>
                                      ['sent', 'pending'].includes((q.status || '').toLowerCase())
                                  ).length
                        }
                        sublabel="Awaiting review"
                        badge="Pending"
                        badgeTone="warning"
                    />
                    <MicroBentoCard
                        label="Quoted value"
                        value={
                            loading
                                ? '—'
                                : formatCurrency(
                                      quotations.reduce((sum, q) => sum + Number(q.total || 0), 0),
                                      quotations[0]?.currency || 'INR'
                                  )
                        }
                        sublabel={
                            new Set(quotations.map((q) => q.currency).filter(Boolean)).size > 1
                                ? 'Mixed currencies'
                                : 'Current page aggregate'
                        }
                        badge="Pipeline"
                        badgeTone="info"
                    />
                </div>
            )}

            {showFilters && (
                <div className="ent-card p-4 grid grid-cols-1 sm:grid-cols-3 gap-3 animate-fade-in-down">
                    <div className="relative sm:col-span-2">
                        <label htmlFor="quote-search" className="sr-only">Search quotation number</label>
                        <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" />
                        <input
                            id="quote-search"
                            type="text"
                            placeholder="Search quotation number..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="ent-input pl-9 w-full"
                        />
                    </div>
                    <div>
                        <CustomSelect
                            searchable={false}
                            ariaLabel="Filter by quotation status"
                            value={status}
                            onChange={setStatus}
                            options={[
                                { label: 'All Statuses', value: 'all' },
                                { label: 'Sent / Pending', value: 'sent' },
                                { label: 'Accepted', value: 'accepted' },
                                { label: 'Rejected', value: 'rejected' },
                                { label: 'Expired', value: 'expired' },
                            ]}
                        />
                    </div>
                </div>
            )}

            {loadError ? (
                <ErrorState message={loadError} onRetry={fetchQuotations} />
            ) : (
                <div className="ent-card overflow-hidden">
                    {loading ? (
                        <div className="py-16 flex justify-center"><LoadingSpinner /></div>
                    ) : quotations.length === 0 ? (
                        <div className="p-6">
                            <EmptyState icon={FileText} title="No quotations found" description="Estimates and proposals shared with you will appear here." />
                        </div>
                    ) : (
                        <>
                            <div className="hidden md:block overflow-x-auto">
                                <table className="ent-table w-full">
                                    <thead>
                                        <tr>
                                            <th>Ref Number</th>
                                            <th>Date</th>
                                            <th>Status</th>
                                            <th className="text-right">Total</th>
                                            <th className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {quotations.map((quote) => (
                                            <tr key={quote.id} className="hover:bg-slate-50/60 transition-colors">
                                                <td>
                                                    <Link href={`/portal/quotations/${quote.id}`} className="text-sm font-semibold text-primary-700 font-mono hover:underline">
                                                        {quote.quotationNumber}
                                                    </Link>
                                                </td>
                                                <td className="text-xs text-slate-600">{formatDate(quote.quotationDate)}</td>
                                                <td>
                                                    <span className={`px-2 py-0.5 text-[11px] font-medium capitalize rounded-md border ${quoteBadge(quote.status)}`}>
                                                        {quote.status}
                                                    </span>
                                                </td>
                                                <td className="text-right text-sm font-semibold text-slate-900 tabular-nums">
                                                    {formatCurrency(quote.total, quote.currency || 'INR')}
                                                </td>
                                                <td className="text-right">
                                                    <div className="flex items-center justify-end gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDownloadPdf(quote.id, quote.quotationNumber)}
                                                            className="p-1.5 text-slate-500 hover:text-primary-600 rounded-md hover:bg-slate-100"
                                                            aria-label={`Download quotation ${quote.quotationNumber}`}
                                                        >
                                                            <Download size={15} />
                                                        </button>
                                                        <Link href={`/portal/quotations/${quote.id}`} className="btn-secondary px-3 py-1 text-xs inline-flex items-center gap-1">
                                                            View <ArrowRight size={13} />
                                                        </Link>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            <ul className="md:hidden divide-y divide-slate-100">
                                {quotations.map((quote) => (
                                    <li key={quote.id} className="p-4 space-y-2.5">
                                        <div className="flex items-start justify-between gap-2">
                                            <Link href={`/portal/quotations/${quote.id}`} className="text-sm font-semibold text-primary-700 font-mono truncate">
                                                {quote.quotationNumber}
                                            </Link>
                                            <span className={`px-2 py-0.5 text-[11px] font-medium capitalize rounded-md border shrink-0 ${quoteBadge(quote.status)}`}>
                                                {quote.status}
                                            </span>
                                        </div>
                                        <div className="flex items-center justify-between text-xs text-slate-500">
                                            <span>{formatDate(quote.quotationDate)}</span>
                                            <span className="text-sm font-semibold text-slate-900 tabular-nums">
                                                {formatCurrency(quote.total, quote.currency || 'INR')}
                                            </span>
                                        </div>
                                        <div className="flex gap-2 pt-1">
                                            <Link href={`/portal/quotations/${quote.id}`} className="btn-primary flex-1 py-1.5 text-xs text-center">View</Link>
                                            <button
                                                type="button"
                                                onClick={() => handleDownloadPdf(quote.id, quote.quotationNumber)}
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
