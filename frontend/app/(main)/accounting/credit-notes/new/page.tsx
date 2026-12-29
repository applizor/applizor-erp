'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, FileMinus } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { accountingApi, CreditNoteInput } from '@/lib/api/accounting';
import { CreditNoteForm } from '@/components/accounting/CreditNoteForm';

export default function NewCreditNotePage() {
    const router = useRouter();
    const toast = useToast();
    const { can } = usePermission();
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState('');

    if (!can('Accounting', 'create')) return <AccessDenied />;

    const handleSubmit = async (payload: CreditNoteInput) => {
        try {
            setIsSubmitting(true);
            setSubmitError('');
            const created = await accountingApi.createCreditNote(payload);
            toast.success(`Credit note ${created.creditNoteNumber} created`);
            router.push(`/accounting/credit-notes/${created.id}`);
        } catch (err: any) {
            setSubmitError(err?.response?.data?.error || 'Failed to create credit note');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="New credit note"
                subtitle="Draft a sales return, rate difference, or invoice adjustment"
                icon={FileMinus}
                actions={
                    <Link href="/accounting/credit-notes" className="btn-secondary gap-2 whitespace-nowrap">
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to credit notes
                    </Link>
                }
            />

            {submitError && (
                <div role="alert" className="rounded-xl border border-[#be123c]/20 bg-[#fdecec] px-4 py-3 text-[12.5px] font-medium text-[#be123c]">
                    {submitError}
                </div>
            )}

            <CreditNoteForm
                onSubmit={handleSubmit}
                isSubmitting={isSubmitting}
                submitLabel="Create credit note"
                onCancel={() => router.push('/accounting/credit-notes')}
            />
        </div>
    );
}
