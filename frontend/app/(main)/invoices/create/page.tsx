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

export default function CreateInvoicePage() {
    const toast = useToast();
    const router = useRouter();
    const [loading, setLoading] = useState(false);
    const [clients, setClients] = useState<any[]>([]);
    const [fetchingClients, setFetchingClients] = useState(true);

    useEffect(() => {
        loadClients();
    }, []);

    const loadClients = async () => {
        try {
            const response = await clientsApi.getAll({ limit: 100 });
            setClients(response.clients || []);
        } catch (error) {
            console.error('Failed to load clients');
            toast.error('Could not load clients');
        } finally {
            setFetchingClients(false);
        }
    };

    const handleSubmit = async (values: any) => {
        setLoading(true);
        try {
            await invoicesApi.create(values);
            toast.success(`${values.type === 'quotation' ? 'Quotation' : 'Invoice'} created successfully`);
            router.push('/invoices');
            router.refresh();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to save document');
        } finally {
            setLoading(false);
        }
    };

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
                        <h1 className="ent-page-title truncate">New invoice</h1>
                        <p className="ent-page-subtitle truncate">Create a new invoice, quotation, or proforma</p>
                    </div>
                </div>
            </div>

            <div className="ent-card p-5 md:p-6">
                {fetchingClients ? (
                    <div className="flex flex-col items-center justify-center py-20 rounded-xl bg-white/50 border border-dashed border-slate-900/[0.12]">
                        <LoadingSpinner size="md" />
                        <p className="mt-3 text-[12.5px] font-medium text-[#64748b]">Loading clients…</p>
                    </div>
                ) : (
                    <InvoiceForm clients={clients} onSubmit={handleSubmit} loading={loading} />
                )}
            </div>
        </div>
    );
}
