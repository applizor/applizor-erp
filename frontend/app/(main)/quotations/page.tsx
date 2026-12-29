'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Search, Plus, Eye, Trash2, FileText, Download, Briefcase } from 'lucide-react';
import api from '@/lib/api';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { useCurrency } from '@/context/CurrencyContext';
import { quotationsApi } from '@/lib/api/quotations';
import { PermissionGuard } from '@/components/PermissionGuard';
import { QuotationListSkeleton } from '@/components/quotations/QuotationListSkeleton';
import { QuotationEmptyState } from '@/components/quotations/QuotationEmptyState';
import { QuotationFilterBar } from '@/components/quotations/QuotationFilterBar';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { formatDate, formatDateTime } from '@/lib/format';

export default function QuotationsPage() {
    const router = useRouter();
    const toast = useToast();
    const { can } = usePermission();
    const { formatCurrency } = useCurrency();

    const [quotations, setQuotations] = useState<any[]>([]);
    const [clients, setClients] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [search, setSearch] = useState('');
    const [filters, setFilters] = useState({ status: '', clientId: '' });
    const [deleteDialog, setDeleteDialog] = useState<{ isOpen: boolean; quotationId: string | null; quotationNumber: string }>({
        isOpen: false,
        quotationId: null,
        quotationNumber: ''
    });
    const [deleting, setDeleting] = useState(false);

    useEffect(() => {
        loadClients();
    }, []);

    useEffect(() => {
        const timeoutId = setTimeout(() => {
            loadQuotations();
        }, 300);
        return () => clearTimeout(timeoutId);
    }, [search, filters]);

    const loadClients = async () => {
        try {
            const response = await api.get('/clients');
            setClients(response.data.clients || []);
        } catch (error) {
            console.error('Failed to load clients');
        }
    };

    const loadQuotations = async () => {
        try {
            setLoading(true);
            const params: any = { search };
            if (filters.status) params.status = filters.status;
            if (filters.clientId) params.clientId = filters.clientId;

            const data = await quotationsApi.getAll(params);
            setQuotations(data.quotations || []);
        } catch (error) {
            console.error('Failed to load quotations', error);
            toast.error('Failed to load quotations');
        } finally {
            setLoading(false);
        }
    };

    const handleFilterChange = (key: string, value: string) => {
        setFilters(prev => ({ ...prev, [key]: value }));
    };

    const handleClearFilters = () => {
        setFilters({ status: '', clientId: '' });
    };

    const handleDeleteClick = (quotation: any) => {
        setDeleteDialog({
            isOpen: true,
            quotationId: quotation.id,
            quotationNumber: quotation.quotationNumber
        });
    };

    const handleDeleteConfirm = async () => {
        if (!deleteDialog.quotationId) return;

        setDeleting(true);
        try {
            await quotationsApi.delete(deleteDialog.quotationId);
            toast.success('Quotation deleted successfully');
            setDeleteDialog({ isOpen: false, quotationId: null, quotationNumber: '' });
            loadQuotations();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete quotation');
        } finally {
            setDeleting(false);
        }
    };

    const getStatusBadge = (status: string) => {
        const styles: Record<string, string> = {
            draft: 'ent-badge-neutral',
            sent: 'ent-badge-info',
            accepted: 'ent-badge-success',
            rejected: 'ent-badge-danger',
            expired: 'ent-badge-warning'
        };
        return `ent-badge capitalize ${styles[status] || 'ent-badge-neutral'}`;
    };

    const totalValue = quotations.reduce((sum, q) => sum + (Number(q.total) || 0), 0);
    const acceptedCount = quotations.filter((q) => q.status === 'accepted').length;
    const totalViews = quotations.reduce((sum, q) => sum + (Number(q.viewCount) || 0), 0);
    const acceptPct = quotations.length > 0 ? Math.round((acceptedCount / quotations.length) * 100) : 0;

    return (
        <div className="animate-fade-in pb-20 space-y-5">
            <PageHeader
                title="Quotations"
                subtitle="Create, track, and manage commercial proposals and client quotes"
                icon={Briefcase}
                actions={
                    <PermissionGuard module="Lead" action="create">
                        <Link
                            href="/quotations/create"
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> New quotation
                        </Link>
                    </PermissionGuard>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total quotations"
                    value={quotations.length}
                    sublabel={`${clients.length} client accounts`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Pipeline value"
                    value={formatCurrency(totalValue)}
                    sublabel="Total quoted proposals"
                    highlight
                />
                <MicroBentoCard
                    label="Accepted"
                    value={acceptedCount}
                    sublabel={`${acceptPct}% conversion rate`}
                    visual="ring"
                    progress={acceptPct}
                />
                <MicroBentoCard
                    label="Client views"
                    value={totalViews}
                    sublabel="Cumulative portal views"
                />
            </div>

            {/* Search & Filters */}
            <div className="space-y-4">
                <div className="ent-card p-2">
                    <div className="relative flex items-center">
                        <Search size={15} className="absolute left-3.5 text-[#64748b]" aria-hidden="true" />
                        <input
                            type="text"
                            placeholder="Search by quotation number or client name..."
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                            className="w-full pl-10 pr-4 py-2 bg-transparent border-none focus:ring-0 text-[#0f172a] text-[13px] font-normal placeholder:text-[#94a3b8] outline-none"
                        />
                    </div>
                </div>

                {/* Filters */}
                <QuotationFilterBar
                    filters={filters}
                    clients={clients}
                    onFilterChange={handleFilterChange}
                    onClearFilters={handleClearFilters}
                />

                {/* Content */}
                <div>
                    {loading ? (
                        <QuotationListSkeleton />
                    ) : quotations.length === 0 ? (
                        <QuotationEmptyState />
                    ) : (
                        <div className="ent-card overflow-hidden">
                            <div className="overflow-x-auto hidden md:block">
                                <table className="ent-table">
                                    <thead>
                                        <tr>
                                            <th className="text-left">Quotation #</th>
                                            <th className="text-left">Client / Lead</th>
                                            <th className="text-left">Issue date</th>
                                            <th className="text-left">Valid until</th>
                                            <th className="text-right">Amount</th>
                                            <th className="text-center">Views</th>
                                            <th className="text-left">Status</th>
                                            <th className="text-right">Actions</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {quotations.map((quotation) => (
                                            <tr key={quotation.id} className="group">
                                                <td className="whitespace-nowrap">
                                                    <Link
                                                        href={`/quotations/${quotation.id}`}
                                                        className="text-[13px] font-semibold text-[#0f172a] hover:text-[#334155] tabular-nums transition-colors"
                                                    >
                                                        {quotation.quotationNumber}
                                                    </Link>
                                                </td>
                                                <td className="whitespace-nowrap">
                                                    <div className="text-[13px] font-medium text-[#0f172a]">
                                                        {quotation.lead?.name || quotation.client?.name || '—'}
                                                    </div>
                                                    <div className="text-[11.5px] text-[#64748b]">
                                                        {quotation.lead ? 'Lead' : 'Client'}
                                                    </div>
                                                </td>
                                                <td className="whitespace-nowrap text-[12.5px] text-[#475569] tabular-nums">
                                                    {formatDate(quotation.quotationDate)}
                                                </td>
                                                <td className="whitespace-nowrap text-[12.5px] text-[#475569] tabular-nums">
                                                    {formatDate(quotation.validUntil)}
                                                </td>
                                                <td className="whitespace-nowrap text-right text-[13px] font-semibold text-[#0f172a] tabular-nums">
                                                    {formatCurrency(quotation.total)}
                                                </td>
                                                <td className="whitespace-nowrap text-center text-[12.5px] text-[#475569]">
                                                    <div className="inline-flex items-center justify-center gap-1.5" title={quotation.lastViewedAt ? `Last viewed: ${formatDateTime(quotation.lastViewedAt)}` : 'Not viewed yet'}>
                                                        <Eye size={13.5} className="text-[#94a3b8] group-hover:text-[#0f172a] transition-colors" aria-hidden="true" />
                                                        <span className="font-medium text-[#334155] tabular-nums">{quotation.viewCount || 0}</span>
                                                    </div>
                                                </td>
                                                <td className="whitespace-nowrap">
                                                    <span className={getStatusBadge(quotation.status)}>
                                                        {quotation.status}
                                                    </span>
                                                </td>
                                                <td className="whitespace-nowrap text-right">
                                                    <div className="flex items-center justify-end gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
                                                        <Link
                                                            href={`/quotations/${quotation.id}`}
                                                            className="w-8 h-8 rounded-lg bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center transition-colors shadow-sm"
                                                            title="View quotation"
                                                            aria-label={`View quotation ${quotation.quotationNumber}`}
                                                        >
                                                            <Eye size={14} aria-hidden="true" />
                                                        </Link>
                                                        <PermissionGuard module="Quotation" action="delete">
                                                            <button
                                                                onClick={() => handleDeleteClick(quotation)}
                                                                className="w-8 h-8 rounded-lg bg-white/90 border border-slate-900/[0.08] text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors shadow-sm"
                                                                title="Delete quotation"
                                                                aria-label={`Delete quotation ${quotation.quotationNumber}`}
                                                            >
                                                                <Trash2 size={14} aria-hidden="true" />
                                                            </button>
                                                        </PermissionGuard>
                                                    </div>
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>

                            {/* Mobile card layout (< md): same data and actions as the table */}
                            <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Quotations">
                                {quotations.map((quotation) => (
                                    <li key={quotation.id} className="p-4 space-y-3">
                                        <div className="flex items-start justify-between gap-3">
                                            <div className="min-w-0">
                                                <Link
                                                    href={`/quotations/${quotation.id}`}
                                                    className="text-[13.5px] font-semibold text-[#0f172a] truncate block tabular-nums"
                                                >
                                                    {quotation.quotationNumber}
                                                </Link>
                                                <p className="text-[12px] text-[#64748b] truncate mt-0.5">
                                                    {quotation.lead?.name || quotation.client?.name || '—'}
                                                    <span className="ml-1.5 text-[11px] text-[#94a3b8]">
                                                        · {quotation.lead ? 'Lead' : 'Client'}
                                                    </span>
                                                </p>
                                            </div>
                                            <span className={`shrink-0 ${getStatusBadge(quotation.status)}`}>
                                                {quotation.status}
                                            </span>
                                        </div>

                                        <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                                            <div>
                                                <dt className="text-[11px] font-medium text-[#64748b]">Issued</dt>
                                                <dd className="text-[12.5px] font-medium text-[#334155] tabular-nums">{formatDate(quotation.quotationDate)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-[11px] font-medium text-[#64748b]">Valid until</dt>
                                                <dd className="text-[12.5px] font-medium text-[#334155] tabular-nums">{formatDate(quotation.validUntil)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-[11px] font-medium text-[#64748b]">Amount</dt>
                                                <dd className="text-[13.5px] font-semibold text-[#0f172a] tabular-nums">{formatCurrency(quotation.total)}</dd>
                                            </div>
                                            <div>
                                                <dt className="text-[11px] font-medium text-[#64748b]">Views</dt>
                                                <dd className="text-[12.5px] font-medium text-[#334155] flex items-center gap-1 tabular-nums">
                                                    <Eye size={12} className="text-[#64748b]" aria-hidden="true" />
                                                    {quotation.viewCount || 0}
                                                </dd>
                                            </div>
                                        </dl>

                                        <div className="flex items-center justify-end gap-2 pt-2 border-t border-slate-900/[0.06]">
                                            <Link
                                                href={`/quotations/${quotation.id}`}
                                                className="btn-secondary py-1.5 px-3 text-[12px]"
                                            >
                                                View
                                            </Link>
                                            <PermissionGuard module="Quotation" action="delete">
                                                <button
                                                    onClick={() => handleDeleteClick(quotation)}
                                                    className="ent-button-danger py-1.5 px-3 text-[12px]"
                                                >
                                                    Delete
                                                </button>
                                            </PermissionGuard>
                                        </div>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    )}

                    {/* Delete Confirmation Dialog */}
                    <ConfirmDialog
                        isOpen={deleteDialog.isOpen}
                        onClose={() => setDeleteDialog({ isOpen: false, quotationId: null, quotationNumber: '' })}
                        onConfirm={handleDeleteConfirm}
                        title="Delete quotation"
                        message={`Are you sure you want to delete quotation "${deleteDialog.quotationNumber}"? This action cannot be undone.`}
                        confirmText="Delete"
                        cancelText="Cancel"
                        type="danger"
                        isLoading={deleting}
                    />
                </div>
            </div>
        </div>
    );
}
