'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import api from '@/lib/api';
import { ErrorState } from '@/components/ui/ErrorState';
import { ArrowLeft, Download, CheckCircle2, Clock, Send, Calendar, CreditCard, ShieldAlert } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useIsMainClient } from '@/lib/portal-access';
import { useTheme } from '@/context/ThemeContext';
import { formatCurrency, formatDate, formatDateTime } from '@/lib/format';

export default function InvoiceDetails({ params }: { params: { id: string } }) {
    const router = useRouter();
    const toast = useToast();
    const isMain = useIsMainClient();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [invoice, setInvoice] = useState<any>(null);
    const [timeline, setTimeline] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [paying, setPaying] = useState(false);

    const money = (value: number | string | null | undefined) => formatCurrency(value, invoice?.currency || 'INR');

    const loadInvoice = () => {
        if (!isMain) return;
        setLoading(true);
        setLoadError('');
        api.get(`/portal/invoices/${params.id}`)
            .then((res: any) => {
                setInvoice(res.data.invoice);
                setTimeline(res.data.timeline || []);
            })
            .catch((err: any) => setLoadError(err?.response?.data?.error || 'Failed to load invoice'))
            .finally(() => setLoading(false));
    };

    useEffect(() => {
        loadInvoice();
    }, [params.id, isMain]);

    const handleDownloadPdf = async () => {
        try {
            const response = await api.get(`/portal/invoices/${params.id}/pdf`, { responseType: 'blob' });
            const url = window.URL.createObjectURL(new Blob([response.data]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `Invoice-${invoice.invoiceNumber}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch {
            toast.error('Failed to download PDF');
        }
    };

    const handlePayNow = async () => {
        try {
            setPaying(true);
            const balance = Math.max(0, Number(invoice.total) - Number(invoice.paidAmount || 0));
            const res = await api.post(`/portal/invoices/${invoice.id}/pay`, { amount: balance });
            if (res.data.paymentLink?.short_url) {
                window.open(res.data.paymentLink.short_url, '_blank', 'noopener,noreferrer');
            } else {
                toast.error('Payment link could not be generated');
            }
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Failed to initiate payment. Please try again.');
        } finally {
            setPaying(false);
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
                    <div className="h-64 bg-slate-100 rounded-lg w-full"></div>
                </div>
            </div>
        </div>
    );

    if (!isMain) {
        return (
            <div className="ent-card p-10 text-center space-y-3 max-w-lg mx-auto my-8">
                <ShieldAlert className="mx-auto text-amber-500" size={32} />
                <h2 className="text-base font-semibold text-slate-900">Billing Access Restricted</h2>
                <p className="text-sm text-slate-600">Invoices are available only to the account administrator.</p>
                <Link href="/portal/dashboard" className="btn-secondary inline-flex px-4 py-2 text-xs">Back to Dashboard</Link>
            </div>
        );
    }

    if (loadError || !invoice) {
        return <ErrorState message={loadError || 'Invoice not found'} onRetry={loadInvoice} />;
    }

    const getStatusColor = (status: string) => {
        if (status === 'paid') return 'text-emerald-700 bg-emerald-50 border-emerald-200';
        if (status === 'overdue') return 'text-rose-700 bg-rose-50 border-rose-200';
        if (status === 'partial') return 'text-sky-700 bg-sky-50 border-sky-200';
        if (status === 'sent') return 'text-amber-700 bg-amber-50 border-amber-200';
        return 'text-slate-600 bg-slate-50 border-slate-200';
    };

    const safeItems = Array.isArray(invoice.items) ? invoice.items : [];

    return (
        <div className={`animate-fade-in space-y-5${isGlass ? ' portal-page' : ''}`}>
            <button
                onClick={() => router.back()}
                className="flex items-center text-sm font-medium text-slate-500 hover:text-slate-900 transition-colors mb-4"
            >
                <ArrowLeft size={16} className="mr-1" />
                Back to Invoices
            </button>

            <div className="flex flex-col md:flex-row gap-6">

                {/* Main Invoice Content */}
                <div className="flex-1 space-y-6">
                    <div className="ent-card p-0 overflow-hidden">
                        {/* Header */}
                        <div className="p-6 border-b border-slate-100 flex justify-between items-start ent-hero-tint">
                            <div>
                                <h1 className="text-xl font-semibold text-slate-900 tracking-tight">
                                    Invoice
                                </h1>
                                <p className="text-xs font-medium text-slate-500 mt-1 tabular-nums">
                                    #{invoice.invoiceNumber}
                                </p>
                            </div>
                            <div className={`px-2.5 py-1 rounded-md text-xs font-semibold border capitalize ${getStatusColor(invoice.status)}`}>
                                {invoice.status}
                            </div>
                        </div>

                        {/* Details */}
                        <div className="p-4 sm:p-6 grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-8">
                            <div>
                                <h3 className="text-xs font-semibold text-slate-500 mb-1">Billed To</h3>
                                <p className="text-sm font-semibold text-slate-900">{invoice.client?.name || 'Account Owner'}</p>
                                <p className="text-xs text-slate-500 mt-1">{invoice.client?.company}</p>
                                <p className="text-xs text-slate-500">{invoice.client?.email}</p>
                            </div>
                            <div className="sm:text-right">
                                <h3 className="text-xs font-semibold text-slate-500 mb-1">Dates</h3>
                                <p className="text-sm text-slate-700">
                                    <span className="text-slate-400 mr-2">Issue Date:</span>
                                    {formatDate(invoice.invoiceDate)}
                                </p>
                                <p className="text-sm text-slate-700">
                                    <span className="text-slate-400 mr-2">Due Date:</span>
                                    {formatDate(invoice.dueDate)}
                                </p>
                            </div>
                        </div>

                        {/* Items Table */}
                        <div className="border-t border-slate-100 ent-table-container hidden md:block">
                            <table className="ent-table w-full text-left text-sm">
                                <thead>
                                    <tr>
                                        <th>Description</th>
                                        <th className="text-center w-24">HSN/SAC</th>
                                        <th className="text-center w-20">Qty</th>
                                        <th className="text-center w-20">UoM</th>
                                        <th className="text-right">Rate</th>
                                        <th className="text-center w-24">Disc %</th>
                                        <th className="text-right w-32">Tax</th>
                                        <th className="text-right">Amount</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {safeItems.map((item: any) => (
                                        <tr key={item.id}>
                                            <td className="font-medium text-slate-900">
                                                {item.description}
                                            </td>
                                            <td className="text-center text-slate-500 text-xs">
                                                {item.hsnSacCode || '—'}
                                            </td>
                                            <td className="text-center text-slate-700 font-medium tabular-nums">{item.quantity}</td>
                                            <td className="text-center text-slate-500 text-xs uppercase">{item.unit || '—'}</td>
                                            <td className="text-right text-slate-700 tabular-nums">
                                                {money(Number(item.rate))}
                                            </td>
                                            <td className="text-center font-medium text-rose-600 tabular-nums">
                                                {Number(item.discount) > 0 ? `${Number(item.discount)}%` : '—'}
                                            </td>
                                            <td className="text-right text-xs">
                                                <div className="flex flex-col items-end gap-1">
                                                    {(item.appliedTaxes && item.appliedTaxes.length > 0) ? (
                                                        item.appliedTaxes.map((t: any, i: number) => (
                                                            <span key={i} className="text-slate-500">
                                                                {t.name} <span className="text-slate-400">({Number(t.percentage)}%)</span>
                                                            </span>
                                                        ))
                                                    ) : (
                                                        <span className="text-slate-300">—</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="text-right font-semibold text-slate-900 tabular-nums">
                                                {money(Number(item.amount))}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile card layout (< md): same item data as the table */}
                        <ul className="md:hidden border-t border-slate-100 divide-y divide-slate-100" aria-label="Invoice items">
                            {safeItems.map((item: any) => (
                                <li key={item.id} className="px-4 py-3 space-y-1.5">
                                    <div className="flex items-start justify-between gap-3">
                                        <p className="font-medium text-slate-900 text-[11px] min-w-0">{item.description}</p>
                                        <p className="font-bold text-slate-900 text-[11px] tabular-nums shrink-0">{money(Number(item.amount))}</p>
                                    </div>
                                    <p className="text-[9px] text-slate-500">HSN/SAC: {item.hsnSacCode || '--'}</p>
                                    <dl className="grid grid-cols-4 gap-x-2 text-[10px]">
                                        <div>
                                            <dt className="text-[11px] text-slate-400">Qty</dt>
                                            <dd className="font-semibold text-slate-700">{item.quantity}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[11px] text-slate-400">UoM</dt>
                                            <dd className="text-slate-500 uppercase">{item.unit || '—'}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[11px] text-slate-400">Rate</dt>
                                            <dd className="text-slate-700 tabular-nums">{money(Number(item.rate))}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[11px] text-slate-400">Disc</dt>
                                            <dd className="font-semibold text-rose-600">{Number(item.discount) > 0 ? `${Number(item.discount)}%` : '—'}</dd>
                                        </div>
                                    </dl>
                                    {(item.appliedTaxes && item.appliedTaxes.length > 0) && (
                                        <p className="text-[9px] text-slate-500">
                                            Tax: {item.appliedTaxes.map((t: any, i: number) => (
                                                <span key={i}>{t.name} ({Number(t.percentage)}%){i < item.appliedTaxes.length - 1 ? ', ' : ''}</span>
                                            ))}
                                        </p>
                                    )}
                                </li>
                            ))}
                        </ul>

                        {/* Totals */}
                        <div className="p-6 bg-slate-50/30 border-t border-slate-100">
                            <div className="flex justify-end">
                                <div className="w-64 space-y-2">
                                    <div className="flex justify-between text-xs text-slate-600">
                                        <span className="font-medium text-slate-500">Gross subtotal:</span>
                                        <span className="font-semibold text-slate-900 tabular-nums">{money(Number(invoice.subtotal))}</span>
                                    </div>

                                    {(() => {
                                        const itemDiscounts = (invoice.items || []).reduce((acc: number, item: any) => {
                                            const gross = Number(item.quantity) * Number(item.rate);
                                            return acc + (gross * (Number(item.discount || 0) / 100));
                                        }, 0);

                                        if (itemDiscounts > 0) {
                                            return (
                                                <>
                                                    <div className="flex justify-between text-xs text-rose-600">
                                                        <span className="font-medium">Item discounts:</span>
                                                        <span className="font-semibold tabular-nums">-{money(itemDiscounts)}</span>
                                                    </div>
                                                    <div className="flex justify-between text-xs text-slate-900 border-t border-dashed border-slate-200 pt-1.5 mt-1 pb-1">
                                                        <span className="font-medium">Taxable amount:</span>
                                                        <span className="font-semibold tabular-nums">{money(Number(invoice.subtotal) - itemDiscounts)}</span>
                                                    </div>
                                                </>
                                            );
                                        }
                                        return null;
                                    })()}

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
                                                <div className="flex justify-between text-xs text-slate-600">
                                                    <span>Total tax:</span>
                                                    <span className="tabular-nums">{money(Number(invoice.tax))}</span>
                                                </div>
                                                {Object.entries(taxBreakdown).map(([key, amount]) => (
                                                    <div key={key} className="flex justify-between text-[11px] text-slate-500 pl-3 border-l-2 border-slate-200 ml-1">
                                                        <span>{key}:</span>
                                                        <span className="tabular-nums">
                                                            {money(amount as number)}
                                                        </span>
                                                    </div>
                                                ))}
                                            </>
                                        );
                                    })()}

                                    {Number(invoice.discount) > 0 && (
                                        <div className="flex justify-between text-xs text-rose-600">
                                            <span className="font-medium">Total discount:</span>
                                            <span className="font-semibold tabular-nums">-{money(Number(invoice.discount))}</span>
                                        </div>
                                    )}
                                    <div className="flex justify-between text-base font-semibold text-slate-900 pt-2 border-t border-slate-200 tabular-nums">
                                        <span>Total:</span>
                                        <span>{money(Number(invoice.total))}</span>
                                    </div>
                                    <div className="flex justify-between text-xs text-[#15803d] font-medium pt-1 tabular-nums">
                                        <span>Paid:</span>
                                        <span>{money(Number(invoice.paidAmount))}</span>
                                    </div>
                                    <div className="flex justify-between text-sm font-semibold text-rose-600 pt-2 border-t border-slate-100 tabular-nums">
                                        <span>Balance due:</span>
                                        <span>{money(Math.max(0, Number(invoice.total) - Number(invoice.paidAmount || 0)))}</span>
                                    </div>
                                </div>
                            </div>
                        </div>

                        {/* Payment History Table */}
                        {invoice.payments && invoice.payments.length > 0 && (
                            <div className="p-6 border-t border-slate-100 bg-slate-50/30">
                                <h3 className="text-xs font-medium text-slate-500 mb-4">Payment records</h3>
                                <div className="ent-table-container">
                                    <table className="ent-table w-full text-left text-xs">
                                        <thead>
                                            <tr>
                                                <th>Date</th>
                                                <th>Method</th>
                                                <th className="text-right">Amount</th>
                                            </tr>
                                        </thead>
                                        <tbody>
                                            {invoice.payments.map((p: any) => (
                                                <tr key={p.id}>
                                                    <td className="font-medium text-slate-900 tabular-nums">{formatDate(p.paymentDate)}</td>
                                                    <td className="text-slate-600 capitalize">{p.paymentMethod?.replace('-', ' ')}</td>
                                                    <td className="text-right font-semibold text-[#15803d] tabular-nums">
                                                        {money(Number(p.amount))}
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {/* Sidebar Actions & Timeline */}
                <div className="w-full md:w-80 space-y-5">

                    {/* Actions Card */}
                    <div className="ent-card p-5 space-y-3">
                        {invoice.status !== 'paid' && invoice.status !== 'cancelled' && (
                            <button
                                onClick={handlePayNow}
                                disabled={paying}
                                className="w-full flex items-center justify-center px-4 py-2.5 bg-[#15803d] text-white text-sm font-medium rounded-lg hover:bg-[#166534] disabled:opacity-50 transition-colors"
                            >
                                <CreditCard size={16} className="mr-2" />
                                {paying ? 'Redirecting...' : 'Pay now'}
                            </button>
                        )}
                        <button
                            onClick={handleDownloadPdf}
                            className="btn-primary w-full py-2.5 text-sm"
                        >
                            <Download size={16} className="mr-2" />
                            Download PDF
                        </button>
                    </div>

                    {/* Timeline Card */}
                    <div className="ent-card p-6">
                        <h3 className="text-xs font-medium text-slate-400 mb-6 border-b border-slate-100 pb-2">
                            Payment Activity
                        </h3>
                        <div className="space-y-6 relative before:absolute before:inset-y-0 before:left-3.5 before:w-0.5 before:bg-slate-100">
                            {timeline.map((event: any, idx: number) => (
                                <div key={idx} className="relative flex items-start gap-4">
                                    <div className={`relative z-10 w-7 h-7 rounded-full flex items-center justify-center border-2 ${event.completed
                                        ? 'bg-emerald-100 border-emerald-500 text-emerald-600'
                                        : 'bg-white border-slate-200 text-slate-300'
                                        }`}>
                                        {event.status === 'Paid' ? <CreditCard size={12} /> :
                                            event.status === 'Sent' ? <Send size={12} /> :
                                                <Clock size={12} />}
                                    </div>
                                    <div>
                                        <p className={`text-sm font-bold ${event.completed ? 'text-slate-900' : 'text-slate-400'}`}>
                                            Invoice {event.status}
                                        </p>
                                        <p className="text-xs text-slate-500">
                                            {event.date ? formatDateTime(event.date) : 'Pending'}
                                        </p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                </div>
            </div>
        </div>
    );
}
