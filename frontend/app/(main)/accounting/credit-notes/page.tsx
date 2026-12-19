'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { AlertCircle, Eye, FileMinus, Pencil, Plus, RefreshCw, Trash2 } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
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
        <div className="space-y-4">
            <PageHeader
                title="Credit Notes"
                subtitle="Sales returns, rate differences and invoice adjustments"
                icon={FileMinus}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={load} className="ent-button-secondary inline-flex items-center gap-2" disabled={isFetching}>
                            <RefreshCw size={14} className={isFetching ? 'animate-spin' : ''} aria-hidden="true" />
                            Refresh
                        </button>
                        {canCreate && (
                            <Link href="/accounting/credit-notes/new" className="ent-button-primary inline-flex items-center gap-2">
                                <Plus size={14} aria-hidden="true" />
                                New credit note
                            </Link>
                        )}
                    </div>
                }
            />

            <div className="ent-card flex flex-col gap-3 p-3 lg:flex-row lg:items-center">
                <div className="lg:w-56">
                    <CustomSelect
                        options={STATUS_OPTIONS}
                        value={filters.status}
                        onChange={value => setFilters(prev => ({ ...prev, status: value }))}
                        className="w-full"
                        ariaLabel="Filter by status"
                    />
                </div>
                <div className="lg:w-64">
                    <label htmlFor="credit-note-client-filter" className="sr-only">Filter by client</label>
                    <select
                        id="credit-note-client-filter"
                        className="ent-input"
                        value={filters.clientId}
                        onChange={e => setFilters(prev => ({ ...prev, clientId: e.target.value }))}
                    >
                        <option value="">All clients</option>
                        {clients.map(client => (
                            <option key={client.id} value={client.id}>{client.name}</option>
                        ))}
                    </select>
                </div>
                <div className="flex items-end gap-2">
                    <div>
                        <label htmlFor="credit-note-from" className="ent-label">From</label>
                        <input
                            id="credit-note-from"
                            type="date"
                            className="ent-input"
                            value={filters.from}
                            onChange={e => setFilters(prev => ({ ...prev, from: e.target.value }))}
                        />
                    </div>
                    <div>
                        <label htmlFor="credit-note-to" className="ent-label">To</label>
                        <input
                            id="credit-note-to"
                            type="date"
                            className="ent-input"
                            value={filters.to}
                            onChange={e => setFilters(prev => ({ ...prev, to: e.target.value }))}
                        />
                    </div>
                    {(filters.status || filters.clientId || filters.from || filters.to) && (
                        <button
                            type="button"
                            onClick={() => setFilters({ status: '', clientId: '', from: '', to: '' })}
                            className="pb-2 text-[10px] font-black uppercase tracking-widest text-primary-600 hover:text-primary-700"
                        >
                            Clear
                        </button>
                    )}
                </div>
            </div>

            {error ? (
                <div className="ent-card flex flex-col items-center justify-center gap-3 border-rose-200 px-6 py-12 text-center">
                    <div className="flex h-14 w-14 items-center justify-center rounded-full bg-rose-50">
                        <AlertCircle size={26} className="text-rose-400" aria-hidden="true" />
                    </div>
                    <h2 className="text-sm font-black uppercase tracking-widest text-slate-900">Unable to load credit notes</h2>
                    <p role="alert" className="max-w-md text-xs font-medium text-slate-500">{error}</p>
                    <button type="button" onClick={load} className="ent-button-primary mt-2">Retry</button>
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
                                    <th className="text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                <CreditNoteListSkeleton rows={6} />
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
                        <Link href="/accounting/credit-notes/new" className="ent-button-primary inline-flex items-center gap-2">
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
                                    <th className="text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {notes.map(note => (
                                    <tr key={note.id}>
                                        <td>
                                            <Link href={`/accounting/credit-notes/${note.id}`} className="font-bold text-slate-900 hover:text-primary-600">
                                                {note.creditNoteNumber}
                                            </Link>
                                            <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">{note.currency}</div>
                                        </td>
                                        <td className="text-slate-500">{formatDate(note.creditNoteDate)}</td>
                                        <td className="text-slate-700">{note.client?.name || '—'}</td>
                                        <td className="text-slate-500">
                                            {note.invoice ? (
                                                <Link href={`/invoices/${note.invoice.id}`} className="hover:text-primary-600">
                                                    {note.invoice.invoiceNumber}
                                                </Link>
                                            ) : '—'}
                                        </td>
                                        <td className="text-right font-mono font-bold tabular-nums text-slate-900">
                                            {formatCurrency(note.totalAmount, note.currency)}
                                        </td>
                                        <td><CreditNoteStatusBadge status={note.status} /></td>
                                        <td className="text-slate-500">{note.appliedAt ? formatDate(note.appliedAt) : '—'}</td>
                                        <td className="text-center">
                                            <div className="flex items-center justify-center gap-1">
                                                <Link
                                                    href={`/accounting/credit-notes/${note.id}`}
                                                    className="inline-flex rounded-md p-1.5 text-slate-400 transition-colors hover:bg-slate-50 hover:text-primary-600"
                                                    aria-label={`View ${note.creditNoteNumber}`}
                                                >
                                                    <Eye size={14} aria-hidden="true" />
                                                </Link>
                                                {note.status === 'draft' && (
                                                    <>
                                                        <Link
                                                            href={`/accounting/credit-notes/${note.id}?edit=1`}
                                                            className="inline-flex rounded-md p-1.5 text-slate-400 transition-colors hover:bg-amber-50 hover:text-amber-600"
                                                            aria-label={`Edit ${note.creditNoteNumber}`}
                                                        >
                                                            <Pencil size={14} aria-hidden="true" />
                                                        </Link>
                                                        {canDelete && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDelete(note)}
                                                                className="inline-flex rounded-md p-1.5 text-slate-400 transition-colors hover:bg-rose-50 hover:text-rose-600"
                                                                aria-label={`Delete ${note.creditNoteNumber}`}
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

                    {/* Mobile card layout (< md): same data and actions as the table */}
                    <MobileCardList label="Credit notes">
                        {notes.map(note => (
                            <MobileCard key={note.id}>
                                <MobileCardHeader
                                    primary={
                                        <Link href={`/accounting/credit-notes/${note.id}`} className="hover:text-primary-600">
                                            {note.creditNoteNumber}
                                        </Link>
                                    }
                                    secondary={`${note.currency} · ${formatDate(note.creditNoteDate)}`}
                                    right={
                                        <p className="font-mono text-[11px] font-black tabular-nums text-slate-900">
                                            {formatCurrency(note.totalAmount, note.currency)}
                                        </p>
                                    }
                                />
                                <div className="flex flex-wrap items-center gap-2">
                                    <CreditNoteStatusBadge status={note.status} />
                                    <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                        Applied {note.appliedAt ? formatDate(note.appliedAt) : '—'}
                                    </span>
                                </div>
                                <MobileCardFields>
                                    <MobileCardField label="Client" value={note.client?.name || '—'} />
                                    <MobileCardField
                                        label="Invoice"
                                        value={note.invoice ? (
                                            <Link href={`/invoices/${note.invoice.id}`} className="text-primary-600 hover:text-primary-700">
                                                {note.invoice.invoiceNumber}
                                            </Link>
                                        ) : '—'}
                                    />
                                </MobileCardFields>
                                <MobileCardActions>
                                    <Link
                                        href={`/accounting/credit-notes/${note.id}`}
                                        className="rounded-md border border-slate-200 px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest text-slate-600"
                                        aria-label={`View ${note.creditNoteNumber}`}
                                    >
                                        View
                                    </Link>
                                    {note.status === 'draft' && (
                                        <>
                                            <Link
                                                href={`/accounting/credit-notes/${note.id}?edit=1`}
                                                className="rounded-md border border-amber-200 px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest text-amber-700"
                                                aria-label={`Edit ${note.creditNoteNumber}`}
                                            >
                                                Edit
                                            </Link>
                                            {canDelete && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleDelete(note)}
                                                    className="rounded-md border border-rose-200 px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest text-rose-600"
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
