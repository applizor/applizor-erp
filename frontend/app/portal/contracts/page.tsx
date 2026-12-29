'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { FileSignature, Download, Eye, CheckCircle, Clock, Search, ShieldAlert } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useIsMainClient } from '@/lib/portal-access';
import { useTheme } from '@/context/ThemeContext';
import { formatDate } from '@/lib/format';

export default function PortalContracts() {
    const isMain = useIsMainClient();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const toast = useToast();

    const [contracts, setContracts] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [searchTerm, setSearchTerm] = useState('');

    const fetchContracts = useCallback(async () => {
        if (!isMain) return;
        setLoading(true);
        setLoadError('');
        try {
            const res = await api.get('/portal/contracts');
            setContracts(Array.isArray(res.data) ? res.data : []);
        } catch (err: any) {
            setLoadError(err?.response?.data?.error || 'Failed to load contracts');
        } finally {
            setLoading(false);
        }
    }, [isMain]);

    useEffect(() => {
        fetchContracts();
    }, [fetchContracts]);

    const handleDownloadPdf = async (id: string, title: string) => {
        try {
            const response = await api.get(`/portal/contracts/${id}/pdf?useLetterhead=true`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            const safeTitle = (title || 'contract').replace(/[^a-zA-Z0-9-_]+/g, '-');
            link.setAttribute('download', `Contract-${safeTitle}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            toast.success('Contract PDF downloaded');
        } catch {
            toast.error('Failed to download PDF');
        }
    };

    if (!isMain) {
        return (
            <div className="ent-card p-10 text-center space-y-3 max-w-lg mx-auto my-8">
                <ShieldAlert className="mx-auto text-amber-500" size={32} />
                <h2 className="text-base font-semibold text-slate-900">Billing Access Restricted</h2>
                <p className="text-sm text-slate-600">Contracts are available only to the primary client administrator.</p>
                <Link href="/portal/dashboard" className="btn-secondary inline-flex px-4 py-2 text-xs">Back to Dashboard</Link>
            </div>
        );
    }

    const filteredContracts = contracts.filter(c =>
        (c.title || '').toLowerCase().includes(searchTerm.toLowerCase())
    );

    const getStatusBadge = (status?: string | null, signedAt?: any) => {
        if (signedAt) {
            return (
                <span className="ent-badge ent-badge-success inline-flex items-center gap-1">
                    <CheckCircle size={11} /> Signed
                </span>
            );
        }
        if (status === 'sent') {
            return (
                <span className="ent-badge ent-badge-warning inline-flex items-center gap-1">
                    <Clock size={11} /> Awaiting Signature
                </span>
            );
        }
        return <span className="ent-badge ent-badge-neutral capitalize">{status || 'Pending'}</span>;
    };

    return (
        <div className={`animate-fade-in space-y-5${isGlass ? ' portal-page' : ''}`}>
            <PageHeader
                title="My Contracts"
                subtitle="View and sign legal agreements and contracts."
                icon={FileSignature}
            />

            {!loadError && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <MicroBentoCard
                        label="Total contracts"
                        value={loading ? '—' : contracts.length}
                        sublabel="Shared legal agreements"
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Signed"
                        value={loading ? '—' : contracts.filter((c) => Boolean(c.signedAt)).length}
                        sublabel="Executed agreements"
                        badgeTone="success"
                        badge={
                            contracts.length > 0
                                ? `${Math.round(
                                      (contracts.filter((c) => Boolean(c.signedAt)).length / contracts.length) * 100
                                  )}%`
                                : '0%'
                        }
                        visual="ring"
                        progress={
                            contracts.length > 0
                                ? (contracts.filter((c) => Boolean(c.signedAt)).length / contracts.length) * 100
                                : 0
                        }
                    />
                    <MicroBentoCard
                        label="Awaiting signature"
                        value={
                            loading
                                ? '—'
                                : contracts.filter((c) => !c.signedAt && c.status === 'sent').length
                        }
                        sublabel="Pending review & sign"
                        badge="Action"
                        badgeTone="warning"
                    />
                    <MicroBentoCard
                        label="In preparation"
                        value={
                            loading
                                ? '—'
                                : contracts.filter((c) => !c.signedAt && c.status !== 'sent').length
                        }
                        sublabel="Draft or queued"
                        badge="Status"
                        badgeTone="neutral"
                    />
                </div>
            )}

            <div className="ent-card p-3 sm:p-4">
                <div className="relative w-full max-w-md">
                    <label htmlFor="contracts-search" className="sr-only">Search contracts</label>
                    <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={15} />
                    <input
                        id="contracts-search"
                        type="text"
                        placeholder="Search contracts..."
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                        className="ent-input pl-9 w-full"
                    />
                </div>
            </div>

            {loadError ? (
                <ErrorState message={loadError} onRetry={fetchContracts} />
            ) : (
                <div className="ent-card overflow-hidden">
                    {loading ? (
                        <div className="py-16 flex justify-center"><LoadingSpinner /></div>
                    ) : filteredContracts.length === 0 ? (
                        <div className="p-6">
                            <EmptyState icon={FileSignature} title="No contracts found" description="Agreements shared for review or signature will appear here." />
                        </div>
                    ) : (
                        <div className="divide-y divide-slate-100">
                            {filteredContracts.map((contract) => (
                                <div key={contract.id} className="p-4 sm:p-5 hover:bg-slate-50/50 transition-colors">
                                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                        <div className="flex items-start gap-3 min-w-0 flex-1">
                                            <div className="p-2.5 bg-primary-50 rounded-lg text-primary-600 shrink-0">
                                                <FileSignature size={18} />
                                            </div>
                                            <div className="min-w-0 flex-1">
                                                <h3 className="text-sm font-semibold text-slate-900 break-words">
                                                    {contract.title || 'Untitled Contract'}
                                                </h3>
                                                <p className="text-xs text-slate-500 mt-0.5">
                                                    Created {formatDate(contract.createdAt)}
                                                </p>
                                                <div className="flex flex-wrap items-center gap-2 mt-2">
                                                    {getStatusBadge(contract.status, contract.signedAt)}
                                                    {contract.signedAt && (
                                                        <span className="text-xs text-slate-500">
                                                            Signed on {formatDate(contract.signedAt)}
                                                        </span>
                                                    )}
                                                </div>
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0">
                                            <button
                                                type="button"
                                                onClick={() => handleDownloadPdf(contract.id, contract.title)}
                                                className="ent-button-secondary px-2.5 py-1.5 text-xs inline-flex items-center gap-1"
                                                aria-label={`Download ${contract.title || 'contract'} PDF`}
                                            >
                                                <Download size={14} /> <span className="sm:hidden">PDF</span>
                                            </button>
                                            <Link
                                                href={`/portal/contracts/${contract.id}`}
                                                className="btn-primary flex-1 sm:flex-none px-3.5 py-1.5 text-xs inline-flex items-center justify-center gap-1.5"
                                            >
                                                <Eye size={13} />
                                                {contract.signedAt ? 'View' : 'Review & Sign'}
                                            </Link>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
