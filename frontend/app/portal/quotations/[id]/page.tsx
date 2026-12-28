'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import AlertDialog from '@/components/ui/AlertDialog';
import { ErrorState } from '@/components/ui/ErrorState';
import { CheckCircle2, ArrowLeft, Download, XCircle, ShieldAlert, ShieldCheck, Info } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useIsMainClient } from '@/lib/portal-access';
import { useTheme } from '@/context/ThemeContext';
import { formatCurrency, formatDate } from '@/lib/format';

import dynamic from 'next/dynamic';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const SignaturePad = dynamic(() => import('@/components/SignaturePad'), {
  ssr: false,
  loading: () => <div className="h-40 w-full animate-pulse rounded-md bg-slate-100" />,
});

export default function QuotationDetails({ params }: { params: { id: string } }) {
    const router = useRouter();
    const toast = useToast();
    const isMain = useIsMainClient();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [quotation, setQuotation] = useState<any>(null);
    const money = (value: number | string | null | undefined) => formatCurrency(value, quotation?.currency || 'INR');
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [submitting, setSubmitting] = useState(false);

    // Form state
    const [showAcceptForm, setShowAcceptForm] = useState(false);
    const [showRejectForm, setShowRejectForm] = useState(false);
    const [signature, setSignature] = useState('');
    const [email, setEmail] = useState('');
    const [name, setName] = useState('');
    const [comments, setComments] = useState('');
    const [termsAccepted, setTermsAccepted] = useState(false);

    // Alert dialog state
    const [alertDialog, setAlertDialog] = useState<{
        isOpen: boolean;
        type: 'success' | 'error' | 'warning' | 'info';
        title?: string;
        message: string;
    }>({ isOpen: false, type: 'info', message: '' });

    const loadQuotation = async () => {
        if (!isMain) return;
        try {
            setLoading(true);
            setLoadError('');
            const res: any = await api.get(`/portal/quotations/${params.id}`);
            setQuotation(res.data.quotation);
            try {
                const raw = localStorage.getItem('user');
                if (raw) {
                    const user = JSON.parse(raw);
                    setName((prev) => prev || user?.name || '');
                    setEmail((prev) => prev || user?.email || '');
                }
            } catch { /* ignore malformed session */ }
        } catch (err: any) {
            setLoadError(err?.response?.data?.error || 'Failed to load quotation');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        loadQuotation();
    }, [params.id, isMain]);

    const handleAccept = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!signature) {
            toast.error('Please provide your signature');
            return;
        }
        if (!termsAccepted) {
            toast.error('Please accept the terms and conditions');
            return;
        }

        try {
            setSubmitting(true);
            await api.post(`/portal/quotations/${params.id}/accept`, {
                signature, email, name, comments
            });
            await loadQuotation();
            setShowAcceptForm(false);
            setAlertDialog({
                isOpen: true,
                type: 'success',
                title: 'Success',
                message: 'Quotation accepted successfully!'
            });
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to accept quotation');
        } finally {
            setSubmitting(false);
        }
    };

    const handleReject = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSubmitting(true);
            await api.post(`/portal/quotations/${params.id}/reject`, {
                email, name, comments
            });
            await loadQuotation();
            setShowRejectForm(false);
            setAlertDialog({
                isOpen: true,
                type: 'info',
                title: 'Declined',
                message: 'Quotation declined.'
            });
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to reject quotation');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDownloadPdf = async () => {
        try {
            const response = await api.get(`/portal/quotations/${params.id}/pdf`, {
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `Quotation-${quotation.quotationNumber}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (error) {
            toast.error('PDF download failed');
        }
    };

    if (loading) return (
        <div className="animate-pulse space-y-6">
            <div className="h-8 w-32 bg-slate-100 rounded mb-4"></div>
            <div className="flex flex-col md:flex-row gap-6">
                <div className="flex-1 space-y-6">
                    <div className="h-96 bg-slate-100 rounded-lg w-full"></div>
                </div>
                <div className="w-full md:w-80 space-y-6">
                    <div className="h-32 bg-slate-100 rounded-lg w-full"></div>
                </div>
            </div>
        </div>
    );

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

    if (loadError || !quotation) return <ErrorState message={loadError || 'Quotation not found'} onRetry={loadQuotation} />;

    const isAccepted = !!quotation.clientAcceptedAt;
    const isRejected = !!quotation.clientRejectedAt;
    const canRespond = !isAccepted && !isRejected && (quotation.status === 'sent' || quotation.status === 'viewed');
    const safeQuoteItems = Array.isArray(quotation.items) ? quotation.items : [];

    const getStatusColor = (status: string) => {
        if (status === 'accepted') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
        if (status === 'rejected') return 'text-rose-700 bg-rose-50 border-rose-200';
        if (status === 'expired') return 'text-slate-600 bg-slate-50 border-slate-200';
        return 'text-amber-700 bg-amber-50 border-amber-200';
    };

    return (
        <div className={`animate-fade-in space-y-6 pb-12${isGlass ? ' portal-page' : ''}`}>
            {/* Status Banners */}
            {isAccepted && (
                <div className="bg-emerald-50 border border-emerald-100 rounded-md p-4 flex items-center justify-between shadow-sm">
                    <div className="flex items-center text-emerald-900">
                        <CheckCircle2 className="w-5 h-5 mr-3 text-emerald-500" />
                        <div>
                            <p className="font-bold text-sm">Quotation Accepted</p>
                            <p className="text-xs text-emerald-700 mt-0.5">Accepted on {formatDate(quotation.clientAcceptedAt)}</p>
                        </div>
                    </div>
                </div>
            )}

            {isRejected && (
                <div className="bg-rose-50 border border-rose-100 rounded-md p-4 flex items-center text-rose-900 shadow-sm">
                    <XCircle className="w-5 h-5 mr-3 text-rose-500" />
                    <div>
                        <p className="font-bold text-sm">Quotation Declined</p>
                        <p className="text-xs text-rose-700 mt-0.5">Declined on {formatDate(quotation.clientRejectedAt)}</p>
                    </div>
                </div>
            )}

            <button
                onClick={() => router.back()}
                className="flex items-center text-sm font-medium text-slate-500 hover:text-slate-900 transition-colors mb-4"
            >
                <ArrowLeft size={16} className="mr-1" />
                Back to Quotations
            </button>

            <div className="flex flex-col md:flex-row gap-6">
                {/* Main Content */}
                <div className="flex-1 space-y-6">
                    <div className="ent-card p-0 overflow-hidden">
                        {/* Header */}
                        <div className="p-6 border-b border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-slate-50/50">
                            <div>
                                <h1 className="text-xl md:text-2xl font-black text-slate-900 tracking-tight uppercase">QUOTATION</h1>
                                <p className="text-[10px] font-black text-slate-400 mt-1 uppercase tracking-widest leading-none">#{quotation.quotationNumber}</p>
                            </div>
                            <div className={`px-2.5 py-1 rounded-md text-[9px] font-black uppercase tracking-widest border ${getStatusColor(quotation.status)}`}>
                                {quotation.status}
                            </div>
                        </div>

                        {/* Details */}
                        <div className="p-5 grid grid-cols-1 sm:grid-cols-2 gap-6 sm:gap-8">
                            <div>
                                <h3 className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1.5 leading-none">Prepared For</h3>
                                <p className="text-xs font-black text-slate-900 leading-none">{quotation.lead?.name || 'Client'}</p>
                                <p className="text-[10px] text-slate-500 mt-1">{quotation.lead?.company || ''}</p>
                                <p className="text-[10px] text-slate-400">{quotation.lead?.email || ''}</p>
                            </div>
                            <div className="sm:text-right">
                                <h3 className="text-[9px] font-black text-slate-400 uppercase tracking-widest mb-1.5 leading-none">Dates</h3>
                                <p className="text-[11px] font-bold text-slate-700">
                                    <span className="text-slate-400 mr-2 uppercase text-[9px]">Date:</span>
                                    {formatDate(quotation.quotationDate)}
                                </p>
                                {quotation.validUntil && (
                                    <p className="text-[11px] font-bold text-slate-700 mt-1">
                                        <span className="text-slate-400 mr-2 uppercase text-[9px]">Valid Until:</span>
                                        {formatDate(quotation.validUntil)}
                                    </p>
                                )}
                            </div>
                        </div>

                        {/* Items Table (Desktop) */}
                        <div className="hidden md:block border-t border-slate-100 ent-table-container">
                            <table className="w-full text-left text-xs">
                                <thead className="bg-slate-50">
                                    <tr>
                                        <th className="px-6 py-3 text-[11px] font-semibold text-slate-600">Description</th>
                                        <th className="px-4 py-3 text-[11px] font-semibold text-slate-600 text-center">HSN/SAC</th>
                                        <th className="px-4 py-3 text-[11px] font-semibold text-slate-600 text-center">Qty</th>
                                        <th className="px-4 py-3 text-[11px] font-semibold text-slate-600 text-center">UoM</th>
                                        <th className="px-6 py-3 text-[11px] font-semibold text-slate-600 text-right">Rate</th>
                                        <th className="px-4 py-3 text-[11px] font-semibold text-slate-600 text-center">Disc %</th>
                                        <th className="px-6 py-3 text-[11px] font-semibold text-slate-600 text-right w-32">Tax</th>
                                        <th className="px-6 py-3 text-[11px] font-semibold text-slate-600 text-right">Amount</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-slate-100">
                                    {safeQuoteItems.map((item: any, i: number) => (
                                        <tr key={i}>
                                            <td className="px-6 py-4">
                                                <div className="text-xs font-bold text-slate-900">{item.description}</div>
                                            </td>
                                            <td className="px-4 py-4 text-center text-slate-500 font-bold">{item.hsnSacCode || '--'}</td>
                                            <td className="px-4 py-4 text-center text-slate-600 font-bold">{Number(item.quantity)}</td>
                                            <td className="px-4 py-4 text-center text-slate-500 font-bold uppercase">{item.unit || '-'}</td>
                                            <td className="px-6 py-4 text-right font-bold text-slate-600">
                                                {money(Number(item.unitPrice))}
                                            </td>
                                            <td className="px-4 py-4 text-center font-black text-rose-500 italic">
                                                {Number(item.discount) > 0 ? `${Number(item.discount)}%` : '-'}
                                            </td>
                                            <td className="px-6 py-4 text-right">
                                                <div className="flex flex-col items-end gap-1">
                                                    {(item.appliedTaxes && item.appliedTaxes.length > 0) ? (
                                                        item.appliedTaxes.map((t: any, i: number) => (
                                                            <span key={i} className="text-slate-500 font-medium">
                                                                {t.name} <span className="text-slate-400">({Number(t.percentage)}%)</span>
                                                            </span>
                                                        ))
                                                    ) : (
                                                        <span className="text-slate-300">-</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="px-6 py-4 text-right font-black text-slate-900">
                                                {money(Number(item.quantity) * Number(item.unitPrice) * (1 - Number(item.discount || 0) / 100))}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Items List (Mobile) */}
                        <ul className="md:hidden border-t border-slate-100 divide-y divide-slate-100" aria-label="Quotation line items">
                            {safeQuoteItems.length === 0 ? (
                                <li className="p-4 text-xs text-slate-500 text-center">No line items.</li>
                            ) : (
                                safeQuoteItems.map((item: any, i: number) => {
                                    const amount = Number(item.quantity) * Number(item.unitPrice) * (1 - Number(item.discount || 0) / 100);
                                    return (
                                        <li key={i} className="p-4 space-y-2">
                                            <div className="flex items-start justify-between gap-3">
                                                <div className="min-w-0">
                                                    <p className="text-xs font-semibold text-slate-900 break-words">{item.description}</p>
                                                    {item.hsnSacCode && (
                                                        <p className="text-[11px] text-slate-500 mt-0.5">HSN/SAC: {item.hsnSacCode}</p>
                                                    )}
                                                </div>
                                                <span className="text-xs font-semibold text-slate-900 shrink-0 tabular-nums">{money(amount)}</span>
                                            </div>
                                            <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-[11px] text-slate-600">
                                                <div className="flex justify-between gap-2">
                                                    <dt className="text-slate-400">Qty</dt>
                                                    <dd className="font-medium tabular-nums">{Number(item.quantity)}{item.unit ? ` ${String(item.unit).toUpperCase()}` : ''}</dd>
                                                </div>
                                                <div className="flex justify-between gap-2">
                                                    <dt className="text-slate-400">Rate</dt>
                                                    <dd className="font-medium tabular-nums">{money(Number(item.unitPrice))}</dd>
                                                </div>
                                                {Number(item.discount) > 0 && (
                                                    <div className="flex justify-between gap-2">
                                                        <dt className="text-slate-400">Disc</dt>
                                                        <dd className="font-medium text-rose-600 tabular-nums">{Number(item.discount)}%</dd>
                                                    </div>
                                                )}
                                                {item.appliedTaxes && item.appliedTaxes.length > 0 && (
                                                    <div className="col-span-2 flex flex-wrap gap-1 pt-0.5">
                                                        {item.appliedTaxes.map((t: any, ti: number) => (
                                                            <span key={ti} className="rounded bg-slate-100 px-1.5 py-0.5 text-[11px] text-slate-600">
                                                                {t.name} ({Number(t.percentage)}%)
                                                            </span>
                                                        ))}
                                                    </div>
                                                )}
                                            </dl>
                                        </li>
                                    );
                                })
                            )}
                        </ul>

                        {/* Totals Section */}
                        <div className="p-6 bg-slate-50/30 border-t border-slate-100">
                            <div className="flex justify-end">
                                <div className="w-full sm:w-64 space-y-2">
                                    <div className="flex justify-between items-center text-sm">
                                        <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest leading-none">Gross Subtotal:</span>
                                        <span className="text-xs font-black text-slate-900">{money(Number(quotation.subtotal))}</span>
                                    </div>

                                    {(() => {
                                                                                const itemDiscounts = (quotation.items || []).reduce((acc: number, item: any) => {
                                            const gross = Number(item.quantity) * Number(item.unitPrice);
                                            return acc + (gross * (Number(item.discount || 0) / 100));
                                        }, 0);

                                        if (itemDiscounts > 0) {
                                            return (
                                                <>
                                                    <div className="flex justify-between items-center text-sm pt-1">
                                                        <span className="text-[9px] font-black text-rose-400 uppercase tracking-widest leading-none">Item Discounts:</span>
                                                        <span className="text-xs font-black text-rose-600">-{money(itemDiscounts)}</span>
                                                    </div>
                                                    <div className="flex justify-between items-center text-sm pt-1 border-t border-dashed border-slate-200 mt-1 pb-1">
                                                        <span className="text-[9px] font-black text-slate-900 uppercase tracking-widest leading-none">Taxable Amount:</span>
                                                        <span className="text-xs font-black text-slate-900">{money(Number(quotation.subtotal) - itemDiscounts)}</span>
                                                    </div>
                                                </>
                                            );
                                        }
                                        return null;
                                    })()}

                                    {(() => {
                                        const taxBreakdown: Record<string, number> = {};
                                        (quotation.items || []).forEach((item: any) => {
                                            const appliedTaxes = item.appliedTaxes;
                                            if (appliedTaxes && appliedTaxes.length > 0) {
                                                appliedTaxes.forEach((tax: any) => {
                                                    const key = `${tax.name} @${Number(tax.percentage)}%`;
                                                    taxBreakdown[key] = (taxBreakdown[key] || 0) + Number(tax.amount);
                                                });
                                            } else if (Number(item.taxRate || item.tax) > 0) {
                                                const rate = Number(item.taxRate || item.tax);
                                                const amount = (Number(item.quantity) * Number(item.unitPrice || item.rate || 0) * (1 - Number(item.discount || 0) / 100) * rate) / 100;
                                                const key = `Tax @${rate}%`;
                                                taxBreakdown[key] = (taxBreakdown[key] || 0) + amount;
                                            }
                                        });

                                        const hasTax = Number(quotation.tax) > 0 || Object.keys(taxBreakdown).length > 0;
                                        if (!hasTax) return null;

                                        return (
                                            <>
                                                <div className="flex justify-between items-center text-sm pt-1 border-t border-slate-100">
                                                    <span className="text-[9px] font-black text-slate-400 uppercase tracking-widest leading-none">Total Tax:</span>
                                                    <span className="text-xs font-black text-slate-900">{money(Number(quotation.tax))}</span>
                                                </div>
                                                {Object.entries(taxBreakdown).map(([key, amount]) => (
                                                    <div key={key} className="flex justify-between items-center text-[10px] pl-3 border-l-2 border-slate-100 ml-1">
                                                        <span className="text-slate-500 font-bold uppercase tracking-tight text-[8px] italic">{key}:</span>
                                                        <span className="font-bold text-slate-600 italic">
                                                            {money(amount as number)}
                                                        </span>
                                                    </div>
                                                ))}
                                            </>
                                        );
                                    })()}

                                    {Number(quotation.discount) > 0 && (
                                        <div className="flex justify-between items-center text-sm pt-1 border-t border-slate-100">
                                            <span className="text-[9px] font-black text-rose-400 uppercase tracking-widest leading-none">Total Discount:</span>
                                            <span className="text-xs font-black text-rose-600">-{money(Number(quotation.discount))}</span>
                                        </div>
                                    )}

                                    <div className="flex justify-between items-center text-base pt-3 border-t-2 border-slate-900">
                                        <span className="text-xs font-black text-slate-900 uppercase tracking-widest">Total:</span>
                                        <span className="font-black text-emerald-600">{money(Number(quotation.total))}</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Status Sections and Forms */}
                        {(showAcceptForm || showRejectForm) && (
                            <div className="p-8 border-t border-slate-100 bg-slate-50/50">
                                {showAcceptForm && (
                                    <form onSubmit={handleAccept} className="max-w-xl mx-auto space-y-6 animate-in slide-in-from-bottom-4 duration-300">
                                        <div className="flex items-center gap-3 mb-6">
                                            <div className="p-2 bg-emerald-900 rounded-md shadow-lg">
                                                <ShieldCheck className="w-4 h-4 text-white" />
                                            </div>
                                            <div>
                                                <h2 className="text-sm font-black text-slate-900 uppercase tracking-tight leading-none">Accept Quotation</h2>
                                                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Please provide your details and signature</p>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Full Name</label>
                                                <input
                                                    type="text" required value={name} onChange={(e) => setName(e.target.value)}
                                                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-md text-xs font-bold focus:ring-2 focus:ring-emerald-500/10 focus:border-emerald-500 outline-none transition-all"
                                                    placeholder="Enter your name"
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Email Address</label>
                                                <input
                                                    type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                                                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-md text-xs font-bold focus:ring-2 focus:ring-emerald-500/10 focus:border-emerald-500 outline-none transition-all"
                                                    placeholder="Enter your email"
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-1.5">
                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Signature</label>
                                            <div className="bg-white border border-slate-200 rounded-md p-1">
                                                <SignaturePad onSave={setSignature} disabled={submitting} />
                                            </div>
                                        </div>

                                        <div className="space-y-1.5">
                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Comments (Optional)</label>
                                            <textarea
                                                rows={2} value={comments} onChange={(e) => setComments(e.target.value)}
                                                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-xs font-bold focus:ring-2 focus:ring-emerald-500/10 focus:border-emerald-500 outline-none transition-all resize-none"
                                                placeholder="Any additional notes..."
                                            />
                                        </div>

                                        <label className="flex items-center gap-2 cursor-pointer group">
                                            <input
                                                type="checkbox" checked={termsAccepted} onChange={(e) => setTermsAccepted(e.target.checked)}
                                                className="w-3.5 h-3.5 border-slate-300 rounded text-emerald-600 focus:ring-emerald-500"
                                            />
                                            <span className="text-[10px] font-bold text-slate-600 group-hover:text-slate-900 transition-colors">I accept the terms and conditions stated in this quotation.</span>
                                        </label>

                                        <div className="flex gap-3 pt-4 border-t border-slate-100">
                                            <button
                                                type="button" onClick={() => setShowAcceptForm(false)} disabled={submitting}
                                                className="flex-1 h-10 border border-slate-200 text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-slate-50 transition-all disabled:opacity-50"
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="submit" disabled={submitting}
                                                className="flex-1 h-10 bg-emerald-600 text-white text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-200 disabled:opacity-50"
                                            >
                                                {submitting ? 'Processing...' : 'Confirm Acceptance'}
                                            </button>
                                        </div>
                                    </form>
                                )}

                                {showRejectForm && (
                                    <form onSubmit={handleReject} className="max-w-xl mx-auto space-y-6 animate-in slide-in-from-bottom-4 duration-300">
                                        <div className="flex items-center gap-3 mb-6">
                                            <div className="p-2 bg-rose-900 rounded-md shadow-lg">
                                                <Info className="w-4 h-4 text-white" />
                                            </div>
                                            <div>
                                                <h2 className="text-sm font-black text-slate-900 uppercase tracking-tight leading-none">Decline Quotation</h2>
                                                <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-1">Please let us know your feedback</p>
                                            </div>
                                        </div>

                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                                            <div className="space-y-1.5">
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Full Name</label>
                                                <input
                                                    type="text" required value={name} onChange={(e) => setName(e.target.value)}
                                                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-md text-xs font-bold focus:ring-2 focus:ring-rose-500/10 focus:border-rose-500 outline-none transition-all"
                                                />
                                            </div>
                                            <div className="space-y-1.5">
                                                <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Email Address</label>
                                                <input
                                                    type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                                                    className="w-full h-9 px-3 bg-white border border-slate-200 rounded-md text-xs font-bold focus:ring-2 focus:ring-rose-500/10 focus:border-rose-500 outline-none transition-all"
                                                />
                                            </div>
                                        </div>

                                        <div className="space-y-1.5">
                                            <label className="text-[9px] font-black text-slate-400 uppercase tracking-widest ml-1">Reason for Declining</label>
                                            <textarea
                                                rows={4} value={comments} onChange={(e) => setComments(e.target.value)}
                                                className="w-full px-3 py-2 bg-white border border-slate-200 rounded-md text-xs font-bold focus:ring-2 focus:ring-rose-500/10 focus:border-rose-500 outline-none transition-all resize-none"
                                                placeholder="Provide a reason..."
                                            />
                                        </div>

                                        <div className="flex gap-3 pt-4 border-t border-slate-100">
                                            <button
                                                type="button" onClick={() => setShowRejectForm(false)} disabled={submitting}
                                                className="flex-1 h-10 border border-slate-200 text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-slate-50 transition-all disabled:opacity-50"
                                            >
                                                Cancel
                                            </button>
                                            <button
                                                type="submit" disabled={submitting}
                                                className="flex-1 h-10 bg-rose-600 text-white text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-rose-700 transition-all shadow-lg shadow-rose-200 disabled:opacity-50"
                                            >
                                                {submitting ? 'Submitting...' : 'Confirm Decline'}
                                            </button>
                                        </div>
                                    </form>
                                )}
                            </div>
                        )}
                    </div>
                </div>

                {/* Sidebar Actions */}
                <div className="w-full md:w-80 space-y-6">
                    <div className="ent-card p-5 space-y-4">
                        <button
                            onClick={handleDownloadPdf}
                            className="w-full flex items-center justify-center h-10 bg-slate-900 text-white text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-slate-800 transition-all shadow-lg shadow-slate-900/10"
                        >
                            <Download size={14} className="mr-2" />
                            Download PDF
                        </button>

                        {canRespond && !showAcceptForm && !showRejectForm && (
                            <>
                                <div className="h-px bg-slate-100 w-full" />
                                <button
                                    onClick={() => setShowAcceptForm(true)}
                                    className="w-full flex items-center justify-center h-10 bg-emerald-600 text-white text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-emerald-700 transition-all shadow-lg shadow-emerald-200"
                                >
                                    Accept Quotation
                                </button>
                                <button
                                    onClick={() => setShowRejectForm(true)}
                                    className="w-full flex items-center justify-center h-10 border border-rose-200 text-rose-600 text-[10px] font-black uppercase tracking-widest rounded-md hover:bg-rose-50 transition-all"
                                >
                                    Decline
                                </button>
                            </>
                        )}
                    </div>

                    {(quotation.notes || quotation.terms) && (
                        <div className="ent-card p-5 space-y-4">
                            {quotation.notes && (
                                <div>
                                    <h4 className="text-xs font-semibold text-slate-900 mb-1.5">Notes</h4>
                                    <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">{quotation.notes}</p>
                                </div>
                            )}
                            {quotation.terms && (
                                <div>
                                    <h4 className="text-xs font-semibold text-slate-900 mb-1.5">Terms &amp; Conditions</h4>
                                    <p className="text-xs text-slate-600 leading-relaxed whitespace-pre-wrap">{quotation.terms}</p>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>

            <AlertDialog
                isOpen={alertDialog.isOpen}
                onClose={() => setAlertDialog({ ...alertDialog, isOpen: false })}
                type={alertDialog.type}
                title={alertDialog.title}
                message={alertDialog.message}
            />
        </div>
    );
}
