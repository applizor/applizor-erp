'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Eye, FileMinus, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import AccessDenied from '@/components/AccessDenied';
import { usePermission } from '@/hooks/usePermission';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { accountingApi, CreditNote } from '@/lib/api/accounting';
import { clientsApi } from '@/lib/api/clients';
import { formatCurrency, formatDate } from '@/lib/format';
import { CreditNoteStatusBadge } from '@/components/accounting/CreditNoteStatusBadge';
import { CreditNoteListSkeleton } from '@/components/accounting/CreditNoteListSkeleton';
import {
    MobileCardList,
    MobileCard,
    MobileCardHeader,
    MobileCardFields,
    MobileCardField,
    MobileCardActions,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';

const STATUS_OPTIONS = [
    { label: 'All statuses', value: '' },
    { label: 'Draft', value: 'draft' },
    { label: 'Applied', value: 'applied' },
];

export default function CreditNotesPage() {
    const { can } = usePermission();
    const canRead = can('Accounting', 'read');
    const canCreate = can('Accounting', 'create');
    const canDelete = can('Accounting', 'delete');
    const { confirm } = useConfirm();
    const toast = useToast();

    const [notes, setNotes] = useState<CreditNote[]>([]);
    const [clients, setClients] = useState<{ id: string; name: string }[]>([]);
    const [filters, setFilters] = useState({ status: '', clientId: '', from: '', to: '' });
    const [isLoading, setIsLoading] = useState(true);
    const [isFetching, setIsFetching] = useState(false);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        try {
            setError('');
            setIsFetching(true);
            const data = await accountingApi.getCreditNotes({
                status: (filters.status || undefined) as any,
                clientId: filters.clientId || undefined,
                from: filters.from || undefined,
                to: filters.to || undefined,
                limit: 100,
            });
            setNotes(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setError(err?.response?.data?.error || 'Failed to load credit notes');
        } finally {
            setIsLoading(false);
            setIsFetching(false);
        }
    }, [filters.status, filters.clientId, filters.from, filters.to]);

    useEffect(() => {
        if (!canRead) return;
        setIsLoading(true);
        load();
    }, [canRead, load]);

    useEffect(() => {
        if (!canRead) return;
        clientsApi.getAll({ limit: 100 })
            .then(data => setClients(Array.isArray(data?.clients) ? data.clients : []))
            .catch(() => setClients([]));
    }, [canRead]);

    const handleDelete = async (note: CreditNote) => {
        const ok = await confirm({
            title: 'Delete credit note',
            message: `Delete ${note.creditNoteNumber}? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        try {
            await accountingApi.deleteCreditNote(note.id);
            toast.success('Credit note deleted successfully');
            load();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to delete credit note');
        }
    };

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Credit notes"
                subtitle="Manage sales returns, rate differences, and invoice adjustments"
                icon={FileMinus}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={load} className="btn-secondary gap-2 whitespace-nowrap" disabled={isFetching}>
                            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
                            Refresh
                        </button>
                        {canCreate && (
                            <Link href="/accounting/credit-notes/new" className="btn-primary gap-2 whitespace-nowrap">
                                <Plus size={14} aria-hidden="true" />
                                New credit note
                            </Link>
                        )}
                    </div>
                }
            />

            {!error && (
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                    <MicroBentoCard
                        label="Credit notes"
                        value={isLoading ? '—' : notes.length}
                        sublabel="Issued in current view"
                        highlight
                        visual="bars"
                    />
                    <MicroBentoCard
                        label="Total credit value"
                        value={
                            isLoading
                                ? '—'
                                : formatCurrency(
                                      notes.reduce((sum, n) => sum + Number(n.totalAmount || 0), 0),
                                      notes[0]?.currency
                                  )
                        }
                        sublabel={
                            new Set(notes.map((n) => n.currency).filter(Boolean)).size > 1
                                ? 'Mixed currencies'
                                : 'Gross credit note amount'
                        }
                        badge="Ledger"
                        badgeTone="info"
                    />
                    <MicroBentoCard
                        label="Applied"
                        value={isLoading ? '—' : notes.filter((n) => n.status === 'applied').length}
                        sublabel="Adjusted against invoices"
                        badgeTone="success"
                        badge={
                            notes.length > 0
                                ? `${Math.round(
                                      (notes.filter((n) => n.status === 'applied').length / notes.length) * 100
                                  )}%`
                                : '0%'
                        }
                        visual="ring"
                        progress={
                            notes.length > 0
                                ? (notes.filter((n) => n.status === 'applied').length / notes.length) * 100
                                : 0
                        }
                    />
                    <MicroBentoCard
                        label="Draft balance"
                        value={isLoading ? '—' : notes.filter((n) => n.status === 'draft').length}
                        sublabel="Pending invoice application"
                        badge="Draft"
                        badgeTone="warning"
                    />
                </div>
            )}

            <div className="ent-card flex flex-col gap-3 p-3.5 lg:flex-row lg:items-end">
                <div className="lg:w-48">
                    <CustomSelect
                        label="Status"
                        options={STATUS_OPTIONS}
                        value={filters.status}
                        onChange={value => setFilters(prev => ({ ...prev, status: value }))}
                        searchable={false}
                        className="w-full"
                        ariaLabel="Filter by status"
                    />
                </div>
                <div className="lg:w-64">
                    <CustomSelect
                        label="Client"
                        options={[
                            { label: 'All clients', value: '' },
                            ...clients.map(client => ({ label: client.name, value: client.id })),
                        ]}
                        value={filters.clientId}
                        onChange={value => setFilters(prev => ({ ...prev, clientId: value }))}
                        className="w-full"
                        ariaLabel="Filter by client"
                    />
                </div>
                <div className="flex flex-wrap items-end gap-2">
                    <div>
                        <label htmlFor="credit-note-from" className="ent-label mb-1.5">From</label>
                        <input
                            id="credit-note-from"
                            type="date"
                            className="ent-input h-9 tabular-nums"
                            value={filters.from}
                            onChange={e => setFilters(prev => ({ ...prev, from: e.target.value }))}
                        />
                    </div>
                    <div>
                        <label htmlFor="credit-note-to" className="ent-label mb-1.5">To</label>
                        <input
                            id="credit-note-to"
                            type="date"
                            className="ent-input h-9 tabular-nums"
                            value={filters.to}
                            onChange={e => setFilters(prev => ({ ...prev, to: e.target.value }))}
                        />
                    </div>
                    {(filters.status || filters.clientId || filters.from || filters.to) && (
                        <button
                            type="button"
                            onClick={() => setFilters({ status: '', clientId: '', from: '', to: '' })}
                            className="btn-secondary h-9 px-3 text-[12px] whitespace-nowrap"
                        >
                            Clear
                        </button>
                    )}
                </div>
            </div>

            {error ? (
                <div className="ent-card flex flex-col items-center justify-center gap-3 border-[#be123c]/20 px-6 py-12 text-center">
                    <div className="flex h-12 w-12 items-center justify-center rounded-full bg-[#fdecec]">
                        <AlertCircle size={22} className="text-[#be123c]" aria-hidden="true" />
                    </div>
                    <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Unable to load credit notes</h2>
                    <p role="alert" className="max-w-md text-[12.5px] text-[#64748b]">{error}</p>
                    <button type="button" onClick={load} className="btn-primary mt-2 whitespace-nowrap">Retry</button>
                </div>
            ) : isLoading ? (
                <>
                    <div className="ent-card hidden overflow-hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th>Number</th>
                                    <th>Date</th>
                                    <th>Client</th>
                                    <th>Invoice</th>
                                    <th className="text-right">Total</th>
                                    <th>Status</th>
                                    <th>Applied</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                <CreditNoteListSkeleton rows={6} columns={8} />
                            </tbody>
                        </table>
                    </div>
                    <MobileCardSkeleton label="Loading credit notes" rows={4} />
                </>
            ) : notes.length === 0 ? (
                <EmptyState
                    icon={FileMinus}
                    title="No credit notes"
                    description={filters.status || filters.clientId || filters.from || filters.to
                        ? 'No credit notes match the current filters.'
                        : 'Credit notes you create against invoices will appear here.'}
                    action={canCreate ? (
                        <Link href="/accounting/credit-notes/new" className="btn-primary gap-2 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" />
                            New credit note
                        </Link>
                    ) : undefined}
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <caption className="sr-only">Credit notes</caption>
                            <thead>
                                <tr>
                                    <th>Number</th>
                                    <th>Date</th>
                                    <th>Client</th>
                                    <th>Invoice</th>
                                    <th className="text-right">Total</th>
                                    <th>Status</th>
                                    <th>Applied</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {notes.map(note => (
                                    <tr key={note.id}>
                                        <td>
                                            <Link href={`/accounting/credit-notes/${note.id}`} className="font-semibold text-[#0f172a] hover:text-[#1d4ed8] tabular-nums">
                                                {note.creditNoteNumber}
                                            </Link>
                                            <div className="text-[11.5px] text-[#64748b]">{note.currency}</div>
                                        </td>
                                        <td className="text-[#64748b] tabular-nums">{formatDate(note.creditNoteDate)}</td>
                                        <td className="text-[#334155] font-medium">{note.client?.name || '—'}</td>
                                        <td className="text-[#64748b]">
                                            {note.invoice ? (
                                                <Link href={`/invoices/${note.invoice.id}`} className="hover:text-[#0f172a] font-medium">
                                                    {note.invoice.invoiceNumber}
                                                </Link>
                                            ) : '—'}
                                        </td>
                                        <td className="text-right font-mono font-semibold tabular-nums text-[#0f172a]">
                                            {formatCurrency(note.totalAmount, note.currency)}
                                        </td>
                                        <td><CreditNoteStatusBadge status={note.status} /></td>
                                        <td className="text-[#64748b] tabular-nums">{note.appliedAt ? formatDate(note.appliedAt) : '—'}</td>
                                        <td className="text-right">
                                            <div className="flex items-center justify-end gap-1">
                                                <Link
                                                    href={`/accounting/credit-notes/${note.id}`}
                                                    className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] transition-colors hover:bg-slate-100 hover:text-[#0f172a]"
                                                    aria-label={`View ${note.creditNoteNumber}`}
                                                    title="View credit note"
                                                >
                                                    <Eye size={14} aria-hidden="true" />
                                                </Link>
                                                {note.status === 'draft' && (
                                                    <>
                                                        <Link
                                                            href={`/accounting/credit-notes/${note.id}?edit=1`}
                                                            className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] transition-colors hover:bg-[#fff2e5] hover:text-[#c2410c]"
                                                            aria-label={`Edit ${note.creditNoteNumber}`}
                                                            title="Edit credit note"
                                                        >
                                                            <Pencil size={14} aria-hidden="true" />
                                                        </Link>
                                                        {canDelete && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDelete(note)}
                                                                className="w-8 h-8 rounded-lg inline-flex items-center justify-center text-[#64748b] transition-colors hover:bg-[#fdecec] hover:text-[#be123c]"
                                                                aria-label={`Delete ${note.creditNoteNumber}`}
                                                                title="Delete credit note"
                                                            >
                                                                <Trash2 size={14} aria-hidden="true" />
                                                            </button>
                                                        )}
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    <MobileCardList label="Credit notes">
                        {notes.map(note => (
                            <MobileCard key={note.id}>
                                <MobileCardHeader
                                    primary={
                                        <Link href={`/accounting/credit-notes/${note.id}`} className="hover:text-[#1d4ed8]">
                                            {note.creditNoteNumber}
                                        </Link>
                                    }
                                    secondary={`${note.currency} · ${formatDate(note.creditNoteDate)}`}
                                    right={
                                        <p className="font-mono text-[13px] font-semibold tabular-nums text-[#0f172a]">
                                            {formatCurrency(note.totalAmount, note.currency)}
                                        </p>
                                    }
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                    <CreditNoteStatusBadge status={note.status} />
                                    <span className="text-[11.5px] text-[#64748b] tabular-nums">
                                        Applied {note.appliedAt ? formatDate(note.appliedAt) : '—'}
                                    </span>
                                </div>
                                <MobileCardFields>
                                    <MobileCardField label="Client" value={note.client?.name || '—'} />
                                    <MobileCardField
                                        label="Invoice"
                                        value={note.invoice ? (
                                            <Link href={`/invoices/${note.invoice.id}`} className="text-[#1d4ed8] hover:underline">
                                                {note.invoice.invoiceNumber}
                                            </Link>
                                        ) : '—'}
                                    />
                                </MobileCardFields>
                                <MobileCardActions>
                                    <Link
                                        href={`/accounting/credit-notes/${note.id}`}
                                        className="btn-secondary h-8 px-3 text-[12px]"
                                        aria-label={`View ${note.creditNoteNumber}`}
                                    >
                                        View
                                    </Link>
                                    {note.status === 'draft' && (
                                        <>
                                            <Link
                                                href={`/accounting/credit-notes/${note.id}?edit=1`}
                                                className="btn-secondary h-8 px-3 text-[12px]"
                                                aria-label={`Edit ${note.creditNoteNumber}`}
                                            >
                                                Edit
                                            </Link>
                                            {canDelete && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(note)}
                                                    className="ent-button-danger h-8 px-3 text-[12px]"
                                                    aria-label={`Delete ${note.creditNoteNumber}`}
                                                >
                                                    Delete
                                                </button>
                                            )}
                                        </>
                                    )}
                                </MobileCardActions>
                            </MobileCard>
                        ))}
                    </MobileCardList>
                </div>
            )}
        </div>
    );
}
