'use client';

import { useState, useEffect } from 'react';
import { accountingApi, LedgerAccount, downloadCsv } from '@/lib/api/accounting';
import { BookOpen, Plus, Search, Layers, Activity, TrendingUp, Landmark, ShieldCheck, Pencil, Trash2, Download, RefreshCw } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useCurrency } from '@/context/CurrencyContext';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';

type AccountForm = {
    code: string;
    name: string;
    type: string;
    isActive: boolean;
};

const emptyForm: AccountForm = { code: '', name: '', type: 'asset', isActive: true };

const ACCOUNT_TYPE_BADGES: Record<string, string> = {
    asset: 'ent-badge-success',
    liability: 'ent-badge-warning',
    equity: 'ent-badge-info',
    income: 'ent-badge-lavender',
    expense: 'ent-badge-danger',
};

const ACCOUNT_TYPE_OPTIONS = [
    { label: 'Asset', value: 'asset' },
    { label: 'Liability', value: 'liability' },
    { label: 'Equity', value: 'equity' },
    { label: 'Income', value: 'income' },
    { label: 'Expense', value: 'expense' },
];

export default function ChartOfAccountsPage() {
    const { formatCurrency } = useCurrency();
    const toast = useToast();
    const { confirm } = useConfirm();
    const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
    const [isLoading, setIsLoading] = useState(true);
    const [searchQuery, setSearchQuery] = useState('');
    const [typeFilter, setTypeFilter] = useState('');
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingId, setEditingId] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [form, setForm] = useState<AccountForm>(emptyForm);

    useEffect(() => {
        fetchAccounts();
    }, []);

    const fetchAccounts = async () => {
        try {
            setIsLoading(true);
            const data = await accountingApi.getAccounts();
            setAccounts(data);
        } catch (error) {
            toast.error('Failed to fetch accounts');
        } finally {
            setIsLoading(false);
        }
    };

    const openCreate = () => {
        setEditingId(null);
        setForm(emptyForm);
        setIsModalOpen(true);
    };

    const openEdit = (account: LedgerAccount) => {
        setEditingId(account.id);
        setForm({
            code: account.code,
            name: account.name,
            type: account.type,
            isActive: account.isActive
        });
        setIsModalOpen(true);
    };

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setIsSubmitting(true);
            if (editingId) {
                await accountingApi.updateAccount(editingId, form);
                toast.success('Account updated successfully');
            } else {
                await accountingApi.createAccount({
                    code: form.code,
                    name: form.name,
                    type: form.type
                });
                toast.success('Account created successfully');
            }
            setIsModalOpen(false);
            setForm(emptyForm);
            setEditingId(null);
            fetchAccounts();
        } catch (error: any) {
            toast.error(error.response?.data?.error || `Failed to ${editingId ? 'update' : 'create'} account`);
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDelete = async (account: LedgerAccount) => {
        const ok = await confirm({
            title: 'Delete account',
            message: `Delete account ${account.code} – ${account.name}? This is only allowed if the account has no journal lines, salary links, or balance.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        try {
            await accountingApi.deleteAccount(account.id);
            toast.success('Account deleted');
            fetchAccounts();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete account');
        }
    };

    const handleExport = () => {
        try {
            downloadCsv(
                `Chart_of_Accounts_${new Date().toISOString().split('T')[0]}.csv`,
                ['Code', 'Name', 'Type', 'Balance', 'Active'],
                accounts.map(a => [a.code, a.name, a.type, Number(a.balance), a.isActive ? 'Yes' : 'No'])
            );
            toast.success('Chart of accounts exported');
        } catch {
            toast.error('Export failed');
        }
    };

    const filteredAccounts = accounts.filter(acc => {
        const matchesSearch =
            acc.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
            acc.code.toLowerCase().includes(searchQuery.toLowerCase());
        const matchesType = !typeFilter || acc.type === typeFilter;
        return matchesSearch && matchesType;
    });

    const stats = [
        { title: 'Total accounts', value: accounts.length, icon: Layers, pillClass: 'bg-slate-100 text-[#334155]' },
        { title: 'Active', value: accounts.filter(a => a.isActive).length, icon: Activity, pillClass: 'bg-[#e6f7ee] text-[#15803d]' },
        { title: 'Assets', value: accounts.filter(a => a.type === 'asset').length, icon: Landmark, pillClass: 'bg-[#e8f2ff] text-[#1d4ed8]' },
        { title: 'Liabilities', value: accounts.filter(a => a.type === 'liability').length, icon: ShieldCheck, pillClass: 'bg-[#fdecec] text-[#be123c]' },
        { title: 'Income & expenses', value: accounts.filter(a => ['income', 'expense'].includes(a.type)).length, icon: TrendingUp, pillClass: 'bg-[#fff2e5] text-[#c2410c]' },
    ];

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Chart of accounts"
                subtitle="Configure ledger accounts, categories, and opening balances"
                icon={BookOpen}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={async () => {
                                try {
                                    toast.info('Syncing ledger balances…');
                                    await accountingApi.reconcileLedger();
                                    toast.success('Ledgers synced successfully');
                                    fetchAccounts();
                                } catch (error) {
                                    toast.error('Sync failed');
                                }
                            }}
                            className="btn-secondary gap-2 whitespace-nowrap"
                            title="Recalculate account balances from posted journal lines"
                        >
                            <RefreshCw size={14} aria-hidden="true" />
                            Sync ledgers
                        </button>
                        <button type="button" onClick={handleExport} className="btn-secondary gap-2 whitespace-nowrap">
                            <Download size={14} aria-hidden="true" />
                            Export CSV
                        </button>
                        <button type="button" onClick={openCreate} className="btn-primary gap-2 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" />
                            Add account
                        </button>
                    </div>
                }
            />

            <div className="ent-kpi-strip grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
                {stats.map((stat) => (
                    <div key={stat.title} className="ent-kpi-cell flex items-center justify-between gap-3">
                        <div className="min-w-0">
                            <p className="text-[12px] font-medium text-[#64748b] truncate">{stat.title}</p>
                            <p className="text-[22px] font-semibold text-[#0f172a] tracking-[-0.025em] tabular-nums mt-0.5">{stat.value}</p>
                        </div>
                        <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${stat.pillClass}`}>
                            <stat.icon size={16} aria-hidden="true" />
                        </span>
                    </div>
                ))}
            </div>

            <div className="ent-card p-3 flex flex-col sm:flex-row items-center gap-3">
                <div className="relative flex-1 w-full">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748b]" aria-hidden="true" />
                    <input
                        type="text"
                        placeholder="Search accounts by name or code…"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="ent-input pl-9 h-9"
                    />
                </div>
                <div className="w-full sm:w-48">
                    <CustomSelect
                        options={[{ label: 'All types', value: '' }, ...ACCOUNT_TYPE_OPTIONS]}
                        value={typeFilter}
                        onChange={setTypeFilter}
                        searchable={false}
                        ariaLabel="Filter by account type"
                    />
                </div>
            </div>

            {!isLoading && filteredAccounts.length === 0 ? (
                <EmptyState
                    icon={BookOpen}
                    title="No accounts found"
                    description={searchQuery || typeFilter ? 'Try adjusting your search or type filter.' : 'Create your first ledger account to start recording entries.'}
                    action={!searchQuery && !typeFilter ? (
                        <button type="button" onClick={openCreate} className="btn-primary gap-2 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" />
                            Add account
                        </button>
                    ) : undefined}
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="px-5 py-3.5 border-b border-slate-900/[0.06] flex justify-between items-center gap-3">
                        <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Accounts</h2>
                        <span className="ent-badge ent-badge-neutral tabular-nums">{filteredAccounts.length} accounts</span>
                    </div>
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Code</th>
                                    <th className="text-left">Account name</th>
                                    <th className="text-left">Type</th>
                                    <th className="text-right">Balance</th>
                                    <th className="text-center">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {isLoading ? (
                                    <TableRowSkeleton rows={6} columns={6} />
                                ) : (
                                    filteredAccounts.map((account) => (
                                        <tr key={account.id} className="group">
                                            <td className="font-mono text-[12px] font-medium text-[#64748b] tabular-nums">
                                                {account.code}
                                            </td>
                                            <td>
                                                <a
                                                    href={`/accounting/reports/ledger/${account.id}`}
                                                    className="font-medium text-[#0f172a] hover:text-[#1d4ed8] transition-colors"
                                                >
                                                    {account.name}
                                                </a>
                                            </td>
                                            <td>
                                                <span className={`ent-badge capitalize ${ACCOUNT_TYPE_BADGES[account.type] || 'ent-badge-neutral'}`}>
                                                    {account.type}
                                                </span>
                                            </td>
                                            <td className="text-right font-mono font-semibold text-[#0f172a] tabular-nums">
                                                {formatCurrency(account.balance)}
                                            </td>
                                            <td className="text-center">
                                                <span className={`ent-badge ${account.isActive ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                                    <span className={`w-1.5 h-1.5 rounded-full ${account.isActive ? 'bg-[#16a34a]' : 'bg-[#64748b]'}`} aria-hidden="true" />
                                                    {account.isActive ? 'Active' : 'Inactive'}
                                                </span>
                                            </td>
                                            <td className="text-right">
                                                <div className="flex items-center justify-end gap-1">
                                                    <button
                                                        type="button"
                                                        onClick={() => openEdit(account)}
                                                        className="w-8 h-8 rounded-lg hover:bg-slate-100 text-[#64748b] hover:text-[#0f172a] inline-flex items-center justify-center transition-colors"
                                                        title="Edit account"
                                                        aria-label={`Edit ${account.name}`}
                                                    >
                                                        <Pencil size={14} aria-hidden="true" />
                                                    </button>
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDelete(account)}
                                                        className="w-8 h-8 rounded-lg hover:bg-[#fdecec] text-[#64748b] hover:text-[#be123c] inline-flex items-center justify-center transition-colors"
                                                        title="Delete account"
                                                        aria-label={`Delete ${account.name}`}
                                                    >
                                                        <Trash2 size={14} aria-hidden="true" />
                                                    </button>
                                                </div>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            <Dialog
                isOpen={isModalOpen}
                onClose={() => setIsModalOpen(false)}
                title={editingId ? 'Edit account' : 'Add account'}
                subtitle={editingId ? 'Update ledger account details' : 'Create a new general ledger account'}
                icon={<BookOpen size={16} />}
                maxWidth="md"
            >
                <form onSubmit={handleSubmit} className="space-y-4">
                    <div className="ent-form-group">
                        <CustomSelect
                            label="Account type"
                            options={ACCOUNT_TYPE_OPTIONS}
                            value={form.type}
                            onChange={(val) => setForm({ ...form, type: val })}
                            searchable={false}
                            ariaLabel="Account type"
                        />
                        {editingId && (
                            <p className="mt-1 text-[11.5px] text-[#c2410c]">
                                Type cannot be changed if the account already has journal lines.
                            </p>
                        )}
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label htmlFor="coa-account-code" className="ent-label">Account code</label>
                            <input
                                id="coa-account-code"
                                type="text"
                                required
                                className="ent-input font-mono"
                                placeholder="e.g. 1005"
                                value={form.code}
                                onChange={(e) => setForm({ ...form, code: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label htmlFor="coa-account-name" className="ent-label">Account name</label>
                            <input
                                id="coa-account-name"
                                type="text"
                                required
                                className="ent-input"
                                placeholder="e.g. Petty Cash"
                                value={form.name}
                                onChange={(e) => setForm({ ...form, name: e.target.value })}
                            />
                        </div>
                    </div>

                    {editingId && (
                        <label className="inline-flex items-center gap-2 text-[13px] font-medium text-[#334155] cursor-pointer">
                            <input
                                type="checkbox"
                                checked={form.isActive}
                                onChange={(e) => setForm({ ...form, isActive: e.target.checked })}
                                className="w-4 h-4 rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                            />
                            Active account
                        </label>
                    )}

                    <div className="pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2">
                        <button
                            type="button"
                            onClick={() => setIsModalOpen(false)}
                            className="btn-secondary whitespace-nowrap"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={isSubmitting}
                            className="btn-primary whitespace-nowrap"
                        >
                            {isSubmitting
                                ? (editingId ? 'Saving…' : 'Creating…')
                                : (editingId ? 'Save changes' : 'Create account')}
                        </button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
