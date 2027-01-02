'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { Plus, Search, FileText, Calendar, Edit, Trash2, Eye, Download, LayoutTemplate } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { formatDate } from '@/lib/format';
import { saveBlobResponse } from '@/lib/download';

export default function ContractsList() {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [contracts, setContracts] = useState<any[]>([]);
    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState('all');

    const stats = {
        total: contracts.length,
        signed: contracts.filter(c => c.status === 'signed').length,
        sent: contracts.filter(c => c.status === 'sent').length,
        expiringSoon: contracts.filter(c => {
            if (!c.validUntil || c.status === 'signed') return false;
            const daysLeft = Math.ceil((new Date(c.validUntil).getTime() - new Date().getTime()) / (1000 * 3600 * 24));
            return daysLeft > 0 && daysLeft <= 30;
        }).length
    };

    const [deleteDialog, setDeleteDialog] = useState<{ isOpen: boolean; id: string | null }>({
        isOpen: false,
        id: null
    });

    useEffect(() => {
        fetchContracts();
    }, []);

    const fetchContracts = async () => {
        try {
            const res = await api.get('/contracts');
            setContracts(res.data);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load contracts');
        } finally {
            setLoading(false);
        }
    };

    const handleDeleteClick = (id: string) => {
        setDeleteDialog({ isOpen: true, id });
    };

    const handleDownloadPdf = async (contract: any) => {
        try {
            const response = await api.get(`/contracts/${contract.id}/pdf`, {
                params: { useLetterhead: true },
                responseType: 'blob'
            });
            saveBlobResponse(response, `Contract-${contract.title}.pdf`);
        } catch (error: any) {
            toast.error(error?.response?.data?.error || 'Failed to download contract PDF');
        }
    };

    const handleConfirmDelete = async () => {
        if (!deleteDialog.id) return;
        try {
            await api.delete(`/contracts/${deleteDialog.id}`);
            toast.success('Contract deleted');
            fetchContracts();
        } catch (error) {
            toast.error('Failed to delete contract');
        } finally {
            setDeleteDialog({ isOpen: false, id: null });
        }
    };

    const getStatusBadge = (status: string) => {
        const styles: Record<string, string> = {
            draft: 'ent-badge ent-badge-neutral',
            sent: 'ent-badge ent-badge-info',
            viewed: 'ent-badge ent-badge-warning',
            signed: 'ent-badge ent-badge-success',
            expired: 'ent-badge ent-badge-danger',
            cancelled: 'ent-badge ent-badge-neutral'
        };
        const label = status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Draft';
        return (
            <span className={styles[status] || styles.draft}>
                <span className="w-1.5 h-1.5 rounded-full bg-current" aria-hidden="true" />
                {label}
            </span>
        );
    };

    const filteredContracts = contracts.filter(c => {
        const matchesSearch =
            c.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
            c.client.name.toLowerCase().includes(searchTerm.toLowerCase());

        if (filterStatus === 'all') return matchesSearch;
        if (filterStatus === 'expiring') {
            if (!c.validUntil || c.status === 'signed') return false;
            const daysLeft = Math.ceil((new Date(c.validUntil).getTime() - new Date().getTime()) / (1000 * 3600 * 24));
            return matchesSearch && daysLeft > 0 && daysLeft <= 30;
        }

        return matchesSearch && c.status === filterStatus;
    });

    if (loading) {
        return (
            <div className="flex justify-center items-center h-96">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    const filterTabs = [
        { key: 'all', label: 'All' },
        { key: 'draft', label: 'Draft' },
        { key: 'sent', label: 'Sent' },
        { key: 'signed', label: 'Signed' },
        { key: 'expired', label: 'Expired' },
        { key: 'expiring', label: 'Expiring soon' },
    ];

    return (
        <div className="space-y-4 animate-fade-in">
            <PageHeader
                title="Contracts"
                subtitle="Manage legal agreements and client signatures"
                icon={FileText}
                actions={
                    <>
                        <Link
                            href="/crm/contracts/templates"
                            className="btn-secondary gap-2 whitespace-nowrap"
                        >
                            <LayoutTemplate size={14} aria-hidden="true" />
                            Templates
                        </Link>
                        <Link
                            href="/crm/contracts/create"
                            className="btn-primary gap-2 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" />
                            Create contract
                        </Link>
                    </>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total contracts"
                    value={stats.total}
                    sublabel={`${filteredContracts.length} matching filter`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Signed & active"
                    value={stats.signed}
                    sublabel={stats.total > 0 ? `${Math.round((stats.signed / stats.total) * 100)}% executed` : '0% executed'}
                    visual="ring"
                    progress={stats.total > 0 ? Math.round((stats.signed / stats.total) * 100) : 0}
                    highlight
                />
                <MicroBentoCard
                    label="Awaiting signature"
                    value={stats.sent}
                    sublabel="Sent to client"
                />
                <MicroBentoCard
                    label="Expiring soon"
                    value={stats.expiringSoon}
                    sublabel="Within next 30 days"
                    badge={stats.expiringSoon > 0 ? 'Renew' : undefined}
                    badgeTone="warning"
                />
            </div>

            <ConfirmDialog
                isOpen={deleteDialog.isOpen}
                onClose={() => setDeleteDialog({ isOpen: false, id: null })}
                onConfirm={handleConfirmDelete}
                title="Delete contract"
                message="Are you sure you want to delete this contract? This action cannot be undone."
                confirmText="Delete contract"
                type="danger"
            />

            {/* Filters */}
            <div className="ent-card p-3 flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
                <div className="relative w-full lg:w-80">
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} aria-hidden="true" />
                    <input
                        type="text"
                        placeholder="Search contracts or clients..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="ent-input pl-9 h-9"
                    />
                </div>
                <div className="ent-seg-tabs overflow-x-auto no-scrollbar max-w-full" role="tablist" aria-label="Contract status filter">
                    {filterTabs.map((tab) => (
                        <button
                            key={tab.key}
                            type="button"
                            role="tab"
                            aria-selected={filterStatus === tab.key}
                            data-active={filterStatus === tab.key}
                            onClick={() => setFilterStatus(tab.key)}
                            className="ent-seg-tab inline-flex items-center gap-1.5"
                        >
                            {tab.label}
                            {tab.key === 'expiring' && stats.expiringSoon > 0 && (
                                <span className="bg-[#fdecec] text-[#be123c] px-1.5 py-0.5 rounded-md text-[10px] font-semibold tabular-nums">
                                    {stats.expiringSoon}
                                </span>
                            )}
                        </button>
                    ))}
                </div>
            </div>

            {/* Table */}
            <div className="ent-card overflow-hidden">
                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th>Contract</th>
                                <th>Client</th>
                                <th>Dates</th>
                                <th>Status</th>
                                <th className="text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredContracts.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="px-6 py-12 text-center text-[#64748b] text-[13px]">
                                        No contracts match your current filters.
                                    </td>
                                </tr>
                            ) : (
                                filteredContracts.map((contract) => (
                                    <tr key={contract.id} className="group">
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                                    <FileText size={15} aria-hidden="true" />
                                                </div>
                                                <div className="min-w-0">
                                                    <Link
                                                        href={`/crm/contracts/${contract.id}`}
                                                        className="font-medium text-[#0f172a] hover:underline block truncate max-w-[260px]"
                                                    >
                                                        {contract.title}
                                                    </Link>
                                                    <p className="text-[11.5px] text-[#64748b] mt-0.5">
                                                        Created by {contract.creator?.firstName || 'Team'}
                                                    </p>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div>
                                                <p className="font-medium text-[#0f172a]">{contract.client.name}</p>
                                                <p className="text-[11.5px] text-[#64748b] mt-0.5">{contract.client.company?.name || 'Individual'}</p>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="flex items-center gap-1.5 text-[12.5px] text-[#334155]">
                                                <Calendar size={12} className="text-[#64748b]" aria-hidden="true" />
                                                {formatDate(contract.createdAt)}
                                            </div>
                                            {contract.validUntil && (
                                                <div className={`mt-1 text-[11px] flex items-center gap-1 ${(() => {
                                                    const days = Math.ceil((new Date(contract.validUntil).getTime() - new Date().getTime()) / (1000 * 3600 * 24));
                                                    if (days <= 0) return 'text-[#be123c] font-medium';
                                                    if (days <= 30) return 'text-[#c2410c] font-medium';
                                                    return 'text-[#64748b]';
                                                })()}`}>
                                                    Expires {formatDate(contract.validUntil)}
                                                </div>
                                            )}
                                        </td>
                                        <td>
                                            {getStatusBadge(contract.status)}
                                        </td>
                                        <td className="text-right">
                                            <div className="flex items-center justify-end gap-1">
                                                {contract.status === 'signed' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDownloadPdf(contract)}
                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#1d4ed8] hover:bg-[#e8f2ff] transition-colors"
                                                        title="Download signed PDF"
                                                        aria-label={`Download signed PDF for ${contract.title}`}
                                                    >
                                                        <Download size={14} aria-hidden="true" />
                                                    </button>
                                                )}
                                                <Link
                                                    href={`/crm/contracts/${contract.id}`}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#0f172a] hover:bg-slate-900/[0.06] transition-colors"
                                                    title="View contract"
                                                    aria-label={`View ${contract.title}`}
                                                >
                                                    <Eye size={14} aria-hidden="true" />
                                                </Link>
                                                {contract.status === 'draft' && (
                                                    <Link
                                                        href={`/crm/contracts/${contract.id}/edit`}
                                                        className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#c2410c] hover:bg-[#fff2e5] transition-colors"
                                                        title="Edit contract"
                                                        aria-label={`Edit ${contract.title}`}
                                                    >
                                                        <Edit size={14} aria-hidden="true" />
                                                    </Link>
                                                )}
                                                <button
                                                    type="button"
                                                    onClick={() => handleDeleteClick(contract.id)}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                    title="Delete contract"
                                                    aria-label={`Delete ${contract.title}`}
                                                >
                                                    <Trash2 size={14} aria-hidden="true" />
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
