'use client';

import { useState, useEffect } from 'react';
import { accountingApi, LedgerAccount, JournalEntry, downloadCsv } from '@/lib/api/accounting';
import { FileText, Plus, Trash2, RefreshCw, Pencil, Download } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { format } from 'date-fns';
import { useCurrency } from '@/context/CurrencyContext';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCardList,
    MobileCard,
    MobileCardHeader,
    MobileCardActions,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';

interface JournalLineForm {
    accountId: string;
    debit: number;
    credit: number;
}

const emptyLines = (): JournalLineForm[] => [
    { accountId: '', debit: 0, credit: 0 },
    { accountId: '', debit: 0, credit: 0 }
];

const SYSTEM_REF_PREFIXES = ['INV-', 'QTN-', 'PAY-', 'PAYROLL-', 'CN-', 'DN-', 'CRN-', 'DBN-'];

const isSystemLinked = (reference?: string | null) => {
    if (!reference) return false;
    const ref = reference.trim().toUpperCase();
    return SYSTEM_REF_PREFIXES.some(prefix => ref.startsWith(prefix));
};

export default function JournalEntryPage() {
    const { formatCurrency } = useCurrency();
    const toast = useToast();
    const { confirm } = useConfirm();
    const [entries, setEntries] = useState<JournalEntry[]>([]);
    const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const [formData, setFormData] = useState({
        date: new Date().toISOString().split('T')[0],
        description: '',
        reference: '',
        lines: emptyLines()
    });

    const fetchRecentEntries = async () => {
        try {
            const data = await accountingApi.getJournalEntries();
            setEntries(data);
        } catch (error) {
            toast.error('Failed to fetch recent entries');
        }
    };

    useEffect(() => {
        fetchAccounts();
        fetchRecentEntries();
    }, []);

    const fetchAccounts = async () => {
        try {
            const data = await accountingApi.getAccounts();
            setAccounts(data);
        } catch (error) {
            toast.error('Failed to fetch accounts');
        } finally {
            setIsLoading(false);
        }
    };

    const resetForm = () => {
        setFormData({
            date: new Date().toISOString().split('T')[0],
            description: '',
            reference: '',
            lines: emptyLines()
        });
        setEditingId(null);
    };

    const openCreate = () => {
        resetForm();
        setIsModalOpen(true);
    };

    const openEdit = (entry: JournalEntry) => {
        if (isSystemLinked(entry.reference)) {
            toast.error(`Cannot edit system-linked entry (${entry.reference}). Update the source document instead.`);
            return;
        }
        const reconciled = (entry.lines || []).some(l => !!l.reconciledAt);
        if (reconciled) {
            toast.error('Cannot edit: one or more lines are reconciled. Unreconcile first.');
            return;
        }

        setEditingId(entry.id);
        const lines = (entry.lines || []).map(l => ({
            accountId: l.accountId,
            debit: Number(l.debit) || 0,
            credit: Number(l.credit) || 0
        }));
        while (lines.length < 2) {
            lines.push({ accountId: '', debit: 0, credit: 0 });
        }
        setFormData({
            date: entry.date ? new Date(entry.date).toISOString().split('T')[0] : new Date().toISOString().split('T')[0],
            description: entry.description || '',
            reference: entry.reference || '',
            lines
        });
        setIsModalOpen(true);
    };

    const handleAddLine = () => {
        setFormData({
            ...formData,
            lines: [...formData.lines, { accountId: '', debit: 0, credit: 0 }]
        });
    };

    const handleRemoveLine = (index: number) => {
        if (formData.lines.length <= 2) return;
        const newLines = formData.lines.filter((_, i) => i !== index);
        setFormData({ ...formData, lines: newLines });
    };

    const updateLine = (index: number, field: keyof JournalLineForm, value: any) => {
        const newLines = [...formData.lines];
        newLines[index] = { ...newLines[index], [field]: value };
        setFormData({ ...formData, lines: newLines });
    };

    const calculateTotals = () => {
        const totalDebit = formData.lines.reduce((sum, line) => sum + (Number(line.debit) || 0), 0);
        const totalCredit = formData.lines.reduce((sum, line) => sum + (Number(line.credit) || 0), 0);
        return { totalDebit, totalCredit, difference: totalDebit - totalCredit };
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        const { totalDebit, difference } = calculateTotals();

        if (Math.abs(difference) > 0.01) {
            toast.error(`Entry is unbalanced. Difference: ${difference.toFixed(2)}`);
            return;
        }

        if (totalDebit === 0) {
            toast.error('Entry must have a value > 0');
            return;
        }

        try {
            setIsSubmitting(true);
            if (editingId) {
                await accountingApi.updateJournalEntry(editingId, formData);
                toast.success('Journal entry updated successfully');
            } else {
                await accountingApi.createJournalEntry(formData);
                toast.success('Journal entry posted successfully');
            }
            setIsModalOpen(false);
            resetForm();
            fetchRecentEntries();
            try {
                await accountingApi.reconcileLedger();
            } catch {
                // non-blocking; Sync Ledgers remains available
            }
        } catch (error: any) {
            toast.error(error.response?.data?.error || `Failed to ${editingId ? 'update' : 'post'} entry`);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (entry: JournalEntry) => {
        if (isSystemLinked(entry.reference)) {
            toast.error(`Cannot delete system-linked entry (${entry.reference}). Reverse/void the source document instead.`);
            return;
        }

        const reconciled = (entry.lines || []).some(l => !!l.reconciledAt);
        const confirmMsg = reconciled
            ? 'This entry has reconciled lines and cannot be deleted until unreconciled. Continue to check?'
            : `Delete journal entry ${entry.reference || entry.id}? Account balances will be reverted and ledgers stay in sync.`;

        const ok = await confirm({
            title: 'Delete journal entry',
            message: confirmMsg,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;

        try {
            await accountingApi.deleteJournalEntry(entry.id);
            toast.success('Journal entry deleted');
            fetchRecentEntries();
            try {
                await accountingApi.reconcileLedger();
            } catch {
                // non-blocking
            }
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete entry');
        }
    };

    const handleSync = async () => {
        try {
            toast.info('Syncing ledger balances…');
            await accountingApi.reconcileLedger();
            toast.success('Ledgers synced successfully');
            fetchRecentEntries();
        } catch (error) {
            toast.error('Sync failed');
        }
    };

    const handleExport = async () => {
        try {
            toast.info('Exporting journal entries…');
            await accountingApi.downloadExport(
                'JOURNAL',
                `Journal_Entries_${new Date().toISOString().split('T')[0]}.csv`,
                undefined,
                undefined,
                { format: 'csv' }
            );
            toast.success('Journal exported');
        } catch {
            try {
                const rows: (string | number)[][] = [];
                for (const entry of entries) {
                    for (const line of entry.lines || []) {
                        rows.push([
                            entry.date ? format(new Date(entry.date), 'yyyy-MM-dd') : '',
                            entry.reference || '',
                            entry.description || '',
                            line.account?.code || '',
                            line.account?.name || '',
                            Number(line.debit),
                            Number(line.credit),
                            entry.status
                        ]);
                    }
                }
                downloadCsv(
                    `Journal_Entries_${new Date().toISOString().split('T')[0]}.csv`,
                    ['Date', 'Reference', 'Description', 'Account Code', 'Account Name', 'Debit', 'Credit', 'Status'],
                    rows
                );
                toast.success('Journal exported');
            } catch {
                toast.error('Export failed');
            }
        }
    };

    const { totalDebit, totalCredit, difference } = calculateTotals();
    const accountOptions = accounts.map(acc => ({
        label: `${acc.code} · ${acc.name}`,
        value: acc.id,
        description: acc.type
    }));

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Journal entries"
                subtitle="Record manual general ledger adjustments and review posted entries"
                icon={FileText}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleSync}
                            className="btn-secondary gap-2 whitespace-nowrap"
                            title="Recalculate account balances from posted journal lines"
                        >
                            <RefreshCw size={14} className={isLoading ? 'animate-spin' : ''} aria-hidden="true" />
                            Sync ledgers
                        </button>
                        <button type="button" onClick={handleExport} className="btn-secondary gap-2 whitespace-nowrap">
                            <Download size={14} aria-hidden="true" />
                            Export CSV
                        </button>
                        <button type="button" onClick={openCreate} className="btn-primary gap-2 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" />
                            New entry
                        </button>
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                <MicroBentoCard
                    label="Journal entries"
                    value={isLoading ? '—' : entries.length}
                    sublabel="Recorded ledger vouchers"
                    highlight
                    visual="bars"
                />
                <MicroBentoCard
                    label="Manual vouchers"
                    value={isLoading ? '—' : entries.filter((e) => !isSystemLinked(e.reference)).length}
                    sublabel={`${entries.filter((e) => isSystemLinked(e.reference)).length} system-linked`}
                    badge="Editable"
                    badgeTone="info"
                />
                <MicroBentoCard
                    label="Ledger volume"
                    value={
                        isLoading
                            ? '—'
                            : formatCurrency(
                                  entries.reduce(
                                      (sum, e) => sum + e.lines.reduce((s, l) => s + Number(l.debit || 0), 0),
                                      0
                                  )
                              )
                    }
                    sublabel="Cumulative debit total"
                    badge="Balanced"
                    badgeTone="success"
                />
                <MicroBentoCard
                    label="Ledger accounts"
                    value={isLoading ? '—' : accounts.length}
                    sublabel="Active chart of accounts"
                    badge="COA"
                    badgeTone="neutral"
                />
            </div>

            {!isLoading && entries.length === 0 ? (
                <EmptyState
                    icon={FileText}
                    title="No journal entries"
                    description="Create a manual journal entry to adjust ledger accounts or record opening balances."
                    action={
                        <button type="button" onClick={openCreate} className="btn-primary gap-2 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" />
                            New entry
                        </button>
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Date</th>
                                    <th className="text-left">Reference</th>
                                    <th className="text-left w-1/3">Description</th>
                                    <th className="text-right">Total debit</th>
                                    <th className="text-right">Lines</th>
                                    <th className="text-right w-24">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {isLoading ? (
                                    <TableRowSkeleton rows={6} columns={6} />
                                ) : entries.map((entry) => {
                                    const total = entry.lines.reduce((sum, l) => sum + Number(l.debit), 0);
                                    const locked = isSystemLinked(entry.reference);
                                    return (
                                        <tr key={entry.id}>
                                            <td className="text-[#64748b] tabular-nums">{format(new Date(entry.date), 'dd MMM yyyy')}</td>
                                            <td>
                                                <div className="flex items-center gap-2">
                                                    <span className="font-medium text-[#0f172a]">{entry.reference || '—'}</span>
                                                    {locked && (
                                                        <span className="ent-badge ent-badge-warning">System</span>
                                                    )}
                                                </div>
                                            </td>
                                            <td className="text-[#475569]">{entry.description || '—'}</td>
                                            <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">
                                                {formatCurrency(total)}
                                            </td>
                                            <td className="text-right text-[12px] text-[#64748b] tabular-nums">
                                                {entry.lines.length} {entry.lines.length === 1 ? 'line' : 'lines'}
                                            </td>
                                            <td className="text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => openEdit(entry)}
                                                        disabled={locked}
                                                        className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                                                        title={locked ? 'System-linked entry' : 'Edit entry'}
                                                        aria-label={`Edit ${entry.reference || entry.id}`}
                                                    >
                                                        <Pencil size={14} aria-hidden="true" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDelete(entry)}
                                                        disabled={locked}
                                                        className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                                                        title={locked ? 'System-linked entry' : 'Delete entry'}
                                                        aria-label={`Delete ${entry.reference || entry.id}`}
                                                    >
                                                        <Trash2 size={14} aria-hidden="true" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>

                    {isLoading ? (
                        <MobileCardSkeleton label="Loading journal entries" rows={4} />
                    ) : (
                        <MobileCardList label="Journal entries">
                            {entries.map((entry) => {
                                const total = entry.lines.reduce((sum, l) => sum + Number(l.debit), 0);
                                const locked = isSystemLinked(entry.reference);
                                return (
                                    <MobileCard key={entry.id}>
                                        <MobileCardHeader
                                            primary={
                                                <span className="inline-flex items-center gap-2">
                                                    {entry.reference || 'Journal entry'}
                                                    {locked && <span className="ent-badge ent-badge-warning">System</span>}
                                                </span>
                                            }
                                            secondary={`${format(new Date(entry.date), 'dd MMM yyyy')} · ${entry.lines.length} ${entry.lines.length === 1 ? 'line' : 'lines'}`}
                                            right={
                                                <span className="font-mono text-[13px] font-semibold tabular-nums text-[#0f172a]">
                                                    {formatCurrency(total)}
                                                </span>
                                            }
                                        />
                                        {entry.description && (
                                            <p className="text-[12.5px] text-[#475569] line-clamp-2">{entry.description}</p>
                                        )}
                                        <MobileCardActions>
                                            <button
                                                type="button"
                                                onClick={() => openEdit(entry)}
                                                disabled={locked}
                                                className="btn-secondary h-8 px-3 text-[12px] disabled:opacity-30"
                                            >
                                                Edit
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleDelete(entry)}
                                                disabled={locked}
                                                className="ent-button-danger h-8 px-3 text-[12px] disabled:opacity-30"
                                            >
                                                Delete
                                            </button>
                                        </MobileCardActions>
                                    </MobileCard>
                                );
                            })}
                        </MobileCardList>
                    )}
                </div>
            )}

            <Dialog
                isOpen={isModalOpen}
                onClose={() => { setIsModalOpen(false); resetForm(); }}
                title={editingId ? 'Edit journal entry' : 'New journal entry'}
                subtitle="Debits and credits must balance before posting"
                icon={<FileText size={16} />}
                maxWidth="4xl"
            >
                <div className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="ent-form-group">
                            <label htmlFor="journal-date" className="ent-label">Date</label>
                            <input
                                id="journal-date"
                                type="date"
                                className="ent-input tabular-nums"
                                value={formData.date}
                                onChange={e => setFormData({ ...formData, date: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label htmlFor="journal-ref" className="ent-label">Reference</label>
                            <input
                                id="journal-ref"
                                type="text"
                                className="ent-input"
                                placeholder="e.g. JV-001"
                                value={formData.reference}
                                onChange={e => setFormData({ ...formData, reference: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label htmlFor="journal-desc" className="ent-label">Description</label>
                            <input
                                id="journal-desc"
                                type="text"
                                className="ent-input"
                                placeholder="e.g. Salary adjustment"
                                value={formData.description}
                                onChange={e => setFormData({ ...formData, description: e.target.value })}
                            />
                        </div>
                    </div>

                    <div className="rounded-xl border border-slate-900/[0.08] overflow-hidden bg-white">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left w-1/2">Account</th>
                                    <th className="text-right w-1/5">Debit</th>
                                    <th className="text-right w-1/5">Credit</th>
                                    <th className="w-12"></th>
                                </tr>
                            </thead>
                            <tbody>
                                {formData.lines.map((line, index) => (
                                    <tr key={index}>
                                        <td>
                                            <CustomSelect
                                                options={accountOptions}
                                                value={line.accountId}
                                                onChange={val => updateLine(index, 'accountId', val)}
                                                placeholder="Select account…"
                                                ariaLabel={`Account for line ${index + 1}`}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                className="ent-input h-9 text-right tabular-nums"
                                                value={line.debit}
                                                onChange={e => updateLine(index, 'debit', parseFloat(e.target.value) || 0)}
                                                onFocus={e => e.target.select()}
                                                disabled={line.credit > 0}
                                            />
                                        </td>
                                        <td>
                                            <input
                                                type="number"
                                                className="ent-input h-9 text-right tabular-nums"
                                                value={line.credit}
                                                onChange={e => updateLine(index, 'credit', parseFloat(e.target.value) || 0)}
                                                onFocus={e => e.target.select()}
                                                disabled={line.debit > 0}
                                            />
                                        </td>
                                        <td className="text-center">
                                            <button
                                                type="button"
                                                onClick={() => handleRemoveLine(index)}
                                                className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors disabled:opacity-30"
                                                disabled={formData.lines.length <= 2}
                                                aria-label={`Remove line ${index + 1}`}
                                            >
                                                <Trash2 size={14} aria-hidden="true" />
                                            </button>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                            <tfoot>
                                <tr className="bg-[#f8fafc] border-t border-slate-900/[0.08]">
                                    <td className="px-4 py-3">
                                        <button
                                            type="button"
                                            onClick={handleAddLine}
                                            className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                        >
                                            <Plus size={13} aria-hidden="true" /> Add line
                                        </button>
                                    </td>
                                    <td className="px-4 py-3 text-right font-mono font-semibold text-[#0f172a] tabular-nums">{totalDebit.toFixed(2)}</td>
                                    <td className="px-4 py-3 text-right font-mono font-semibold text-[#0f172a] tabular-nums">{totalCredit.toFixed(2)}</td>
                                    <td></td>
                                </tr>
                            </tfoot>
                        </table>
                    </div>

                    <div className={`px-4 py-3 rounded-xl text-[13px] font-medium flex justify-between items-center ${Math.abs(difference) < 0.01
                        ? 'bg-[#e6f7ee] text-[#15803d]'
                        : 'bg-[#fdecec] text-[#be123c]'
                        }`}>
                        <span>Status: {Math.abs(difference) < 0.01 ? 'Balanced' : 'Unbalanced'}</span>
                        {Math.abs(difference) >= 0.01 && (
                            <span className="font-mono tabular-nums font-semibold">Difference: {difference.toFixed(2)}</span>
                        )}
                    </div>
                </div>

                <div className="mt-6 pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
                    <button
                        type="button"
                        onClick={() => { setIsModalOpen(false); resetForm(); }}
                        className="btn-secondary whitespace-nowrap"
                    >
                        Cancel
                    </button>
                    <button
                        type="button"
                        onClick={handleSubmit}
                        disabled={isSubmitting || Math.abs(difference) > 0.01}
                        className="btn-primary whitespace-nowrap"
                    >
                        {isSubmitting
                            ? (editingId ? 'Saving…' : 'Posting…')
                            : (editingId ? 'Save changes' : 'Post journal entry')}
                    </button>
                </div>
            </Dialog>
        </div>
    );
}
