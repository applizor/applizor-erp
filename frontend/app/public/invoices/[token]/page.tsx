'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { getBaseUrl, resolveUrl } from '@/lib/utils/url';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { CheckCircle2, Download, Info, ShieldCheck, ArrowLeft, CreditCard, Send, Clock } from 'lucide-react';
import { useTheme } from '@/context/ThemeContext';
import { formatCurrency as formatCurrencyValue, formatDate } from '@/lib/format';

export default function PublicInvoiceDetails({ params }: { params: { token: string } }) {
    const router = useRouter();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [invoice, setInvoice] = useState<any>(null);
    const [timeline, setTimeline] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [paying, setPaying] = useState(false);

    useEffect(() => {
        // Use the public endpoint
        api.get(`/invoices/public/${params.token}`)
            .then((res: any) => {
                setInvoice(res.data.invoice);
            })
            .catch((err: any) => {
                console.error(err);
                setError(err.response?.data?.error || err.message || 'Failed to load invoice');
            })
            .finally(() => setLoading(false));
    }, [params.token]);

    // ... handleDownloadPdf ...

    // ... formatCurrency ...

    if (loading) return (
        <div className="flex items-center justify-center min-h-screen">
            <LoadingSpinner size="lg" />
        </div>
    );

    if (error) return (
        <div className={`min-h-screen flex items-center justify-center p-4${isGlass ? ' public-token-page' : ''}`}>
            <div className={`ent-card p-8 border-rose-200/70 max-w-md w-full text-center${isGlass ? ' glass-card' : ''}`}>
                <div className="w-14 h-14 bg-[#fdecec] rounded-xl flex items-center justify-center mx-auto mb-4">
                    <Info className="w-7 h-7 text-[#be123c]" />
                </div>
                <h2 className="text-lg font-semibold text-[#0f172a] mb-2">Unable to load invoice</h2>
                <p className="text-sm text-[#475569] mb-5">
                    {error}
                </p>
                <div className="text-xs font-mono text-[#64748b] bg-white/80 border border-slate-900/[0.08] p-2.5 rounded-lg">
                    Token: {params.token}
                </div>
            </div>
        </div>
    );

    if (!invoice) return null;

    const handleDownloadPdf = async () => {
        try {
            const response = await api.get(`/invoices/public/${params.token}/download`, {
                responseType: 'blob'
            });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `Invoice-${invoice.invoiceNumber}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch (error) {
            console.error('PDF download failed', error);
            alert('Failed to download PDF. Please try again.');
        }
    };

    const handlePayNow = async () => {
        try {
            setPaying(true);
            const res = await api.post(`/invoices/public/${params.token}/pay`);
            if (res.data.checkoutUrl) {
                window.open(res.data.checkoutUrl, '_blank');
            }
        } catch (err: any) {
            alert(err.response?.data?.error || 'Failed to initiate payment. Please try again.');
        } finally {
            setPaying(false);
        }
    };

    const formatCurrency = (amount: number | string | null | undefined) =>
        formatCurrencyValue(amount, invoice?.currency || 'INR');

    if (loading) return (
        <div className="flex items-center justify-center min-h-screen">
            <LoadingSpinner size="lg" />
        </div>
    );

    if (!invoice) return <div className="p-8 text-center text-[#be123c] font-semibold">Invoice not found or access denied</div>;

    const getStatusColor = (status: string) => {
        if (status === 'paid') return 'ent-badge-success';
        if (status === 'overdue') return 'ent-badge-danger';
        if (status === 'sent') return 'ent-badge-warning';
        return 'ent-badge-neutral';
    };

    return (
        <div className={`min-h-screen py-10 animate-fade-in${isGlass ? ' public-token-page' : ''}`}>
            <div className="max-w-4xl mx-auto px-4 sm:px-6 lg:px-8 space-y-6">

                {/* Status Banner */}
                {invoice.status === 'paid' && (
                    <div className="ent-card bg-[#e6f7ee]/75 border-emerald-200/80 p-4 flex items-center gap-3">
                        <CheckCircle2 className="w-5 h-5 text-[#15803d] shrink-0" />
                        <div>
                            <p className="font-semibold text-[#15803d] text-sm">Invoice paid</p>
                            <p className="text-xs text-[#15803d]/85">
                                This invoice has been fully settled. Thank you for your business.
                            </p>
                        </div>
                    </div>
                )}

                <div className={`ent-card overflow-hidden text-[#0f172a]${isGlass ? ' glass-card' : ''}`}>
                    {/* Header */}
                    <div className="px-6 sm:px-8 py-8 border-b border-slate-900/[0.06] flex flex-col md:flex-row justify-between items-start gap-6">
                        <div>
                            {invoice.company?.logo ? (
                                <img
                                    src={invoice.company.logo.startsWith('data:')
                                        ? invoice.company.logo
                                        : resolveUrl(invoice.company.logo)
                                    }
                                    alt={invoice.company.name}
                                    className="h-14 w-auto mb-4 object-contain"
                                />
                            ) : (
                                <div className="text-xl font-semibold text-slate-900 mb-2 tracking-tight">
                                    {invoice.company?.name || 'Company Name'}
                                </div>
                            )}
                            <div className="text-sm text-slate-600 font-medium leading-relaxed">
                                {invoice.company?.address && <>{invoice.company.address}<br /></>}
                                {invoice.company?.city && invoice.company?.state && (
                                    <>{invoice.company.city}, {invoice.company.state} - {invoice.company.pincode || ''}<br /></>
                                )}
                                <div className="flex gap-4 mt-2 text-xs font-medium text-slate-500">
                                    {invoice.company?.email && <span>{invoice.company.email}</span>}
                                    {invoice.company?.phone && <span>{invoice.company.phone}</span>}
                                </div>
                            </div>
                        </div>
                        <div className="text-right">
                            <h1 className="text-3xl font-semibold text-slate-900 tracking-tight mb-2">Invoice</h1>
                            <div className="space-y-1.5 text-sm bg-white/90 p-4 rounded-xl border border-slate-200/70 shadow-sm inline-block text-left min-w-[200px]">
                                <div className="flex justify-between gap-4">
                                    <span className="font-medium text-slate-500 text-xs">Number</span>
                                    <span className="font-semibold text-slate-900 tabular-nums">{invoice.invoiceNumber}</span>
                                </div>
                                <div className="flex justify-between gap-4">
                                    <span className="font-medium text-slate-500 text-xs">Date</span>
                                    <span className="font-medium text-slate-700 tabular-nums">{formatDate(invoice.invoiceDate)}</span>
                                </div>
                                <div className="flex justify-between gap-4 pt-2 mt-2 border-t border-slate-100">
                                    <span className="font-medium text-slate-500 text-xs">Due date</span>
                                    <span className={`font-medium tabular-nums ${new Date(invoice.dueDate) < new Date() && invoice.status !== 'paid' ? 'text-rose-600' : 'text-slate-700'}`}>
                                        {formatDate(invoice.dueDate)}
                                    </span>
                                </div>
                                <div className="text-right pt-2 mt-1">
                                    <span className={`ent-badge capitalize ${getStatusColor(invoice.status)}`}>
                                        {invoice.status}
                                    </span>
                                </div>
                            </div>
                        </div>
                    </div>

                    {/* Billed To */}
                    <div className="px-6 sm:px-8 py-8 border-b border-slate-900/[0.06] grid grid-cols-1 md:grid-cols-2 gap-8">
                        <div>
                            <h3 className="text-xs font-medium text-slate-500 mb-3">Billed to</h3>
                            <div className="bg-white/75 rounded-xl p-5 border border-slate-900/[0.08]">
                                <p className="text-base font-semibold text-slate-900 mb-1">{invoice.client?.name || 'Client'}</p>
                                {invoice.client?.company && <p className="text-sm font-medium text-slate-600 mb-3">{invoice.client.company}</p>}
                                <div className="space-y-1">
                                    {invoice.client?.email && (
                                        <p className="text-xs text-slate-600 flex items-center gap-2">
                                            <span className="w-16 font-medium text-slate-400">Email</span>
                                            {invoice.client.email}
                                        </p>
                                    )}
                                    {invoice.client?.phone && (
                                        <p className="text-xs text-slate-600 flex items-center gap-2">
                                            <span className="w-16 font-medium text-slate-400">Phone</span>
                                            {invoice.client.phone}
                                        </p>
                                    )}
                                    {invoice.client?.address && (
                                        <p className="text-xs text-slate-600 flex items-start gap-2 pt-1">
                                            <span className="w-16 font-medium text-slate-400 mt-0.5">Address</span>
                                            <span>{invoice.client.address}</span>
                                        </p>
                                    )}
                                </div>
                            </div>
                        </div>
                        <div className="flex flex-col justify-end items-end">
                            <div className="ent-hero-tint rounded-xl p-6 border border-white text-right w-full md:w-auto min-w-[240px] shadow-sm">
                                <p className="text-xs font-medium text-slate-500 mb-1">Total due</p>
                                <p className="text-3xl font-semibold text-slate-900 tracking-tight tabular-nums">
                                    {formatCurrency(Number(invoice.total))}
                                </p>
                                <div className="mt-2 pt-2 border-t border-slate-900/[0.08] space-y-1">
                                    <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                                        <span>Paid:</span>
                                        <span className="font-semibold text-[#15803d]">{formatCurrency(invoice.paidAmount)}</span>
                                    </div>
                                    <div className="flex justify-between text-xs text-slate-600 tabular-nums">
                                        <span>Balance:</span>
                                        <span className={`font-semibold ${Number(invoice.total) - Number(invoice.paidAmount) > 0 ? 'text-rose-600' : 'text-slate-900'}`}>
                                            {formatCurrency(Number(invoice.total) - Number(invoice.paidAmount))}
                                        </span>
                                    </div>
                                </div>
                            </div>
                            {invoice.customPaymentUrl && invoice.status !== 'paid' && (
                                <a
                                    href={invoice.customPaymentUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="mt-4 w-full md:w-auto px-5 py-2.5 bg-[#15803d] text-white rounded-lg font-medium text-xs hover:bg-[#166534] flex items-center justify-center gap-2 transition-colors cursor-pointer"
                                >
                                    <CreditCard size={14} /> Pay now
                                </a>
                            )}
                        </div>
                    </div>

                    {/* Items Table */}
                    <div className="border-b border-slate-100 overflow-x-auto w-full">
                        <table className={`ent-table min-w-full${isGlass ? ' glass-table' : ''}`}>
                            <thead>
                                <tr>
                                    <th className="text-left">Description</th>
                                    <th className="text-center">HSN/SAC</th>
                                    <th className="text-center">Qty</th>
                                    <th className="text-center">UoM</th>
                                    <th className="text-right">
                                        Rate {invoice.isTaxInclusive && <span className="text-[11px] text-[#15803d] font-medium">(incl. tax)</span>}
                                    </th>
                                    <th className="text-right">Disc %</th>
                                    <th className="text-right">Amount</th>
                                </tr>
                            </thead>
                            <tbody>
                                {invoice.items.map((item: any, index: number) => (
                                    <tr key={index}>
                                        <td>
                                            <div className="text-sm font-medium text-slate-900">{item.description}</div>
                                        </td>
                                        <td className="text-xs text-slate-500 text-center font-mono">{item.hsnSacCode || '—'}</td>
                                        <td className="text-sm font-medium text-slate-700 text-center tabular-nums">{Number(item.quantity)}</td>
                                        <td className="text-sm font-medium text-slate-600 text-center uppercase">{item.unit || '—'}</td>
                                        <td className="text-sm font-medium text-slate-700 text-right tabular-nums">{formatCurrency(item.rate)}</td>
                                        <td className="text-sm font-medium text-rose-600 text-right tabular-nums">{Number(item.discount) > 0 ? `${Number(item.discount)}%` : '—'}</td>
                                        <td className="text-sm font-semibold text-slate-900 text-right tabular-nums">
                                            {formatCurrency(item.amount)}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot className="bg-slate-50/50">
                                <tr>
                                    <td colSpan={6} className="px-8 py-3 text-right text-[11.5px] font-medium text-slate-400">{invoice.isTaxInclusive ? 'Subtotal (Taxable):' : 'Gross Subtotal:'}</td>
                                    <td className="px-8 py-3 text-right text-sm font-bold text-slate-900">{formatCurrency(invoice.subtotal)}</td>
                                </tr>
                                {(() => {
                                    const itemDiscounts = (invoice.items || []).reduce((acc: number, item: any) => {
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
                                                <tr>
                                                    <td colSpan={6} className="px-8 py-3 text-right text-[11.5px] font-medium text-rose-500">Item Discounts:</td>
                                                    <td className="px-8 py-3 text-right text-sm font-bold text-rose-600">-{formatCurrency(itemDiscounts)}</td>
                                                </tr>
                                                <tr className="border-t border-dashed border-slate-200">
                                                    <td colSpan={6} className="px-8 py-3 text-right text-[11.5px] font-medium text-slate-900">Taxable Amount:</td>
                                                    <td className="px-8 py-3 text-right text-sm font-bold text-slate-900">{formatCurrency(Number(invoice.subtotal) - itemDiscounts)}</td>
                                                </tr>
                                            </>
                                        );
                                    }
                                    return null;
                                })()}
                                {/* Detailed Tax Breakdown */}
                                {(() => {
                                    const taxBreakdown: Record<string, number> = {};
                                    (invoice.items || []).forEach((item: any) => {
                                        const appliedTaxes = item.appliedTaxes;
                                        if (appliedTaxes && appliedTaxes.length > 0) {
                                            appliedTaxes.forEach((tax: any) => {
                                                const key = `${tax.name} @${Number(tax.percentage)}%`;
                                                taxBreakdown[key] = (taxBreakdown[key] || 0) + Number(tax.amount);
                                            });
                                        } else if (Number(item.taxRate || item.tax) > 0) {
                                            const rate = Number(item.taxRate || item.tax);
                                            const amount = (Number(item.quantity) * Number(item.rate) * rate) / 100;
                                            const key = `Tax @${rate}%`;
                                            taxBreakdown[key] = (taxBreakdown[key] || 0) + amount;
                                        }
                                    });

                                    const hasTax = Number(invoice.tax) > 0 || Object.keys(taxBreakdown).length > 0;
                                    if (!hasTax) return null;

                                    return (
                                        <>
                                            <tr>
                                                <td colSpan={6} className="px-8 py-3 text-right text-[11.5px] font-medium text-slate-400">Total Tax:</td>
                                                <td className="px-8 py-3 text-right text-sm font-bold text-slate-900">{formatCurrency(invoice.tax)}</td>
                                            </tr>
                                            {Object.entries(taxBreakdown).map(([key, amount]) => (
                                                <tr key={key}>
                                                    <td colSpan={6} className="px-8 py-1.5 text-right text-[11.5px] font-medium text-slate-400 pl-16">
                                                        <span className="border-r border-slate-200 pr-2">{key}:</span>
                                                    </td>
                                                    <td className="px-8 py-1.5 text-right text-xs font-bold text-slate-500 italic">{formatCurrency(amount as number)}</td>
                                                </tr>
                                            ))}
                                        </>
                                    );
                                })()}
                                {Number(invoice.discount) > 0 && (
                                    <tr>
                                        <td colSpan={6} className="px-8 py-3 text-right text-[11.5px] font-medium text-rose-500">Additional Discount:</td>
                                        <td className="px-8 py-3 text-right text-sm font-bold text-rose-600">-{formatCurrency(invoice.discount)}</td>
                                    </tr>
                                )}
                                <tr className="bg-slate-100/80 border-t border-slate-200">
                                    <td colSpan={6} className="px-8 py-4 text-right text-xs font-semibold text-slate-900">Total amount:</td>
                                    <td className="px-8 py-4 text-right text-xl font-semibold text-slate-900 tabular-nums">{formatCurrency(invoice.total)}</td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    {/* Footer / Notes */}
                    {(invoice.notes || invoice.terms) && (
                        <div className="px-8 py-8 bg-slate-50/30 grid grid-cols-1 md:grid-cols-2 gap-8">
                            {invoice.notes && (
                                <div>
                                    <h3 className="text-xs font-semibold text-slate-500 mb-2.5 flex items-center gap-2">
                                        <Info size={13} /> Notes
                                    </h3>
                                    <div className="p-4 bg-white border border-slate-900/[0.07] rounded-xl text-xs text-slate-600 leading-relaxed">
                                        {invoice.notes}
                                    </div>
                                </div>
                            )}
                            {invoice.terms && (
                                <div>
                                    <h3 className="text-xs font-semibold text-slate-500 mb-2.5 flex items-center gap-2">
                                        <ShieldCheck size={13} /> Terms &amp; conditions
                                    </h3>
                                    <div className="p-4 bg-white border border-slate-900/[0.07] rounded-xl text-xs text-slate-600 leading-relaxed">
                                        {invoice.terms}
                                    </div>
                                </div>
                            )}
                        </div>
                    )}

                    {/* Action Bar */}
                    <div className="p-6 bg-white/80 border-t border-slate-900/[0.06] flex flex-col md:flex-row justify-between items-center gap-4">
                        <div className="text-slate-500 text-xs font-medium">
                            {invoice.company?.name} &copy; {new Date().getFullYear()}
                        </div>
                        <div className="flex items-center gap-3">
                            {invoice.status !== 'paid' && invoice.status !== 'cancelled' && (
                                <button
                                    onClick={handlePayNow}
                                    disabled={paying}
                                    className="flex items-center gap-2 bg-[#15803d] hover:bg-[#166534] disabled:opacity-50 text-white px-5 py-2.5 rounded-lg text-sm font-medium transition-colors"
                                >
                                    <CreditCard size={16} />
                                    {paying ? 'Redirecting...' : 'Pay now'}
                                </button>
                            )}
                            <button
                                onClick={handleDownloadPdf}
                                className="btn-primary py-2.5 px-5 text-sm flex items-center gap-2"
                            >
                                <Download size={16} />
                                Download PDF
                            </button>
                        </div>
                    </div>
                </div>
            </div>
        </div>
    );
}
