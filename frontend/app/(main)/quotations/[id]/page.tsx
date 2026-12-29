'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { getBaseUrl, resolveUrl } from '@/lib/utils/url';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { copyToClipboard } from '@/lib/utils/clipboard';
import { useCurrency } from '@/context/CurrencyContext';
import { Plus, Trash2, FileText, CheckCircle, Printer, Mail, Download, ArrowLeft, Edit, Activity, ExternalLink, RefreshCw, Copy, XCircle, Globe } from 'lucide-react';
import Link from 'next/link';
import { quotationsApi } from '@/lib/api/quotations';
import { AnalyticsDashboard } from '@/components/quotations/AnalyticsDashboard';
import { Button } from '@/components/ui/Button';
import { MicroBentoCard, InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';
import { useConfirm } from '@/context/ConfirmationContext';
import { formatDate, formatDateTime } from '@/lib/format';

export default function QuotationDetailPage({ params }: { params: { id: string } }) {
    const router = useRouter();
    const toast = useToast();
    const { can } = usePermission();
    const { formatCurrency } = useCurrency();
    const [quotation, setQuotation] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [generatingLink, setGeneratingLink] = useState(false);
    const [publicUrl, setPublicUrl] = useState<string>('');
    const [showLinkDialog, setShowLinkDialog] = useState(false);
    const [activeTab, setActiveTab] = useState('details');
    const [useLetterhead, setUseLetterhead] = useState(true);

    useEffect(() => {
        loadQuotation();
    }, [params.id]);

    const loadQuotation = async () => {
        try {
            setLoading(true);
            const data = await quotationsApi.getById(params.id);
            setQuotation(data.quotation);
        } catch (error) {
            toast.error('Failed to load quotation details');
            router.push('/quotations');
        } finally {
            setLoading(false);
        }
    };

    const handleGenerateLink = async () => {
        try {
            setGeneratingLink(true);
            const response = await api.post(`/quotations/${params.id}/generate-link`, {
                expiresInDays: 30
            });
            const url = response.data.publicUrl;
            setPublicUrl(url);
            setShowLinkDialog(true);
            toast.success('Public link generated successfully!');
            await loadQuotation(); // Reload to get updated status
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to generate link');
        } finally {
            setGeneratingLink(false);
        }
    };

    const handleCopyLink = async () => {
        if (quotation?.publicToken) {
            const url = `${window.location.origin}/public/quotations/${quotation.publicToken}`;
            const success = await copyToClipboard(url);
            if (success) {
                toast.success('Link copied to clipboard!');
            } else {
                toast.error('Failed to copy link');
            }
        }
    };

    const { confirm } = useConfirm();

    const handleRevokeLink = async () => {
        if (!await confirm({ message: 'Are you sure you want to revoke this public link? Clients will no longer be able to access it.', type: 'danger' })) {
            return;
        }
        try {
            await api.post(`/quotations/${params.id}/revoke-link`);
            toast.success('Public link revoked successfully');
            await loadQuotation();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to revoke link');
        }
    };

    const handlePrint = () => {
        window.print();
    };

    const handleDuplicate = async () => {
        try {
            const res = await quotationsApi.duplicate(params.id);
            toast.success('Quotation duplicated successfully');
            router.push(`/quotations/${res.quotation.id}/edit`);
        } catch (error) {
            console.error('Duplication error:', error);
            toast.error('Failed to duplicate quotation');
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

    // Calculate Tax Breakdown
    const taxBreakdown = quotation?.items?.reduce((acc: Record<string, number>, item: any) => {
        if (item.appliedTaxes && item.appliedTaxes.length > 0) {
            item.appliedTaxes.forEach((tax: any) => {
                const key = `${tax.name} @${Number(tax.percentage)}%`;
                acc[key] = (acc[key] || 0) + Number(tax.amount);
            });
        } else if (Number(item.tax) > 0) {
            // Legacy/Simple Tax Fallback
            const taxAmount = (Number(item.quantity) * Number(item.unitPrice) * Number(item.tax)) / 100;
            const key = `Tax @${Number(item.tax)}%`;
            acc[key] = (acc[key] || 0) + taxAmount;
        }
        return acc;
    }, {}) || {};

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[60vh]">
                <LoadingSpinner size="lg" />
            </div>
        );
    }

    if (!quotation) return null;

    return (
        <div className="space-y-4 pb-8 print:p-0 print:max-w-none">
            {/* Header / Actions - Hidden in Print */}
            <div className="ent-page-header-container !mb-0 !p-4 print:hidden">
                <div className="flex items-center gap-3 min-w-0">
                    <Link
                        href="/quotations"
                        className="w-9 h-9 rounded-lg bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white flex items-center justify-center transition-colors text-[#475569] hover:text-[#0f172a] shrink-0"
                        title="Back to quotations"
                        aria-label="Back to quotations"
                    >
                        <ArrowLeft size={16} aria-hidden="true" />
                    </Link>
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h1 className="text-[19px] font-semibold text-[#0f172a] tracking-[-0.025em] leading-none tabular-nums">
                                {quotation.quotationNumber}
                            </h1>
                            <span className={getStatusBadge(quotation.status)}>
                                {quotation.status}
                            </span>
                        </div>
                        <p className="text-[12.5px] text-[#64748b] mt-1 truncate">
                            {quotation.title}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto justify-start lg:justify-end">
                    <label
                        htmlFor="useLetterhead"
                        className="inline-flex items-center gap-2 bg-white/90 px-3 h-9 rounded-lg border border-slate-900/[0.08] shadow-sm cursor-pointer select-none hover:bg-white transition-colors"
                    >
                        <input
                            type="checkbox"
                            id="useLetterhead"
                            checked={useLetterhead}
                            onChange={(e) => setUseLetterhead(e.target.checked)}
                            className="w-3.5 h-3.5 rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 cursor-pointer"
                        />
                        <span className="text-[12px] font-medium text-[#334155]">Letterhead</span>
                    </label>

                    {can('Quotation', 'update') && (quotation.status === 'draft' || quotation.status === 'sent') && (
                        <Link href={`/quotations/${quotation.id}/edit`} className="btn-secondary h-9 px-3.5 text-[12px] gap-1.5 whitespace-nowrap">
                            <Edit size={14} aria-hidden="true" /> Edit
                        </Link>
                    )}

                    <Button
                        onClick={async () => {
                            try {
                                const blob = await quotationsApi.generatePDF(params.id, useLetterhead);
                                const url = window.URL.createObjectURL(blob);
                                const a = document.createElement('a');
                                a.href = url;
                                a.download = `Quotation-${quotation.quotationNumber}.pdf`;
                                a.click();
                                toast.success('PDF downloaded');
                            } catch (error) {
                                toast.error('PDF download failed');
                            }
                        }}
                        variant="secondary"
                        size="sm"
                        className="h-9"
                        icon={Download}
                    >
                        Preview PDF
                    </Button>

                    {can('Quotation', 'create') && (
                        <Button
                            onClick={handleDuplicate}
                            variant="secondary"
                            size="sm"
                            className="h-9"
                            icon={Copy}
                        >
                            Duplicate
                        </Button>
                    )}

                    {can('Quotation', 'read') && quotation.clientAcceptedAt && (
                        <button
                            onClick={async () => {
                                try {
                                    const response = await api.get(`/quotations/${params.id}/signed-pdf?useLetterhead=${useLetterhead}`, {
                                        responseType: 'blob'
                                    });
                                    const url = window.URL.createObjectURL(new Blob([response.data]));
                                    const link = document.createElement('a');
                                    link.href = url;
                                    link.setAttribute('download', `Quotation-${quotation.quotationNumber}-Signed.pdf`);
                                    document.body.appendChild(link);
                                    link.click();
                                    link.remove();
                                    toast.success('Signed PDF downloaded successfully');
                                } catch (error: any) {
                                    toast.error(error.response?.data?.error || 'Failed to download signed PDF');
                                }
                            }}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#15803d] text-white text-[12px] font-medium shadow-[0_6px_14px_-4px_rgba(21,128,61,0.42)] hover:bg-[#166534] transition-colors whitespace-nowrap"
                        >
                            <Download size={14} aria-hidden="true" /> Signed PDF
                        </button>
                    )}

                    {can('Quotation', 'update') && !quotation.isPublicEnabled && (
                        <Button
                            onClick={handleGenerateLink}
                            disabled={generatingLink}
                            isLoading={generatingLink}
                            variant="primary"
                            size="sm"
                            className="h-9"
                            icon={Globe}
                        >
                            Share link
                        </Button>
                    )}

                    {can('Quotation', 'update') && (quotation.status === 'draft' || quotation.status === 'sent') && (
                        <Button
                            onClick={async () => {
                                try {
                                    setGeneratingLink(true);
                                    await api.post(`/quotations/${params.id}/send-email`);
                                    toast.success('Quotation email sent successfully!');
                                    await loadQuotation(); // Reload to get updated status
                                } catch (error: any) {
                                    toast.error(error.response?.data?.error || 'Failed to send email');
                                } finally {
                                    setGeneratingLink(false);
                                }
                            }}
                            disabled={generatingLink}
                            isLoading={generatingLink}
                            variant="primary"
                            size="sm"
                            className="h-9"
                            icon={quotation.status === 'sent' ? RefreshCw : Mail}
                        >
                            {quotation.status === 'sent' ? 'Resend' : 'Send to client'}
                        </Button>
                    )}

                    {can('Quotation', 'update') && (quotation.status === 'accepted' || quotation.clientAcceptedAt) && (
                        <button
                            onClick={async () => {
                                if (!await confirm({ message: quotation.convertedToInvoiceId ? 'This quotation was already converted. Do you want to generate a NEW invoice (re-generation)?' : 'Convert to Invoice?', type: 'info' })) return;
                                try {
                                    await quotationsApi.convertToInvoice(quotation.id);
                                    toast.success('Converted successfully');
                                    router.push('/invoices');
                                } catch (e) { toast.error('Conversion failed') }
                            }}
                            className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-[#15803d] text-white text-[12px] font-medium shadow-[0_6px_14px_-4px_rgba(21,128,61,0.42)] hover:bg-[#166534] transition-colors whitespace-nowrap"
                        >
                            <CheckCircle size={14} aria-hidden="true" />
                            {quotation.convertedToInvoiceId ? 'Re-generate invoice' : 'Convert to invoice'}
                        </button>
                    )}
                </div>
            </div>

            {/* Screen Summary Bento Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 print:hidden">
                <MicroBentoCard
                    label="Quotation value"
                    value={formatCurrency(quotation.total)}
                    sublabel={`${(quotation.items || []).length} line items`}
                    badge={quotation.status}
                    badgeTone={quotation.status === 'accepted' ? 'success' : quotation.status === 'rejected' ? 'danger' : 'neutral'}
                    highlight
                />
                <MicroBentoCard
                    label="Valid until"
                    value={quotation.validUntil ? formatDate(quotation.validUntil) : 'Open ended'}
                    sublabel={`Issued ${formatDate(quotation.quotationDate)}`}
                />
                <MicroBentoCard
                    label="Client views"
                    value={quotation.viewCount || 0}
                    sublabel={quotation.lastViewedAt ? `Last ${formatDate(quotation.lastViewedAt)}` : 'Not viewed yet'}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Sharing & acceptance"
                    value={quotation.clientAcceptedAt ? 'Accepted' : quotation.isPublicEnabled ? 'Link active' : 'Private'}
                    sublabel={quotation.clientAcceptedAt ? `Signed ${formatDate(quotation.clientAcceptedAt)}` : quotation.status}
                    badge={quotation.clientAcceptedAt ? 'Approved' : undefined}
                    badgeTone="success"
                />
            </div>

            {/* Segmented Pill Tabs */}
            <div className="ent-seg-tabs print:hidden">
                <button
                    type="button"
                    data-active={activeTab === 'details'}
                    onClick={() => setActiveTab('details')}
                    className="ent-seg-tab px-4"
                >
                    Details
                </button>
                {can('Quotation', 'read') && (
                    <button
                        type="button"
                        data-active={activeTab === 'analytics'}
                        onClick={() => setActiveTab('analytics')}
                        className="ent-seg-tab px-4 inline-flex items-center gap-1.5"
                    >
                        <Activity size={13} aria-hidden="true" />
                        Analytics
                    </button>
                )}
            </div>

            {activeTab === 'analytics' ? (
                <AnalyticsDashboard quotationId={params.id} />
            ) : (
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                    {/* Main Document Column */}
                    <div className="lg:col-span-3 space-y-4">
                        <div className="ent-card p-6 md:p-8 bg-white/[0.92] print:shadow-none print:border-0 print:rounded-none">
                            {/* Branding & Dates */}
                            <div className="flex flex-col md:flex-row justify-between items-start gap-6 border-b border-slate-900/[0.06] pb-6 mb-6">
                                <div className="flex items-start gap-3.5">
                                    {quotation.company?.logo ? (
                                        <img
                                            src={quotation.company.logo.startsWith('data:')
                                                ? quotation.company.logo
                                                : resolveUrl(quotation.company.logo)
                                            }
                                            alt={quotation.company.name}
                                            className="h-11 w-auto rounded-lg"
                                        />
                                    ) : (
                                        <div className="w-11 h-11 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0 shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)]">
                                            <FileText size={19} aria-hidden="true" />
                                        </div>
                                    )}
                                    <div>
                                        <p className="text-[11.5px] font-medium text-[#64748b]">Commercial quotation</p>
                                        <h2 className="text-[18px] font-semibold tracking-[-0.02em] text-[#0f172a] mt-0.5">
                                            {quotation.company?.name || quotation.quotationNumber}
                                        </h2>
                                        <div className="text-[12px] text-[#64748b] leading-relaxed mt-1">
                                            {quotation.company?.address && <span>{quotation.company.address}</span>}
                                            {quotation.company?.city && quotation.company?.state && (
                                                <span>
                                                    {quotation.company?.address ? ' · ' : ''}
                                                    {quotation.company.city}, {quotation.company.state} {quotation.company.pincode}
                                                </span>
                                            )}
                                            {(quotation.company?.email || quotation.company?.phone) && (
                                                <div className="flex flex-wrap gap-3 mt-1 text-[#475569]">
                                                    {quotation.company?.email && <span>{quotation.company.email}</span>}
                                                    {quotation.company?.phone && <span>{quotation.company.phone}</span>}
                                                </div>
                                            )}
                                            {quotation.company?.gstin && (
                                                <p className="text-[11.5px] font-medium text-[#64748b] mt-1">GSTIN: {quotation.company.gstin}</p>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                <div className="flex flex-wrap gap-5 pt-1 md:pt-0">
                                    <div className="space-y-0.5">
                                        <p className="text-[11px] font-medium text-[#64748b]">Ref no.</p>
                                        <p className="text-[13px] font-semibold text-[#0f172a] tabular-nums">{quotation.quotationNumber}</p>
                                    </div>
                                    <div className="w-px bg-slate-900/[0.08]" aria-hidden="true" />
                                    <div className="space-y-0.5">
                                        <p className="text-[11px] font-medium text-[#64748b]">Issue date</p>
                                        <p className="text-[13px] font-semibold text-[#0f172a] tabular-nums">{formatDate(quotation.quotationDate)}</p>
                                    </div>
                                    {quotation.validUntil && (
                                        <>
                                            <div className="w-px bg-slate-900/[0.08]" aria-hidden="true" />
                                            <div className="space-y-0.5">
                                                <p className="text-[11px] font-medium text-[#64748b]">Valid until</p>
                                                <p className="text-[13px] font-semibold text-[#0f172a] tabular-nums">{formatDate(quotation.validUntil)}</p>
                                            </div>
                                        </>
                                    )}
                                </div>
                            </div>

                            {/* Client & Proposal Summary Bar */}
                            <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pb-6 mb-6 border-b border-slate-900/[0.06]">
                                <div>
                                    <h3 className="text-[11.5px] font-medium text-[#64748b] mb-2">Prepared for</h3>
                                    <div className="space-y-1.5">
                                        {quotation.lead && (
                                            <>
                                                <p className="text-[15.5px] font-semibold text-[#0f172a] leading-snug">
                                                    {quotation.lead.company || quotation.lead.name}
                                                </p>
                                                {quotation.lead.company && (
                                                    <p className="text-[12.5px] font-medium text-[#475569]">{quotation.lead.name}</p>
                                                )}
                                                <div className="text-[12.5px] text-[#334155] space-y-0.5 pt-1">
                                                    {quotation.lead.email && <p>{quotation.lead.email}</p>}
                                                    {quotation.lead.phone && <p>{quotation.lead.phone}</p>}
                                                </div>
                                            </>
                                        )}
                                        {quotation.client && (
                                            <>
                                                <p className="text-[15.5px] font-semibold text-[#0f172a] leading-snug">
                                                    {quotation.client.companyName || quotation.client.name}
                                                </p>
                                                {quotation.client.companyName && (
                                                    <p className="text-[12.5px] font-medium text-[#475569]">{quotation.client.name}</p>
                                                )}
                                                <div className="text-[12.5px] text-[#334155] space-y-0.5 pt-1">
                                                    {quotation.client.email && <p>{quotation.client.email}</p>}
                                                    {(quotation.client.phone || quotation.client.mobile) && (
                                                        <p>{quotation.client.phone || quotation.client.mobile}</p>
                                                    )}
                                                </div>
                                            </>
                                        )}
                                    </div>
                                </div>

                                <div className="rounded-xl ent-hero-tint p-5 border border-white shadow-[var(--shadow-sm)] flex flex-col justify-between">
                                    <div className="flex items-center justify-between gap-2 mb-2.5">
                                        <h3 className="text-[11.5px] font-medium text-[#64748b]">Proposal summary</h3>
                                        <span className={getStatusBadge(quotation.status)}>
                                            {quotation.status}
                                        </span>
                                    </div>
                                    <div className="space-y-2 tabular-nums">
                                        <div className="flex justify-between items-center text-[13px]">
                                            <span className="text-[#475569]">Subtotal</span>
                                            <span className="font-semibold text-[#0f172a]">{formatCurrency(quotation.subtotal)}</span>
                                        </div>
                                        {Number(quotation.tax) > 0 && (
                                            <div className="flex justify-between items-center text-[13px]">
                                                <span className="text-[#475569]">Total tax</span>
                                                <span className="font-semibold text-[#15803d]">{formatCurrency(quotation.tax)}</span>
                                            </div>
                                        )}
                                        <div className="pt-2.5 border-t border-slate-900/[0.08] flex justify-between items-baseline">
                                            <span className="text-[12.5px] font-medium text-[#0f172a]">Total value</span>
                                            <span className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a]">
                                                {formatCurrency(quotation.total)}
                                            </span>
                                        </div>
                                    </div>
                                </div>
                            </div>

                            {/* Proposal Scope & Introduction */}
                            {(quotation.title || quotation.description) && (
                                <div className="pb-6 mb-6 border-b border-slate-900/[0.06] space-y-4">
                                    {quotation.title && (
                                        <div>
                                            <h3 className="text-[11.5px] font-medium text-[#64748b] mb-1">Proposal title</h3>
                                            <p className="text-[16px] font-semibold text-[#0f172a]">{quotation.title}</p>
                                        </div>
                                    )}

                                    {quotation.description && (
                                        <div>
                                            <h3 className="text-[11.5px] font-medium text-[#64748b] mb-2">Scope of work</h3>
                                            <div
                                                className="prose prose-sm max-w-none text-[#334155] leading-relaxed"
                                                dangerouslySetInnerHTML={{ __html: quotation.description }}
                                            />
                                        </div>
                                    )}
                                </div>
                            )}

                            {/* Items Table */}
                            <div className="mb-7">
                                <h3 className="text-[13.5px] font-semibold text-[#0f172a] mb-3">Line items</h3>
                                <div className="ent-table-container rounded-xl border border-slate-900/[0.06] overflow-hidden">
                                    <table className="ent-table">
                                        <thead>
                                            <tr>
                                                <th className="text-left w-1/3">Description</th>
                                                <th className="text-center">HSN/SAC</th>
                                                <th className="text-center">Qty</th>
                                                <th className="text-center">UoM</th>
                                                <th className="text-right">
                                                    Rate {quotation.isTaxInclusive && <span className="text-[10.5px] text-[#15803d] font-medium">(incl. tax)</span>}
                                                </th>
                                                <th className="text-right">Disc %</th>
                                                <th className="text-right">Tax</th>
                                                <th className="text-right">Amount</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {quotation.items?.map((item: any, index: number) => (
                                                <tr key={index}>
                                                    <td className="font-medium text-[#0f172a] text-left">{item.description}</td>
                                                    <td className="text-center font-mono text-[12px] text-[#64748b]">
                                                        {item.hsnSacCode || '—'}
                                                    </td>
                                                    <td className="text-center font-medium text-[#334155] tabular-nums">
                                                        {Number(item.quantity)}
                                                    </td>
                                                    <td className="text-center text-[#64748b]">
                                                        {item.unit || '—'}
                                                    </td>
                                                    <td className="text-right font-medium text-[#334155] tabular-nums">
                                                        {formatCurrency(item.unitPrice)}
                                                    </td>
                                                    <td className="text-right font-medium text-[#be123c] tabular-nums">
                                                        {Number(item.discount) > 0 ? `${Number(item.discount)}%` : '—'}
                                                    </td>
                                                    <td className="text-right font-medium text-[#475569] tabular-nums">
                                                        {Number(item.tax)}%
                                                    </td>
                                                    <td className="text-right font-semibold text-[#0f172a] tabular-nums">
                                                        {formatCurrency(Number(item.quantity) * Number(item.unitPrice) * (1 - Number(item.discount || 0) / 100))}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>

                            {/* Detailed Financial Summary */}
                            <div className="flex justify-end mb-8 pt-5 border-t border-slate-900/[0.06]">
                                <div className="w-full md:w-1/2 lg:w-2/5 space-y-2.5">
                                    <div className="flex justify-between text-[13px] text-[#475569]">
                                        <span className="font-medium text-[#64748b]">{quotation.isTaxInclusive ? 'Subtotal (taxable)' : 'Subtotal'}</span>
                                        <span className="font-semibold text-[#0f172a] tabular-nums">{formatCurrency(quotation.subtotal)}</span>
                                    </div>

                                    {(() => {
                                        const itemDiscounts = quotation.items.reduce((acc: number, item: any) => {
                                            const gross = Number(item.quantity) * Number(item.unitPrice);
                                            let totalTaxPercent = 0;
                                            (item.appliedTaxes || []).forEach((t: any) => {
                                                totalTaxPercent += Number(t.percentage || 0);
                                            });
                                            const baseGross = quotation.isTaxInclusive && totalTaxPercent > 0
                                                ? gross / (1 + totalTaxPercent / 100)
                                                : gross;
                                            return acc + (baseGross * (Number(item.discount || 0) / 100));
                                        }, 0);

                                        if (itemDiscounts > 0) {
                                            return (
                                                <>
                                                    <div className="flex justify-between text-[13px]">
                                                        <span className="font-medium text-[#be123c]">Item discounts</span>
                                                        <span className="font-semibold text-[#be123c] tabular-nums">-{formatCurrency(itemDiscounts)}</span>
                                                    </div>
                                                    <div className="flex justify-between text-[13px] text-[#0f172a] border-t border-dashed border-slate-900/[0.14] pt-1.5 mt-1">
                                                        <span className="font-semibold">Taxable amount</span>
                                                        <span className="font-semibold tabular-nums">{formatCurrency(quotation.subtotal - itemDiscounts)}</span>
                                                    </div>
                                                </>
                                            );
                                        }
                                        return null;
                                    })()}

                                    {(() => {
                                        const hasTax = Number(quotation.tax) > 0 || Object.keys(taxBreakdown).length > 0;
                                        if (!hasTax) return null;

                                        return (
                                            <>
                                                <div className="flex justify-between text-[13px]">
                                                    <span className="font-medium text-[#64748b]">Total tax</span>
                                                    <span className="font-semibold text-[#15803d] tabular-nums">{formatCurrency(quotation.tax)}</span>
                                                </div>
                                                <div className="px-3 py-2 bg-[#e6f7ee]/60 rounded-xl space-y-1">
                                                    {Object.entries(taxBreakdown).map(([key, amount]) => (
                                                        <div key={key} className="flex justify-between text-[11.5px] font-medium text-[#15803d] tabular-nums">
                                                            <span>{key}</span>
                                                            <span>{formatCurrency(amount as number)}</span>
                                                        </div>
                                                    ))}
                                                </div>
                                            </>
                                        );
                                    })()}

                                    {Number(quotation.discount) > 0 && (
                                        <div className="flex justify-between text-[13px]">
                                            <span className="font-medium text-[#64748b]">Additional discount</span>
                                            <span className="font-semibold text-[#be123c] tabular-nums">-{formatCurrency(quotation.discount)}</span>
                                        </div>
                                    )}

                                    <div className="pt-3 border-t border-slate-900/[0.12] flex justify-between items-center text-[#0f172a] mt-2">
                                        <span className="text-[13.5px] font-semibold">Total</span>
                                        <span className="text-[20px] font-semibold tracking-[-0.02em] tabular-nums">{formatCurrency(quotation.total)}</span>
                                    </div>
                                </div>
                            </div>

                            {/* Terms & Notes */}
                            {(quotation.paymentTerms || quotation.deliveryTerms || quotation.notes) && (
                                <div className="pt-6 border-t border-slate-900/[0.06]">
                                    <InfoGrid columns={2}>
                                        {quotation.paymentTerms && (
                                            <InfoField
                                                label="Payment terms"
                                                value={
                                                    <span className="font-normal text-[#334155] whitespace-pre-wrap leading-relaxed">
                                                        {quotation.paymentTerms}
                                                    </span>
                                                }
                                            />
                                        )}
                                        {quotation.deliveryTerms && (
                                            <InfoField
                                                label="Delivery terms"
                                                value={
                                                    <span className="font-normal text-[#334155] whitespace-pre-wrap leading-relaxed">
                                                        {quotation.deliveryTerms}
                                                    </span>
                                                }
                                            />
                                        )}
                                        {quotation.notes && (
                                            <InfoField
                                                label="Notes"
                                                className="sm:col-span-2"
                                                value={
                                                    <span className="font-normal text-[#475569] whitespace-pre-wrap leading-relaxed">
                                                        {quotation.notes}
                                                    </span>
                                                }
                                            />
                                        )}
                                    </InfoGrid>
                                </div>
                            )}
                        </div>
                    </div>

                    {/* Sidebar Information */}
                    <div className="space-y-4 print:hidden">

                        {/* Public Link Section */}
                        {quotation.isPublicEnabled && quotation.publicToken && (
                            <div className="ent-card p-5 space-y-3.5 bg-[#e8f2ff]/45">
                                <div className="flex items-center justify-between">
                                    <h3 className="text-[13.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                                        <Globe size={14} className="text-[#1d4ed8]" aria-hidden="true" />
                                        Public link active
                                    </h3>
                                    <span className="h-2 w-2 rounded-full bg-[#1d4ed8]" />
                                </div>
                                <p className="text-[12px] text-[#475569] leading-relaxed">
                                    Anyone with this link can view the quotation.
                                    {quotation.publicExpiresAt && (
                                        <span className="block mt-1 text-[#64748b]">
                                            Expires: {formatDate(quotation.publicExpiresAt)}
                                        </span>
                                    )}
                                </p>
                                <div className="flex items-center gap-2">
                                    <input
                                        type="text"
                                        readOnly
                                        value={`${window.location.origin}/public/quotations/${quotation.publicToken}`}
                                        className="ent-input flex-1 text-[12px] py-1.5"
                                    />
                                    <button
                                        onClick={handleCopyLink}
                                        className="w-9 h-9 rounded-lg bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white text-[#0f172a] flex items-center justify-center shrink-0 transition-colors"
                                        title="Copy link"
                                        aria-label="Copy public link"
                                    >
                                        <Copy size={14} aria-hidden="true" />
                                    </button>
                                </div>
                                {can('Quotation', 'update') && (
                                    <button
                                        onClick={handleRevokeLink}
                                        className="w-full py-2 text-[12px] font-medium text-[#be123c] bg-[#fdecec] hover:bg-[#fbdada] rounded-lg transition-colors"
                                    >
                                        Revoke link
                                    </button>
                                )}
                                {quotation.clientViewedAt && (
                                    <div className="text-[11.5px] text-center font-medium text-[#1d4ed8] bg-white/75 py-1.5 px-3 rounded-lg">
                                        Viewed by client: {formatDate(quotation.clientViewedAt)}
                                    </div>
                                )}
                            </div>
                        )}

                        {/* Client Acceptance/Rejection Section */}
                        {(quotation.clientAcceptedAt || quotation.clientRejectedAt) && (
                            <div className={`ent-card p-5 space-y-4 ${quotation.clientAcceptedAt ? 'bg-[#e6f7ee]/45' : 'bg-[#fdecec]/45'}`}>
                                <div className="flex items-center gap-2.5">
                                    <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${quotation.clientAcceptedAt ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-[#fdecec] text-[#be123c]'}`}>
                                        {quotation.clientAcceptedAt ? (
                                            <CheckCircle className="w-4 h-4" aria-hidden="true" />
                                        ) : (
                                            <XCircle className="w-4 h-4" aria-hidden="true" />
                                        )}
                                    </div>
                                    <h3 className="text-[13.5px] font-semibold text-[#0f172a]">
                                        {quotation.clientAcceptedAt ? 'Accepted by client' : 'Declined by client'}
                                    </h3>
                                </div>
                                <div className="space-y-2 text-[12.5px]">
                                    <div className="flex justify-between py-1.5 border-b border-slate-900/[0.06]">
                                        <span className="text-[#64748b]">Date</span>
                                        <span className="font-semibold text-[#0f172a] tabular-nums">
                                            {quotation.clientAcceptedAt
                                                ? formatDate(quotation.clientAcceptedAt)
                                                : formatDate(quotation.clientRejectedAt)
                                            }
                                        </span>
                                    </div>
                                    <div className="flex justify-between py-1.5 border-b border-slate-900/[0.06]">
                                        <span className="text-[#64748b]">Name</span>
                                        <span className="font-semibold text-[#0f172a]">{quotation.clientName || 'Unknown'}</span>
                                    </div>
                                    <div className="flex justify-between py-1.5">
                                        <span className="text-[#64748b]">Email</span>
                                        <span className="font-semibold text-[#0f172a] truncate ml-2">{quotation.clientEmail || 'N/A'}</span>
                                    </div>
                                </div>

                                {quotation.clientComments && (
                                    <div className="bg-white/75 p-3 rounded-xl border border-white">
                                        <span className="text-[11px] font-medium text-[#64748b] block mb-1">Comments</span>
                                        <p className="text-[12px] text-[#334155] italic">&ldquo;{quotation.clientComments}&rdquo;</p>
                                    </div>
                                )}

                                {quotation.clientAcceptedAt && quotation.clientSignature && (
                                    <div>
                                        <span className="text-[11px] font-medium text-[#64748b] block mb-1.5">Signature</span>
                                        <div className="bg-white/90 border border-slate-900/[0.06] rounded-xl p-2.5">
                                            <img
                                                src={quotation.clientSignature}
                                                alt="Client signature"
                                                className="max-h-16 w-auto opacity-85"
                                            />
                                        </div>
                                    </div>
                                )}
                            </div>
                        )}

                        {!quotation.clientAcceptedAt && !quotation.clientRejectedAt && (
                            <div className="ent-card p-5 space-y-4">
                                <h3 className="text-[13.5px] font-semibold text-[#0f172a]">Timeline</h3>
                                <div className="space-y-4 relative ml-2 before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[1.5px] before:bg-slate-900/[0.1]">
                                    <div className="relative pl-5">
                                        <div className="absolute left-[-4px] top-1 w-2.5 h-2.5 rounded-full bg-[#111827] ring-4 ring-white" />
                                        <p className="text-[12.5px] font-medium text-[#0f172a]">Created</p>
                                        <p className="text-[11.5px] text-[#64748b] tabular-nums mt-0.5">{formatDateTime(quotation.createdAt)}</p>
                                    </div>
                                    {quotation.status === 'sent' && (
                                        <div className="relative pl-5">
                                            <div className="absolute left-[-4px] top-1 w-2.5 h-2.5 rounded-full bg-[#1d4ed8] ring-4 ring-white" />
                                            <p className="text-[12.5px] font-medium text-[#0f172a]">Sent to client</p>
                                            <p className="text-[11.5px] text-[#64748b] mt-0.5">Via email</p>
                                        </div>
                                    )}
                                    <div className="relative pl-5">
                                        <div className="absolute left-[-4px] top-1 w-2.5 h-2.5 rounded-full bg-slate-300 ring-4 ring-white" />
                                        <p className="text-[12.5px] font-medium text-[#64748b]">Awaiting response</p>
                                    </div>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
