'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import {
    ArrowLeft, Download, Mail, DollarSign,
    Clock, CheckCircle, AlertCircle, FileText,
    Share2, Trash2, Printer, Receipt, Info, ShieldCheck, Link as LinkIcon,
    Globe, Activity, Copy, RefreshCw, XCircle, CreditCard, Edit, Ban
} from 'lucide-react';
import { invoicesApi } from '@/lib/api/invoices';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { copyToClipboard } from '@/lib/utils/clipboard';
import Link from 'next/link';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import { InvoiceActivityLog } from '@/components/invoices/InvoiceActivityLog';
import { formatDate, formatDateTime } from '@/lib/format';

export default function InvoiceDetailPage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const router = useRouter();
    const { formatCurrency } = useCurrency();
    const [invoice, setInvoice] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [actionLoading, setActionLoading] = useState(false);
    const [showPaymentModal, setShowPaymentModal] = useState(false);
    const [paymentData, setPaymentData] = useState({ amount: 0, method: 'bank-transfer', paymentDate: new Date().toISOString().split('T')[0] });
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [useLetterhead, setUseLetterhead] = useState(true);
    const [activeTab, setActiveTab] = useState('details');
    const [generatingLink, setGeneratingLink] = useState(false);

    useEffect(() => {
        loadInvoice();
    }, [params.id]);

    const loadInvoice = async () => {
        try {
            setLoading(true);
            const data = await invoicesApi.getById(params.id);
            setInvoice(data.invoice);
            setPaymentData(prev => ({
                ...prev,
                amount: Number(data.invoice.total) - Number(data.invoice.paidAmount),
                paymentDate: new Date().toISOString().split('T')[0]
            }));
        } catch (error) {
            toast.error('Failed to load document details');
            router.push('/invoices');
        } finally {
            setLoading(false);
        }
    };

    const handleSendEmail = async () => {
        try {
            setActionLoading(true);
            await invoicesApi.sendEmail(params.id, { useLetterhead });
            toast.success('Document transmitted successfully');
            loadInvoice();
        } catch (error) {
            toast.error('Transmission sequence failed');
        } finally {
            setActionLoading(false);
        }
    };

    const handleSendReminder = async () => {
        try {
            setActionLoading(true);
            await invoicesApi.sendEmail(params.id, { useLetterhead, isReminder: true });
            toast.success('Reminder transmitted successfully');
            loadInvoice();
        } catch (error) {
            toast.error('Reminder transmission failed');
        } finally {
            setActionLoading(false);
        }
    };

    const handleCopyLink = async () => {
        if (invoice?.publicToken) {
            const url = `${window.location.origin}/public/invoices/${invoice.publicToken}`;
            const success = await copyToClipboard(url);
            if (success) {
                toast.success('Link copied to clipboard!');
            } else {
                toast.error('Failed to copy link');
            }
        } else {
            // Legacy/Fallback
            const url = `${window.location.protocol}//${window.location.host}/public/invoices/${params.id}`;
            navigator.clipboard.writeText(url);
            toast.success('Link copied to clipboard');
        }
    };

    const handleGenerateLink = async () => {
        try {
            setGeneratingLink(true);
            await invoicesApi.generatePublicLink(params.id);
            toast.success('Public link generated successfully');
            loadInvoice();
        } catch (error) {
            toast.error('Failed to generate public link');
        } finally {
            setGeneratingLink(false);
        }
    };

    const handleRevokeLink = async () => {
        try {
            setActionLoading(true);
            await invoicesApi.revokePublicLink(params.id);
            toast.success('Public link revoked');
            loadInvoice();
        } catch (error) {
            toast.error('Failed to revoke link');
        } finally {
            setActionLoading(false);
        }
    };

    const handleDownloadPDF = async () => {
        try {
            const blob = await invoicesApi.generatePDF(params.id, useLetterhead);
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `${invoice.invoiceNumber}.pdf`;
            a.click();
            toast.success('Transfer complete');
        } catch (error) {
            toast.error('Transfer failed');
        }
    };

    const handleRecordPayment = async () => {
        try {
            setActionLoading(true);
            await invoicesApi.recordPayment(params.id, {
                amount: Number(paymentData.amount),
                paymentMethod: paymentData.method,
                paymentDate: paymentData.paymentDate
            });
            toast.success('Liquidation recorded');
            setShowPaymentModal(false);
            loadInvoice();
        } catch (error) {
            toast.error('Liquidation registry failed');
        } finally {
            setActionLoading(false);
        }
    };

    const handleConvertToInvoice = async () => {
        try {
            setActionLoading(true);
            const data = await invoicesApi.convertQuotation(params.id);
            toast.success('Converted to Tax Invoice');
            router.push(`/invoices/${data.invoice.id}`);
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Conversion sequence failed');
        } finally {
            setActionLoading(false);
        }
    };

    const handleDelete = async () => {
        try {
            setActionLoading(true);
            await invoicesApi.delete(params.id);
            toast.success('Document purged from registry');
            router.push('/invoices');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Purge sequence failed');
        } finally {
            setActionLoading(false);
            setShowDeleteConfirm(false);
        }
    };

    const [showCancelConfirm, setShowCancelConfirm] = useState(false);

    const handleCancel = async () => {
        try {
            setActionLoading(true);
            await invoicesApi.cancel(params.id);
            toast.success('Invoice cancelled for GST compliance');
            loadInvoice();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Cancel failed');
        } finally {
            setActionLoading(false);
            setShowCancelConfirm(false);
        }
    };

    const handleDuplicate = async () => {
        try {
            setActionLoading(true);
            const res = await invoicesApi.duplicate(params.id);
            toast.success('Document duplicated successfully');
            router.push(`/invoices/${res.invoice.id}/edit`);
        } catch (error) {
            console.error('Duplication error:', error);
            toast.error('Failed to duplicate document');
        } finally {
            setActionLoading(false);
        }
    };

    const handleDeletePayment = async (paymentId: string) => {
        if (!confirm('Are you sure you want to delete this payment record? This will update the invoice balance.')) return;

        try {
            setActionLoading(true);
            await invoicesApi.deletePayment(paymentId);
            toast.success('Payment record deleted');
            loadInvoice(); // Reload to update balance and status
        } catch (error) {
            console.error('Delete payment error', error);
            toast.error('Could not delete payment record');
        } finally {
            setActionLoading(false);
        }
    };

    if (loading) return (
        <div className="flex items-center justify-center min-h-[60vh]">
            <LoadingSpinner size="lg" />
        </div>
    );

    const isPaid = invoice.status === 'paid';

    const isQuotation = invoice.type === 'quotation';

    // Calculate Financials & Tax Breakdown
    const { taxBreakdown, subtotal, totalTax, totalItemDiscount } = (() => {
        const breakdown: Record<string, number> = {};
        let calculatedSubtotal = 0;
        let calculatedItemDiscount = 0;

        invoice.items.forEach((item: any) => {
            const quantity = Number(item.quantity) || 0;
            const rate = Number(item.rate) || 0;
            const itemGross = quantity * rate;
            const discountPercent = Number(item.discount || 0);
            const itemDiscAmount = itemGross * (discountPercent / 100);
            const taxableAmount = itemGross - itemDiscAmount;

            calculatedSubtotal += itemGross;
            calculatedItemDiscount += itemDiscAmount;

            if (item.appliedTaxes && item.appliedTaxes.length > 0) {
                item.appliedTaxes.forEach((tax: any) => {
                    const key = `${tax.name} @${Number(tax.percentage)}%`;
                    breakdown[key] = (breakdown[key] || 0) + Number(tax.amount);
                });
            } else if (Number(item.taxRate) > 0) {
                // Fallback
                const taxAmount = taxableAmount * (Number(item.taxRate) / 100);
                const key = `Tax @${Number(item.taxRate)}%`;
                breakdown[key] = (breakdown[key] || 0) + taxAmount;
            }
        });

        const totalTaxCalc = Object.values(breakdown).reduce((a, b) => a + b, 0);
        return {
            taxBreakdown: breakdown,
            subtotal: invoice.subtotal !== undefined ? Number(invoice.subtotal) : calculatedSubtotal,
            totalTax: invoice.tax !== undefined && Number(invoice.tax) > 0 ? Number(invoice.tax) : totalTaxCalc,
            totalItemDiscount: calculatedItemDiscount
        };
    })();

    return (
        <div className="space-y-4 pb-6">
            {/* Header: Navigation & Actions */}
            <div className="ent-page-header-container !mb-0 !p-4">
                <div className="flex items-center gap-3 min-w-0">
                    <Link
                        href="/invoices"
                        className="w-9 h-9 rounded-full bg-white/90 border border-white shadow-[var(--shadow-pill)] hover:bg-white flex items-center justify-center transition-colors text-[#475569] hover:text-[#0f172a] shrink-0"
                        title="Back to invoices"
                        aria-label="Back to invoices"
                    >
                        <ArrowLeft size={16} />
                    </Link>
                    <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                            <h2 className="text-[19px] font-semibold text-[#0f172a] tracking-[-0.025em] leading-none tabular-nums">{invoice.invoiceNumber}</h2>
                            <span className={`ent-badge capitalize ${isPaid ? 'ent-badge-success' : invoice.status === 'cancelled' || invoice.status === 'overdue' ? 'ent-badge-danger' : 'ent-badge-warning'}`}>
                                {invoice.status}
                            </span>
                        </div>
                        <p className="text-[12px] text-[#64748b] mt-1">
                            {invoice.type === 'quotation' ? 'Commercial quotation' : 'Tax invoice'}
                        </p>
                    </div>
                </div>

                <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                    <label htmlFor="useLetterhead" className="inline-flex items-center gap-2 bg-white/90 px-3 h-9 rounded-lg border border-slate-900/[0.08] shadow-sm cursor-pointer select-none hover:bg-white transition-colors">
                        <input
                            type="checkbox"
                            id="useLetterhead"
                            checked={useLetterhead}
                            onChange={(e) => setUseLetterhead(e.target.checked)}
                            className="w-3.5 h-3.5 rounded border-slate-300 text-[#111827] focus:ring-slate-900/20 cursor-pointer"
                        />
                        <span className="text-[12px] font-medium text-[#334155]">Letterhead</span>
                    </label>

                    {!invoice.isPublicEnabled ? (
                        <button
                            onClick={handleGenerateLink}
                            disabled={generatingLink}
                            className="btn-primary h-9 px-3.5 text-[12px] gap-1.5"
                        >
                            <Globe size={14} /> {generatingLink ? 'Creating…' : 'Share link'}
                        </button>
                    ) : (
                        <button onClick={handleCopyLink} className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#e6f7ee] text-[#15803d] text-[12px] font-medium hover:bg-[#d5f0e2] transition-colors">
                            <LinkIcon size={14} /> Copy link
                        </button>
                    )}

                    <button onClick={handleDownloadPDF} className="btn-secondary h-9 px-3 text-[12px] gap-1.5">
                        <Download size={14} /> PDF
                    </button>
                    <button onClick={handleSendEmail} disabled={actionLoading} className="btn-secondary h-9 px-3 text-[12px] gap-1.5">
                        <Mail size={14} /> {actionLoading ? 'Sending…' : 'Email'}
                    </button>
                    {!isPaid && !isQuotation && (
                        <button onClick={handleSendReminder} disabled={actionLoading} className="inline-flex items-center justify-center gap-1.5 h-9 px-3.5 rounded-lg bg-[#fff2e5] text-[#c2410c] text-[12px] font-medium hover:bg-[#ffe5cc] transition-colors">
                            <Clock size={14} /> {actionLoading ? 'Sending…' : 'Remind'}
                        </button>
                    )}
                    <button onClick={handleDuplicate} disabled={actionLoading} className="btn-secondary h-9 px-3 text-[12px] gap-1.5">
                        <Copy size={14} /> Duplicate
                    </button>
                    {!isPaid && invoice.status !== 'cancelled' && (
                        <Link
                            href={`/invoices/${params.id}/edit`}
                            className="btn-secondary h-9 px-3 text-[12px] gap-1.5"
                        >
                            <Edit size={14} /> Edit
                        </Link>
                    )}
                    {isQuotation && invoice.status !== 'accepted' && (
                        <button onClick={handleConvertToInvoice} disabled={actionLoading} className="btn-primary h-9 px-3.5 text-[12px] gap-1.5">
                            <Receipt size={14} /> {actionLoading ? 'Converting…' : 'Convert to invoice'}
                        </button>
                    )}
                    {!isPaid && !isQuotation && (
                        <button onClick={() => setShowPaymentModal(true)} className="inline-flex items-center justify-center gap-1.5 h-9 px-4 rounded-lg bg-[#15803d] text-white text-[12px] font-medium shadow-[0_6px_14px_-4px_rgba(21,128,61,0.42)] hover:bg-[#166534] transition-colors">
                            <DollarSign size={14} /> Record payment
                        </button>
                    )}
                </div>
            </div>

            {/* Segmented Pill Tabs */}
            <div className="ent-seg-tabs">
                <button
                    type="button"
                    data-active={activeTab === 'details'}
                    onClick={() => setActiveTab('details')}
                    className="ent-seg-tab px-4"
                >
                    Details
                </button>
                <button
                    type="button"
                    data-active={activeTab === 'activity'}
                    onClick={() => setActiveTab('activity')}
                    className="ent-seg-tab px-4 inline-flex items-center gap-1.5"
                >
                    <Activity size={13} />
                    Activity log
                </button>
            </div>

            {activeTab === 'activity' ? (
                <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                    <div className="lg:col-span-3">
                        <InvoiceActivityLog invoiceId={params.id} />
                    </div>
                    <div className="space-y-4">
                        <div className="ent-card p-5 space-y-4">
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <Activity size={14} className="text-[#111827]" /> Engagement
                            </h3>
                            <div className="space-y-3">
                                <div>
                                    <p className="text-[12px] text-[#64748b]">Total views</p>
                                    <p className="text-2xl font-semibold text-[#0f172a] tabular-nums">{invoice.viewCount || 0}</p>
                                </div>
                                {invoice.lastViewedAt && (
                                    <div>
                                        <p className="text-[12px] text-[#64748b]">Last viewed</p>
                                        <p className="text-[13px] font-medium text-[#0f172a] tabular-nums">{formatDateTime(invoice.lastViewedAt)}</p>
                                    </div>
                                )}
                            </div>
                        </div>
                    </div>
                </div>
            ) : (

                <div className="grid grid-cols-1 lg:grid-cols-4 gap-4">
                    {/* Slide 12 Paper Invoice Document */}
                    <div className="lg:col-span-3 space-y-4">
                        <div className="ent-card p-6 md:p-8 bg-white/[0.92]">
                                {/* Branding & Dates */}
                                <div className="flex flex-col md:flex-row justify-between items-start gap-6 border-b border-slate-900/[0.06] pb-6 mb-6">
                                    <div className="flex items-center gap-3.5">
                                        <div className="w-11 h-11 bg-[#111827] rounded-xl flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)]">
                                            <FileText size={20} className="text-white" />
                                        </div>
                                        <div>
                                            <p className="text-[11.5px] font-medium text-[#64748b]">Invoice number</p>
                                            <h2 className="text-[22px] font-semibold tracking-[-0.025em] text-[#0f172a] mt-0.5 tabular-nums">{invoice.invoiceNumber}</h2>
                                        </div>
                                    </div>
                                    <div className="flex flex-wrap gap-6 bg-[#f8fafc] border border-slate-900/[0.06] rounded-xl px-4 py-3">
                                        <div className="space-y-0.5">
                                            <p className="text-[11px] font-medium text-[#64748b]">Issue date</p>
                                            <p className="text-[13px] font-semibold text-[#0f172a] tabular-nums">{formatDate(invoice.invoiceDate, { dateStyle: 'medium' })}</p>
                                        </div>
                                        <div className="w-px bg-slate-900/[0.08]" aria-hidden="true" />
                                        <div className="space-y-0.5">
                                            <p className="text-[11px] font-medium text-[#64748b]">Due date</p>
                                            <p className={`text-[13px] font-semibold tabular-nums ${new Date(invoice.dueDate) < new Date() && !isPaid ? 'text-[#be123c]' : 'text-[#0f172a]'}`}>
                                                {formatDate(invoice.dueDate, { dateStyle: 'medium' })}
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {/* Slide 12 Tinted Parties & Payment Summary Bar */}
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-7">
                                    <div className="rounded-xl bg-[#f8fafc] border border-slate-900/[0.05] p-5">
                                        <h3 className="text-[11.5px] font-medium text-[#64748b] mb-2.5">Bill to</h3>
                                        <div className="space-y-2.5">
                                            <div>
                                                <p className="text-[15.5px] font-semibold text-[#0f172a] leading-snug">{invoice.client.name}</p>
                                                <p className="text-[11.5px] text-[#64748b] mt-0.5">Reg no: {invoice.client.registrationNumber || 'N/A'}</p>
                                            </div>
                                            <div className="space-y-1 pt-1">
                                                <p className="text-[12.5px] text-[#334155] flex items-center gap-2"><Mail size={13.5} className="text-[#64748b]" /> {invoice.client.email}</p>
                                                <p className="text-[12.5px] text-[#334155] flex items-center gap-2"><Printer size={13.5} className="text-[#64748b]" /> {invoice.client.phone || '—'}</p>
                                            </div>
                                        </div>
                                    </div>
                                    <div className="rounded-xl ent-hero-tint p-5 border border-white shadow-[var(--shadow-sm)] flex flex-col justify-between">
                                        <h3 className="text-[11.5px] font-medium text-[#64748b] mb-2.5">Payment summary</h3>
                                        <div className="space-y-2 tabular-nums">
                                            <div className="flex justify-between items-center text-[13px]">
                                                <span className="text-[#475569]">Invoice total</span>
                                                <span className="font-semibold text-[#0f172a]">{formatCurrency(invoice.total)}</span>
                                            </div>
                                            <div className="flex justify-between items-center text-[13px]">
                                                <span className="text-[#475569]">Paid amount</span>
                                                <span className="font-semibold text-[#15803d]">{formatCurrency(invoice.paidAmount)}</span>
                                            </div>
                                            <div className="pt-2.5 border-t border-slate-900/[0.08] flex justify-between items-baseline">
                                                <span className="text-[12.5px] font-medium text-[#0f172a]">Balance due</span>
                                                <span className={`text-[22px] font-semibold tracking-[-0.025em] ${Number(invoice.total) - Number(invoice.paidAmount) > 0 ? 'text-[#be123c]' : 'text-[#15803d]'}`}>
                                                    {formatCurrency(Number(invoice.total) - Number(invoice.paidAmount))}
                                                </span>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                {/* Line Items */}
                                <div className="mb-7">
                                    <h3 className="text-[13.5px] font-semibold text-[#0f172a] mb-3">Line items</h3>
                                    <div className="ent-table-container hidden md:block rounded-xl border border-slate-900/[0.06] overflow-hidden">
                                        <table className="ent-table">
                                            <thead>
                                                <tr>
                                                    <th className="text-left">Description</th>
                                                    <th className="text-left">HSN/SAC</th>
                                                    <th className="text-center">Qty</th>
                                                    <th className="text-center">UoM</th>
                                                    <th className="text-right">
                                                        Unit rate {invoice.isTaxInclusive && <span className="text-[10.5px] text-[#15803d] font-medium">(incl. tax)</span>}
                                                    </th>
                                                    <th className="text-right">Disc %</th>
                                                    <th className="text-right">Amount</th>
                                                </tr>
                                            </thead>
                                            <tbody>
                                                {invoice.items.map((item: any) => (
                                                    <tr key={item.id}>
                                                        <td className="font-medium text-[#0f172a] text-left">{item.description}</td>
                                                        <td className="font-mono text-[12px] text-[#64748b]">{item.hsnSacCode || '—'}</td>
                                                        <td className="text-center font-medium text-[#334155] tabular-nums">{Number(item.quantity)}</td>
                                                        <td className="text-center text-[#64748b]">{item.unit || '—'}</td>
                                                        <td className="text-right font-medium text-[#334155] tabular-nums">{formatCurrency(item.rate)}</td>
                                                        <td className="text-right font-medium text-[#be123c] tabular-nums">{Number(item.discount) > 0 ? `${Number(item.discount)}%` : '—'}</td>
                                                        <td className="text-right font-semibold text-[#0f172a] tabular-nums">{formatCurrency(item.amount)}</td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                            <tfoot>
                                                <tr className="bg-[#f8fafc] border-t border-slate-900/[0.07]">
                                                    <td colSpan={6} className="py-3.5 px-4 text-right text-[12.5px] font-medium text-[#475569]">Total amount</td>
                                                    <td className="py-3.5 px-4 text-right font-semibold text-[17px] text-[#0f172a] tabular-nums">{formatCurrency(invoice.total)}</td>
                                                </tr>
                                            </tfoot>
                                        </table>
                                    </div>

                                    {/* Mobile card layout (< md): same line items and total as the table */}
                                    <ul className="md:hidden divide-y divide-[#e8edf3] rounded-xl border border-[#dce3ec] px-3" aria-label="Invoice line items">
                                        {invoice.items.map((item: any) => (
                                            <li key={item.id} className="py-3 space-y-1.5">
                                                <div className="flex items-start justify-between gap-3">
                                                    <p className="font-semibold text-[#0f172a] text-[13px] min-w-0">{item.description}</p>
                                                    <p className="font-bold text-[#0f172a] text-[13px] tabular-nums shrink-0">{formatCurrency(item.amount)}</p>
                                                </div>
                                                <p className="text-[11px] font-mono text-[#64748b]">HSN/SAC: {item.hsnSacCode || '—'}</p>
                                                <dl className="grid grid-cols-4 gap-x-2 text-[11.5px]">
                                                    <div>
                                                        <dt className="text-[#64748b]">Qty</dt>
                                                        <dd className="font-semibold text-[#334155] tabular-nums">{Number(item.quantity)}</dd>
                                                    </div>
                                                    <div>
                                                        <dt className="text-[#64748b]">UoM</dt>
                                                        <dd className="font-medium text-[#334155]">{item.unit || '—'}</dd>
                                                    </div>
                                                    <div>
                                                        <dt className="text-[#64748b]">Rate</dt>
                                                        <dd className="font-medium text-[#334155] tabular-nums">{formatCurrency(item.rate)}</dd>
                                                    </div>
                                                    <div>
                                                        <dt className="text-[#64748b]">Disc</dt>
                                                        <dd className="font-medium text-rose-600 tabular-nums">{Number(item.discount) > 0 ? `${Number(item.discount)}%` : '—'}</dd>
                                                    </div>
                                                </dl>
                                            </li>
                                        ))}
                                        <li className="py-3 flex items-center justify-between gap-3 bg-[#f8fafc] -mx-3 px-3 rounded-b-xl">
                                            <span className="text-[12.5px] font-medium text-[#334155]">Total amount</span>
                                            <span className="font-semibold text-[17px] text-[#0f172a] tabular-nums">{formatCurrency(invoice.total)}</span>
                                        </li>
                                    </ul>
                                </div>

                                {/* Detailed Financial Summary */}
                                <div className="flex justify-end mb-8 pt-5 border-t border-slate-900/[0.06]">
                                    <div className="w-full md:w-1/2 lg:w-1/3 space-y-2.5">
                                        <div className="flex justify-between text-[13px] text-[#475569]">
                                            <span className="font-medium text-[#64748b]">{invoice.isTaxInclusive ? 'Subtotal (taxable)' : 'Subtotal'}</span>
                                            <span className="font-semibold text-[#0f172a] tabular-nums">{formatCurrency(subtotal)}</span>
                                        </div>

                                        {(() => {
                                            const itemDiscounts = invoice.items.reduce((acc: number, item: any) => {
                                                const gross = Number(item.quantity) * Number(item.rate);
                                                let totalTaxPercent = 0;
                                                (item.appliedTaxes || []).forEach((t: any) => {
                                                    totalTaxPercent += Number(t.percentage || 0);
                                                });
                                                const baseGross = invoice.isTaxInclusive && totalTaxPercent > 0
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
                                                            <span className="font-semibold tabular-nums">{formatCurrency(subtotal - itemDiscounts)}</span>
                                                        </div>
                                                    </>
                                                );
                                            }
                                            return null;
                                        })()}

                                        {(() => {
                                            const hasTax = totalTax > 0 || Object.keys(taxBreakdown).length > 0;
                                            if (!hasTax) return null;

                                            return (
                                                <>
                                                    <div className="flex justify-between text-[13px]">
                                                        <span className="font-medium text-[#64748b]">Total tax</span>
                                                        <span className="font-semibold text-[#15803d] tabular-nums">{formatCurrency(totalTax)}</span>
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

                                        {Number(invoice.discount) > 0 && (
                                            <div className="flex justify-between text-[13px]">
                                                <span className="font-medium text-[#64748b]">Additional discount</span>
                                                <span className="font-semibold text-[#be123c] tabular-nums">-{formatCurrency(invoice.discount)}</span>
                                            </div>
                                        )}

                                        <div className="pt-3 border-t border-slate-900/[0.12] flex justify-between items-center text-[#0f172a] mt-2">
                                            <span className="text-[13.5px] font-semibold">Total</span>
                                            <span className="text-[20px] font-semibold tracking-[-0.02em] tabular-nums">{formatCurrency(invoice.total)}</span>
                                        </div>
                                    </div>
                                </div>

                                {/* Payment History */}
                                {invoice.payments && invoice.payments.length > 0 && (
                                    <div className="mb-7">
                                        <h3 className="text-[13px] font-semibold text-[#0f172a] mb-3">Payment history</h3>
                                        <div className="ent-table-container rounded-xl border border-[#dce3ec] overflow-hidden">
                                            <table className="ent-table">
                                                <thead>
                                                    <tr>
                                                        <th className="text-left">Date</th>
                                                        <th className="text-left">Method</th>
                                                        <th className="text-left">Transaction ID</th>
                                                        <th className="text-right">Amount</th>
                                                        <th className="w-10"></th>
                                                    </tr>
                                                </thead>
                                                <tbody>
                                                    {invoice.payments.map((payment: any) => (
                                                        <tr key={payment.id} className="group">
                                                            <td className="font-medium text-[#0f172a] tabular-nums">
                                                                {formatDate(payment.paymentDate || payment.createdAt)}
                                                            </td>
                                                            <td className="text-[#334155] capitalize">{payment.paymentMethod?.replace('-', ' ')}</td>
                                                            <td className="font-mono text-[12px] text-[#64748b]">{payment.transactionId || '—'}</td>
                                                            <td className="text-right font-semibold text-emerald-700 tabular-nums">{formatCurrency(payment.amount)}</td>
                                                            <td className="text-center">
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleDeletePayment(payment.id)}
                                                                    disabled={actionLoading}
                                                                    className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#64748b] hover:text-[#be123c] hover:bg-[#fdecec] opacity-75 group-hover:opacity-100 transition-colors"
                                                                    title="Delete payment record"
                                                                    aria-label="Delete payment record"
                                                                >
                                                                    <Trash2 size={13} aria-hidden="true" />
                                                                </button>
                                                            </td>
                                                        </tr>
                                                    ))}
                                                </tbody>
                                            </table>
                                        </div>
                                    </div>
                                )}

                                 {/* Notes & Terms */}
                                 {(invoice.notes || invoice.terms || invoice.customPaymentUrl) && (
                                     <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-6 border-t border-slate-900/[0.06]">
                                         {invoice.customPaymentUrl && (
                                             <div className="space-y-1.5 md:col-span-2">
                                                 <h4 className="text-[12px] font-medium text-[#64748b] flex items-center gap-1.5">
                                                     <CreditCard size={13.5} className="text-[#111827]" />
                                                     Payment URL
                                                 </h4>
                                                 <div className="bg-[#f8fafc] border border-slate-900/[0.06] rounded-xl p-3 text-xs flex justify-between items-center gap-4">
                                                     <a
                                                         href={invoice.customPaymentUrl}
                                                         target="_blank"
                                                         rel="noopener noreferrer"
                                                         className="font-mono text-[12px] text-[#0f172a] hover:underline break-all select-all font-medium"
                                                     >
                                                         {invoice.customPaymentUrl}
                                                     </a>
                                                 </div>
                                             </div>
                                         )}
                                         {invoice.notes && (
                                             <div className="space-y-1.5">
                                                 <h4 className="text-[12px] font-medium text-[#64748b] flex items-center gap-1.5">
                                                     <Info size={13.5} className="text-[#111827]" />
                                                     Notes
                                                 </h4>
                                                 <p className="text-[12.5px] text-[#334155] bg-[#f8fafc] p-3.5 rounded-xl leading-relaxed border border-slate-900/[0.05]">
                                                     {invoice.notes}
                                                 </p>
                                             </div>
                                         )}
                                         {invoice.terms && (
                                             <div className="space-y-1.5">
                                                 <h4 className="text-[12px] font-medium text-[#64748b] flex items-center gap-1.5">
                                                     <ShieldCheck size={13.5} className="text-[#64748b]" />
                                                     Terms &amp; conditions
                                                 </h4>
                                                 <p className="text-[12.5px] text-[#475569] bg-[#f8fafc] p-3.5 rounded-xl leading-relaxed border border-slate-900/[0.05]">
                                                     {invoice.terms}
                                                 </p>
                                             </div>
                                         )}
                                     </div>
                                 )}
                        </div>
                    </div>

                    {/* Right Sidebar Context */}
                    <div className="space-y-4">
                        <div className="ent-card p-5 space-y-4">
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <Clock size={14} className="text-[#111827]" /> Audit trail
                            </h3>
                            <div className="space-y-5 relative ml-2 before:absolute before:left-0 before:top-2 before:bottom-2 before:w-[1.5px] before:bg-slate-900/[0.1]">
                                <div className="relative pl-5">
                                    <div className="absolute left-[-4px] top-1 w-2.5 h-2.5 rounded-full bg-[#111827] ring-4 ring-white" />
                                    <div>
                                        <p className="text-[12.5px] font-medium text-[#0f172a]">Last updated</p>
                                        <p className="text-[11.5px] text-[#64748b] tabular-nums mt-0.5">{formatDateTime(invoice.updatedAt)}</p>
                                    </div>
                                </div>
                                <div className="relative pl-5">
                                    <div className="absolute left-[-4px] top-1 w-2.5 h-2.5 rounded-full bg-slate-300 ring-4 ring-white" />
                                    <div>
                                        <p className="text-[12.5px] font-medium text-[#475569]">Created</p>
                                        <p className="text-[11.5px] text-[#64748b] tabular-nums mt-0.5">{formatDateTime(invoice.createdAt)}</p>
                                    </div>
                                </div>
                            </div>
                        </div>

                        <div className="ent-card p-4 space-y-2">
                            {invoice.isPublicEnabled && (
                                <button
                                    onClick={handleRevokeLink}
                                    className="w-full flex items-center justify-center gap-2 text-[12.5px] font-medium text-[#be123c] bg-[#fdecec] hover:bg-[#fbdada] transition-colors py-2 rounded-lg"
                                >
                                    <XCircle size={14} /> Revoke public link
                                </button>
                            )}
                            {invoice.status === 'draft' ? (
                                <button
                                    onClick={() => setShowDeleteConfirm(true)}
                                    className="w-full flex items-center justify-center gap-2 text-[12.5px] font-medium text-[#be123c] bg-white hover:bg-[#fdecec] border border-slate-900/[0.08] rounded-lg transition-colors py-2"
                                >
                                    <Trash2 size={14} /> Delete draft
                                </button>
                            ) : invoice.status !== 'cancelled' ? (
                                <button
                                    onClick={() => setShowCancelConfirm(true)}
                                    className="w-full flex items-center justify-center gap-2 text-[12.5px] font-medium text-[#c2410c] bg-[#fff2e5] hover:bg-[#ffe5cc] rounded-lg transition-colors py-2"
                                >
                                    <Ban size={14} /> Cancel invoice (GST)
                                </button>
                            ) : (
                                <div className="text-center py-2">
                                    <span className="ent-badge ent-badge-danger">Cancelled</span>
                                    {invoice.cancelledReason && (
                                        <p className="text-[11.5px] text-[#64748b] mt-1.5">{invoice.cancelledReason}</p>
                                    )}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* Record Payment Modal */}
            <Dialog
                isOpen={showPaymentModal}
                onClose={() => setShowPaymentModal(false)}
                title="Record payment"
                subtitle={`Apply payment to ${invoice.invoiceNumber}`}
                icon={<DollarSign size={16} />}
                maxWidth="md"
            >
                        <div className="space-y-4">
                            <div className="ent-form-group">
                                <label className="ent-label">Amount</label>
                                <div className="relative">
                                    <div className="absolute left-3 top-1/2 -translate-y-1/2 font-semibold text-[#64748b] text-[12.5px]">{invoice.currency}</div>
                                    <input
                                        type="number"
                                        value={paymentData.amount}
                                        onChange={e => setPaymentData({ ...paymentData, amount: Number(e.target.value) })}
                                        className="ent-input w-full pl-12 font-semibold text-[16px] tabular-nums h-11"
                                    />
                                </div>
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Payment date</label>
                                <input
                                    type="date"
                                    value={paymentData.paymentDate}
                                    onChange={e => setPaymentData({ ...paymentData, paymentDate: e.target.value })}
                                    className="ent-input w-full h-10"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label className="ent-label">Payment method</label>
                                <div className="grid grid-cols-2 gap-2">
                                    {['bank-transfer', 'cash', 'upi', 'cheque'].map((method) => (
                                        <button
                                            key={method}
                                            type="button"
                                            onClick={() => setPaymentData({ ...paymentData, method })}
                                            className={`py-2 px-3 rounded-lg border text-[12.5px] font-medium capitalize transition-colors ${
                                                paymentData.method === method
                                                    ? 'border-[#111827] bg-[#111827] text-white shadow-[0_6px_14px_-4px_rgba(17,24,39,0.4)]'
                                                    : 'border-slate-900/[0.1] bg-white text-[#475569] hover:bg-[#f8fafc]'
                                            }`}
                                        >
                                            {method.replace('-', ' ')}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        </div>
                        <div className="flex gap-2 justify-end pt-4 border-t border-[#e8edf3] mt-5">
                            <button
                                onClick={() => setShowPaymentModal(false)}
                                className="btn-secondary"
                            >
                                Cancel
                            </button>
                            <button
                                onClick={handleRecordPayment}
                                disabled={actionLoading}
                                className="btn-primary"
                            >
                                {actionLoading ? 'Saving…' : 'Save payment'}
                            </button>
                        </div>
            </Dialog>

            <ConfirmDialog
                isOpen={showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(false)}
                onConfirm={handleDelete}
                title="Delete draft invoice"
                message="This will permanently remove this draft invoice. This action cannot be undone."
                type="danger"
                confirmText="Delete invoice"
            />

            <ConfirmDialog
                isOpen={showCancelConfirm}
                onClose={() => setShowCancelConfirm(false)}
                onConfirm={handleCancel}
                title="Cancel Invoice for GST"
                message="This will mark the invoice as cancelled. The invoice number will be permanently reserved for GST compliance and cannot be reused. The invoice will appear as cancelled in your GSTR-1 filing. Continue?"
                type="warning"
                confirmText="Cancel Invoice"
                cancelText="Go Back"
            />
        </div>
    );
}
