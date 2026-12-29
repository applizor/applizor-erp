'use client';

import { useState, useEffect } from 'react';
import { ErrorState } from '@/components/ui/ErrorState';
import { useToast } from '@/hooks/useToast';
import api from '@/lib/api';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { Check, X, Eye, FileText, Search, Loader2 } from 'lucide-react';
import { useCurrency } from '@/context/CurrencyContext';
import { useFiscalYear } from '@/hooks/useFiscalYear';

export default function TaxReviewDashboard() {
    const { formatCurrency } = useCurrency();
    const { fiscalYear } = useFiscalYear();
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [declarations, setDeclarations] = useState<any[]>([]);
    const [search, setSearch] = useState('');
    const [actionLoading, setActionLoading] = useState<string | null>(null);

    useEffect(() => {
        loadPending();
    }, []);

    const loadPending = async () => {
        try {
            setLoading(true);
            setLoadError('');
            const res = await api.get('/payroll/declarations/pending');
            setDeclarations(res.data);
        } catch (error: any) {
            setLoadError(error?.response?.data?.error || 'Failed to load pending reviews');
        } finally {
            setLoading(false);
        }
    };

    const handleReview = async (investmentId: string, approvedAmount: number, status: 'approved' | 'rejected') => {
        try {
            setActionLoading(investmentId);
            await api.post(`/payroll/declarations/investments/${investmentId}/review`, {
                approvedAmount,
                status,
                rejectionReason: status === 'rejected' ? 'Insufficient Proof' : null
            });
            toast.success(`Investment ${status}`);
            loadPending();
        } catch (error) {
            toast.error('Action failed');
        } finally {
            setActionLoading(null);
        }
    };

    const allInvestments = declarations.flatMap((d: any) =>
        (d.investments || [])
            .filter((inv: any) => inv.status === 'pending')
            .map((inv: any) => ({
                ...inv,
                employeeName: d.employeeName || 'Unknown',
                employeeId: d.employeeId || 'N/A'
            }))
    );

    const filtered = allInvestments.filter((inv: any) =>
        !search ||
        `${inv.employeeName} ${inv.employeeId} ${inv.section} ${inv.componentName}`
            .toUpperCase().includes(search.toUpperCase())
    );

    return (
        <div className="space-y-5">
            <PageHeader
                title="Tax compliance review"
                subtitle={`${fiscalYear.displayLabel} · Investment proof verification`}
                icon={FileText}
                actions={
                    <div className="relative w-full sm:w-64">
                        <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} aria-hidden="true" />
                        <input
                            className="ent-input pl-9 h-9 w-full"
                            placeholder="Search employee…"
                            value={search}
                            onChange={(e) => setSearch(e.target.value)}
                        />
                    </div>
                }
            />

            {!loadError && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <MicroBentoCard
                        label="Pending proofs"
                        value={loading ? '—' : allInvestments.length}
                        sublabel="Investment claims to verify"
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Employees queued"
                        value={loading ? '—' : declarations.length}
                        sublabel="Submitted tax declarations"
                        badge="Compliance"
                        badgeTone="info"
                    />
                    <MicroBentoCard
                        label="Total declared"
                        value={
                            loading
                                ? '—'
                                : formatCurrency(
                                      allInvestments.reduce(
                                          (sum: number, inv: any) => sum + Number(inv.declaredAmount || 0),
                                          0
                                      )
                                  )
                        }
                        sublabel="Pending verification amount"
                        badge="Fiscal year"
                        badgeTone="neutral"
                    />
                    <MicroBentoCard
                        label="Matching search"
                        value={loading ? '—' : filtered.length}
                        sublabel={search ? 'Filtered verification rows' : 'All pending items'}
                        badge={search ? 'Filtered' : 'All'}
                        badgeTone={search ? 'lavender' : 'neutral'}
                    />
                </div>
            )}

            <div className="ent-card overflow-hidden">
                <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex items-center justify-between gap-3">
                    <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Pending verifications</h2>
                    <span className="ent-badge ent-badge-neutral tabular-nums">{filtered.length} items</span>
                </div>

                {loading ? (
                    <div className="flex flex-col items-center justify-center py-16">
                        <Loader2 size={28} className="animate-spin text-[#111827] mb-3" />
                        <p className="text-[12.5px] font-medium text-[#64748b]">Loading pending reviews…</p>
                    </div>
                ) : loadError ? (
                    <div className="p-6">
                        <ErrorState
                            title="Couldn't load pending reviews"
                            message={loadError}
                            onRetry={loadPending}
                        />
                    </div>
                ) : filtered.length === 0 ? (
                    <div className="flex flex-col items-center justify-center py-14 text-center px-4">
                        <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3" aria-hidden="true">
                            <FileText size={20} />
                        </div>
                        <p className="text-[13px] font-medium text-[#0f172a]">
                            {declarations.length === 0 ? 'No pending declarations found' : 'No matching records'}
                        </p>
                    </div>
                ) : (
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Employee</th>
                                    <th className="text-left">Section</th>
                                    <th className="text-left">Description</th>
                                    <th className="text-left">Declared</th>
                                    <th className="text-left">Proof</th>
                                    <th className="text-right">Action</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filtered.map((inv: any) => (
                                    <tr key={inv.id}>
                                        <td>
                                            <div className="font-medium text-[#0f172a]">{inv.employeeName}</div>
                                            <div className="text-[11.5px] text-[#64748b] font-mono">{inv.employeeId}</div>
                                        </td>
                                        <td>
                                            <span className="ent-badge ent-badge-info">{inv.section}</span>
                                        </td>
                                        <td className="font-medium text-[#334155]">{inv.componentName}</td>
                                        <td className="font-semibold text-[#0f172a] font-mono tabular-nums">{formatCurrency(inv.declaredAmount)}</td>
                                        <td>
                                            {inv.proofUrl ? (
                                                <a href={inv.proofUrl} target="_blank" rel="noopener noreferrer" className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap">
                                                    <Eye size={12} aria-hidden="true" /> View proof
                                                </a>
                                            ) : (
                                                <span className="ent-badge ent-badge-neutral">Not uploaded</span>
                                            )}
                                        </td>
                                        <td className="text-right">
                                            <div className="flex justify-end gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => handleReview(inv.id, inv.declaredAmount, 'approved')}
                                                    disabled={actionLoading === inv.id}
                                                    aria-label={`Approve ${inv.componentName} for ${inv.employeeName}`}
                                                    className="w-8 h-8 rounded-full bg-[#e6f7ee] text-[#15803d] hover:bg-[#d1f2e0] inline-flex items-center justify-center transition-colors disabled:opacity-50"
                                                >
                                                    {actionLoading === inv.id ? <Loader2 size={14} className="animate-spin" /> : <Check size={14} />}
                                                </button>
                                                <button
                                                    type="button"
                                                    onClick={() => handleReview(inv.id, 0, 'rejected')}
                                                    disabled={actionLoading === inv.id}
                                                    aria-label={`Reject ${inv.componentName} for ${inv.employeeName}`}
                                                    className="w-8 h-8 rounded-full bg-[#fdecec] text-[#be123c] hover:bg-[#fbdada] inline-flex items-center justify-center transition-colors disabled:opacity-50"
                                                >
                                                    {actionLoading === inv.id ? <Loader2 size={14} className="animate-spin" /> : <X size={14} />}
                                                </button>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}
