'use client';

import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useToast } from '@/hooks/useToast';
import { clientsApi } from '@/lib/api/clients';
import { invoicesApi } from '@/lib/api/invoices';
import { InvoiceForm } from '@/components/invoices/InvoiceForm';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { ArrowLeft, Receipt } from 'lucide-react';
import Link from 'next/link';

export default function EditInvoicePage({ params }: { params: { id: string } }) {
    const toast = useToast();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [fetching, setFetching] = useState(true);
    const [clients, setClients] = useState<any[]>([]);
    const [initialData, setInitialData] = useState<any>(null);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            const [clientsRes, invoiceRes] = await Promise.all([
                clientsApi.getAll({ limit: 100 }),
                invoicesApi.getById(params.id)
            ]);
            setClients(clientsRes.clients || []);

            const invoice = invoiceRes.invoice;
            const formattedData = {
                ...invoice,
                invoiceDate: invoice.invoiceDate ? new Date(invoice.invoiceDate).toISOString().split('T')[0] : '',
                dueDate: invoice.dueDate ? new Date(invoice.dueDate).toISOString().split('T')[0] : '',
                items: invoice.items.map((item: any) => ({
                    description: item.description,
                    quantity: Number(item.quantity),
                    rate: Number(item.rate),
                    unit: item.unit || '',
                    taxRateIds: item.appliedTaxes ? item.appliedTaxes.map((t: any) => t.taxRateId) : [],
                    discount: Number(item.discount || 0),
                    hsnSacCode: item.hsnSacCode || ''
                })),
                discount: Number(invoice.discount || 0),
                clientId: invoice.clientId || '',
                projectId: invoice.projectId || '',
                type: invoice.type || 'invoice',
                currency: invoice.currency || 'INR',
                notes: invoice.notes || '',
                terms: invoice.terms || '',
                isTaxInclusive: Boolean(invoice.isTaxInclusive),
                isRecurring: Boolean(invoice.isRecurring),
                recurringInterval: invoice.recurringInterval || 'monthly',
                recurringStartDate: invoice.recurringStartDate ? new Date(invoice.recurringStartDate).toISOString().split('T')[0] : '',
                recurringEndDate: invoice.recurringEndDate ? new Date(invoice.recurringEndDate).toISOString().split('T')[0] : ''
            };

            setInitialData(formattedData);
        } catch (error) {
            console.error('Failed to load data', error);
            toast.error('Could not load invoice data');
            router.push('/invoices');
        } finally {
            setFetching(false);
        }
    };

    const handleSubmit = async (values: any) => {
        setLoading(true);
        try {
            await invoicesApi.update(params.id, values);
            toast.success('Invoice updated successfully');
            router.push('/invoices');
            router.refresh();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Update failed');
        } finally {
            setLoading(false);
        }
    };

    if (fetching) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[50vh]">
                <LoadingSpinner size="md" />
                <p className="mt-3 text-[12.5px] font-medium text-[#64748b]">Loading invoice details…</p>
            </div>
        );
    }

    return (
        <div className="space-y-4 pb-6">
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
                    <div className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                        <Receipt size={16} aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                        <h1 className="ent-page-title truncate">Edit invoice</h1>
                        <p className="ent-page-subtitle truncate tabular-nums">
                            Updating {initialData?.invoiceNumber || 'invoice'}
                        </p>
                    </div>
                </div>
            </div>

            <div className="ent-card p-5 md:p-6">
                <InvoiceForm
                    clients={clients}
                    onSubmit={handleSubmit}
                    loading={loading}
                    initialData={initialData}
                />
            </div>
        </div>
    );
}
