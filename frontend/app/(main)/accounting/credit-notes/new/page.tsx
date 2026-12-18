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
        <div className="space-y-4">
            <PageHeader
                title="New Credit Note"
                subtitle="Draft a sales return or rate difference"
                icon={FileMinus}
                actions={
                    <Link href="/accounting/credit-notes" className="ent-button-secondary inline-flex items-center gap-2">
                        <ArrowLeft size={14} aria-hidden="true" />
                        Back to credit notes
                    </Link>
                }
            />

            {submitError && (
                <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-xs font-bold text-rose-700">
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
