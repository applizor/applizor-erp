'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import {
    Banknote, CheckCheck, FileText, FileUp, Landmark, Link2, RefreshCw, Undo2,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Skeleton, TableRowSkeleton } from '@/components/ui/Skeleton';
import { EmptyState } from '@/components/ui/EmptyState';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import {
    accountingApi,
    BankStatementDetail,
    BankStatementSummary,
    LedgerAccount,
    ReconciliationSnapshot,
} from '@/lib/api/accounting';
import { formatCurrency, formatDate } from '@/lib/format';
import { StatementImportDialog } from './StatementImportDialog';
import { StatementDetailPanel } from './StatementDetailPanel';

export default function ReconciliationPage() {
    const { can } = usePermission();
    const canRead = can('Accounting', 'read');
    const canUpdate = can('Accounting', 'update');
    const toast = useToast();

    const [accounts, setAccounts] = useState<LedgerAccount[]>([]);
    const [accountId, setAccountId] = useState('');
    const [asOn, setAsOn] = useState('');
    const [accountsError, setAccountsError] = useState('');

    const [snapshot, setSnapshot] = useState<ReconciliationSnapshot | null>(null);
    const [snapshotLoading, setSnapshotLoading] = useState(false);
    const [snapshotError, setSnapshotError] = useState('');

    const [statements, setStatements] = useState<BankStatementSummary[]>([]);
    const [statementsLoading, setStatementsLoading] = useState(false);
    const [statementsError, setStatementsError] = useState('');

    const [selectedStatementId, setSelectedStatementId] = useState('');
    const [statementDetail, setStatementDetail] = useState<BankStatementDetail | null>(null);
    const [statementLoading, setStatementLoading] = useState(false);
    const [statementError, setStatementError] = useState('');

    const [selectedLineIds, setSelectedLineIds] = useState<string[]>([]);
    const [isMarking, setIsMarking] = useState(false);
    const [importOpen, setImportOpen] = useState(false);

    const bankAccounts = useMemo(() => accounts.filter(account => account.type === 'asset'), [accounts]);

    useEffect(() => {
        if (!canRead) return;
        accountingApi.getAccounts()
            .then(data => {
                const list = Array.isArray(data) ? data : [];
                setAccounts(list);
                const firstBank = list.find(account => account.type === 'asset');
                if (firstBank) setAccountId(prev => prev || firstBank.id);
            })
            .catch((err: any) => setAccountsError(err?.response?.data?.error || 'Failed to load ledger accounts'));
    }, [canRead]);

    const loadSnapshot = useCallback(async () => {
        if (!accountId) return;
        try {
            setSnapshotLoading(true);
            setSnapshotError('');
            const data = await accountingApi.getReconciliationSnapshot(accountId, asOn || undefined);
            setSnapshot(data);
            setSelectedLineIds([]);
        } catch (err: any) {
            setSnapshotError(err?.response?.data?.error || 'Failed to load reconciliation snapshot');
            setSnapshot(null);
        } finally {
            setSnapshotLoading(false);
        }
    }, [accountId, asOn]);

    const loadStatements = useCallback(async () => {
        if (!accountId) return;
        try {
            setStatementsLoading(true);
            setStatementsError('');
            const data = await accountingApi.getBankStatements(accountId);
            setStatements(Array.isArray(data) ? data : []);
        } catch (err: any) {
            setStatementsError(err?.response?.data?.error || 'Failed to load bank statements');
            setStatements([]);
        } finally {
            setStatementsLoading(false);
        }
    }, [accountId]);

    const loadStatement = useCallback(async (id: string) => {
        try {
            setStatementLoading(true);
            setStatementError('');
            const data = await accountingApi.getBankStatement(id);
            setStatementDetail(data);
        } catch (err: any) {
            setStatementError(err?.response?.data?.error || 'Failed to load the bank statement');
            setStatementDetail(null);
        } finally {
            setStatementLoading(false);
        }
    }, []);

    useEffect(() => {
        if (!canRead) return;
        loadSnapshot();
    }, [canRead, loadSnapshot]);

    useEffect(() => {
        if (!canRead) return;
        loadStatements();
        setSelectedStatementId('');
        setStatementDetail(null);
    }, [canRead, loadStatements]);

    useEffect(() => {
        if (selectedStatementId) loadStatement(selectedStatementId);
    }, [selectedStatementId, loadStatement]);

    const refreshAll = useCallback(async () => {
        await Promise.all([loadSnapshot(), loadStatements()]);
        if (selectedStatementId) await loadStatement(selectedStatementId);
    }, [loadSnapshot, loadStatements, loadStatement, selectedStatementId]);

    const journalLines = useMemo(() => {
        const map = new Map<string, ReconciliationSnapshot['entries'][number]>();
        for (const line of snapshot?.entries || []) map.set(line.id, line);
        for (const line of snapshot?.unreconciledEntries || []) map.set(line.id, line);
        return Array.from(map.values()).sort((a, b) => {
            const ra = a.reconciledAt ? 1 : 0;
            const rb = b.reconciledAt ? 1 : 0;
            if (ra !== rb) return ra - rb;
            return new Date(b.journalEntry?.date || 0).getTime() - new Date(a.journalEntry?.date || 0).getTime();
        });
    }, [snapshot]);

    const unreconciledLines = journalLines.filter(line => !line.reconciledAt);
    const allSelected = unreconciledLines.length > 0 && selectedLineIds.length === unreconciledLines.length;

    const toggleLine = (id: string) => {
        setSelectedLineIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
    };

    const handleMark = async () => {
        if (selectedLineIds.length === 0) return;
        try {
            setIsMarking(true);
            const result = await accountingApi.markReconciled(selectedLineIds);
            toast.success(result.message);
            if (result.ignored > 0) toast.warning(`${result.ignored} line(s) were ignored (not in this company).`);
            await refreshAll();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to mark lines reconciled');
        } finally {
            setIsMarking(false);
        }
    };

    const handleUnmark = async (lineId: string) => {
        try {
            const result = await accountingApi.unmarkReconciled([lineId]);
            if (result.blocked > 0) {
                toast.warning('This line is matched to a bank statement. Unmatch it first.');
            } else {
                toast.success(result.message);
            }
            await refreshAll();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to unmark line');
        }
    };

    if (!canRead) return <AccessDenied />;

    return (
        <div className="space-y-4 pb-8">
            <PageHeader
                title="Bank reconciliation"
                subtitle="Match journal lines against imported bank statements"
                icon={Landmark}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button type="button" onClick={refreshAll} className="btn-secondary gap-2 whitespace-nowrap">
                            <RefreshCw size={14} aria-hidden="true" />
                            Refresh
                        </button>
                        {canUpdate && (
                            <button
                                type="button"
                                onClick={() => setImportOpen(true)}
                                disabled={!accountId}
                                className="btn-primary gap-2 whitespace-nowrap"
                            >
                                <FileUp size={14} aria-hidden="true" />
                                Import statement
                            </button>
                        )}
                    </div>
                }
            />

            <div className="ent-card flex flex-col gap-3 p-3.5 lg:flex-row lg:items-end">
                <div className="flex-1">
                    <CustomSelect
                        label="Bank ledger account"
                        options={bankAccounts.map(account => ({
                            label: `${account.code} · ${account.name}`,
                            value: account.id,
                        }))}
                        value={accountId}
                        onChange={setAccountId}
                        placeholder="Select account…"
                        ariaLabel="Bank ledger account"
                    />
                </div>
                <div>
                    <label htmlFor="reconciliation-ason" className="ent-label mb-1.5">As on</label>
                    <input
                        id="reconciliation-ason"
                        type="date"
                        className="ent-input h-9 tabular-nums"
                        value={asOn}
                        onChange={e => setAsOn(e.target.value)}
                    />
                </div>
                {accountsError && <p role="alert" className="pb-2 text-[12px] font-medium text-[#be123c]">{accountsError}</p>}
            </div>

            {bankAccounts.length === 0 && !accountsError ? (
                <EmptyState
                    icon={Banknote}
                    title="No bank ledger accounts"
                    description="Create an asset ledger account for your bank in Chart of accounts to reconcile it."
                    action={<Link href="/accounting/chart-of-accounts" className="btn-primary whitespace-nowrap">Open chart of accounts</Link>}
                />
            ) : !accountId ? (
                <EmptyState
                    icon={Landmark}
                    title="Select a bank account"
                    description="Choose a ledger account above to see its journal lines and imported statements."
                />
            ) : (
                <>
                    {snapshotLoading ? (
                        <div className="ent-kpi-strip grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
                            {Array.from({ length: 3 }).map((_, index) => (
                                <div key={index} className="ent-kpi-cell">
                                    <Skeleton className="h-3 w-1/2" />
                                    <Skeleton className="mt-2 h-6 w-2/3" />
                                </div>
                            ))}
                        </div>
                    ) : snapshot ? (
                        <div className="ent-kpi-strip grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-slate-900/[0.06]">
                            <div className="ent-kpi-cell ent-hero-tint flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-[12px] font-medium text-[#64748b]">Ledger balance</p>
                                    <p className="mt-0.5 text-[22px] font-semibold tabular-nums tracking-[-0.025em] text-[#0f172a]">
                                        {formatCurrency(snapshot.balance)}
                                    </p>
                                    <p className="mt-0.5 text-[11.5px] text-[#64748b]">As on {formatDate(snapshot.asOn)}</p>
                                </div>
                                <span className="w-9 h-9 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                                    <Landmark size={16} aria-hidden="true" />
                                </span>
                            </div>
                            <div className="ent-kpi-cell flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-[12px] font-medium text-[#64748b]">Journal lines</p>
                                    <p className="mt-0.5 text-[22px] font-semibold tabular-nums tracking-[-0.025em] text-[#0f172a]">
                                        {snapshot.totalEntries}
                                    </p>
                                    <p className="mt-0.5 text-[11.5px] text-[#64748b]">Total entries</p>
                                </div>
                                <span className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
                                    <FileText size={16} aria-hidden="true" />
                                </span>
                            </div>
                            <div className="ent-kpi-cell flex items-center justify-between gap-3">
                                <div>
                                    <p className="text-[12px] font-medium text-[#64748b]">Unreconciled</p>
                                    <p className="mt-0.5 text-[22px] font-semibold tabular-nums tracking-[-0.025em] text-[#0f172a]">
                                        {snapshot.unreconciledCount}
                                    </p>
                                    <p className="mt-0.5 text-[11.5px] text-[#64748b]">
                                        {snapshot.unreconciledCount > 0 ? 'Lines need review' : 'Fully reconciled'}
                                    </p>
                                </div>
                                <span className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${snapshot.unreconciledCount > 0 ? 'bg-[#fff2e5] text-[#c2410c]' : 'bg-[#e6f7ee] text-[#15803d]'}`}>
                                    <CheckCheck size={16} aria-hidden="true" />
                                </span>
                            </div>
                        </div>
                    ) : snapshotError ? (
                        <div className="ent-card p-4 border-[#be123c]/20">
                            <p role="alert" className="text-[12.5px] font-medium text-[#be123c]">{snapshotError}</p>
                            <button type="button" onClick={loadSnapshot} className="btn-secondary mt-2 whitespace-nowrap">Retry</button>
                        </div>
                    ) : null}

                    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
                        {/* Journal lines pane */}
                        <div className="ent-card overflow-hidden">
                            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-900/[0.06] px-5 py-3.5">
                                <div>
                                    <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Journal lines</h2>
                                    <p className="mt-0.5 text-[11.5px] text-[#64748b]">
                                        Recent lines for this account
                                    </p>
                                </div>
                                {canUpdate && (
                                    <button
                                        type="button"
                                        onClick={handleMark}
                                        disabled={selectedLineIds.length === 0 || isMarking}
                                        className="btn-primary h-8 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
                                    >
                                        <CheckCheck size={14} aria-hidden="true" />
                                        {isMarking ? 'Marking…' : `Mark reconciled (${selectedLineIds.length})`}
                                    </button>
                                )}
                            </div>
                            <div className="ent-table-container max-h-[420px] overflow-y-auto">
                                <table className="ent-table">
                                    <caption className="sr-only">Journal lines for the selected account</caption>
                                    <thead>
                                        <tr>
                                            <th className="w-10">
                                                <input
                                                    type="checkbox"
                                                    checked={allSelected}
                                                    onChange={e => setSelectedLineIds(e.target.checked ? unreconciledLines.map(line => line.id) : [])}
                                                    aria-label="Select all unreconciled lines"
                                                    disabled={unreconciledLines.length === 0}
                                                    className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                                />
                                            </th>
                                            <th>Date</th>
                                            <th>Journal</th>
                                            <th className="text-right">Debit</th>
                                            <th className="text-right">Credit</th>
                                            <th>Status</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {snapshotLoading ? (
                                            <TableRowSkeleton rows={6} columns={6} />
                                        ) : journalLines.length === 0 ? (
                                            <tr>
                                                <td colSpan={6} className="py-8 text-center text-[12.5px] text-[#64748b]">
                                                    No journal lines for this account
                                                </td>
                                            </tr>
                                        ) : journalLines.map(line => (
                                            <tr key={line.id} className={line.reconciledAt ? 'bg-slate-50/50' : ''}>
                                                <td>
                                                    <input
                                                        type="checkbox"
                                                        checked={selectedLineIds.includes(line.id)}
                                                        onChange={() => toggleLine(line.id)}
                                                        disabled={!!line.reconciledAt}
                                                        aria-label={`Select journal line ${line.journalEntry?.reference || line.id}`}
                                                        className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                                    />
                                                </td>
                                                <td className="text-[#64748b] tabular-nums">{formatDate(line.journalEntry?.date)}</td>
                                                <td>
                                                    <div className="text-[13px] font-medium text-[#0f172a]">{line.journalEntry?.reference || 'No reference'}</div>
                                                    <div className="max-w-[180px] truncate text-[11.5px] text-[#64748b]" title={line.journalEntry?.description || line.description || ''}>
                                                        {line.journalEntry?.description || line.description || 'Journal line'}
                                                    </div>
                                                </td>
                                                <td className="text-right font-mono tabular-nums">{Number(line.debit) ? formatCurrency(line.debit) : '—'}</td>
                                                <td className="text-right font-mono tabular-nums">{Number(line.credit) ? formatCurrency(line.credit) : '—'}</td>
                                                <td>
                                                    {line.reconciledAt ? (
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="ent-badge ent-badge-success">
                                                                <span className="h-1.5 w-1.5 rounded-full bg-[#16a34a]" aria-hidden="true" />
                                                                Reconciled
                                                            </span>
                                                            {canUpdate && (
                                                                <button
                                                                    type="button"
                                                                    onClick={() => handleUnmark(line.id)}
                                                                    className="w-7 h-7 rounded-lg text-[#64748b] transition-colors hover:bg-[#fff2e5] hover:text-[#c2410c] inline-flex items-center justify-center"
                                                                    aria-label={`Unmark journal line ${line.journalEntry?.reference || line.id}`}
                                                                    title="Unmark reconciled"
                                                                >
                                                                    <Undo2 size={12} aria-hidden="true" />
                                                                </button>
                                                            )}
                                                        </div>
                                                    ) : (
                                                        <span className="ent-badge ent-badge-warning">
                                                            <span className="h-1.5 w-1.5 rounded-full bg-[#ea580c]" aria-hidden="true" />
                                                            Open
                                                        </span>
                                                    )}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Statements pane */}
                        <div className="ent-card overflow-hidden">
                            <div className="border-b border-slate-900/[0.06] px-5 py-3.5">
                                <h2 className="text-[13.5px] font-semibold text-[#0f172a]">Bank statements</h2>
                                <p className="mt-0.5 text-[11.5px] text-[#64748b]">
                                    Imported statements for this account
                                </p>
                            </div>
                            {statementsLoading ? (
                                <div className="space-y-2 p-4">
                                    {Array.from({ length: 4 }).map((_, index) => (
                                        <Skeleton key={index} className="h-12 w-full" />
                                    ))}
                                </div>
                            ) : statementsError ? (
                                <div className="p-4">
                                    <p role="alert" className="text-[12.5px] font-medium text-[#be123c]">{statementsError}</p>
                                    <button type="button" onClick={loadStatements} className="btn-secondary mt-2 whitespace-nowrap">Retry</button>
                                </div>
                            ) : statements.length === 0 ? (
                                <div className="p-4">
                                    <EmptyState
                                        icon={Landmark}
                                        title="No bank statements"
                                        description="Import a CSV statement to match it against journal lines."
                                        action={canUpdate ? (
                                            <button type="button" onClick={() => setImportOpen(true)} className="btn-primary gap-2 whitespace-nowrap">
                                                <FileUp size={14} aria-hidden="true" />
                                                Import statement
                                            </button>
                                        ) : undefined}
                                    />
                                </div>
                            ) : (
                                <ul className="divide-y divide-slate-100/80">
                                    {statements.map(statement => {
                                        const isSelected = statement.id === selectedStatementId;
                                        return (
                                            <li key={statement.id}>
                                                <button
                                                    type="button"
                                                    onClick={() => setSelectedStatementId(isSelected ? '' : statement.id)}
                                                    aria-pressed={isSelected}
                                                    className={`flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors ${isSelected ? 'bg-[#e8f2ff]/60' : 'hover:bg-white/75'}`}
                                                >
                                                    <div className="min-w-0">
                                                        <p className="truncate text-[13px] font-semibold text-[#0f172a]">{statement.fileName || 'Statement'}</p>
                                                        <p className="mt-0.5 text-[11.5px] text-[#64748b] tabular-nums">
                                                            {formatDate(statement.statementFrom)} → {formatDate(statement.statementTo)}
                                                        </p>
                                                    </div>
                                                    <div className="flex shrink-0 items-center gap-2">
                                                        <span className={`ent-badge ${statement.matchedCount === statement.lineCount && statement.lineCount > 0 ? 'ent-badge-success' : 'ent-badge-warning'}`}>
                                                            <span className={`h-1.5 w-1.5 rounded-full ${statement.matchedCount === statement.lineCount && statement.lineCount > 0 ? 'bg-[#16a34a]' : 'bg-[#ea580c]'}`} aria-hidden="true" />
                                                            {statement.matchedCount}/{statement.lineCount}
                                                        </span>
                                                        <Link2 size={14} className={isSelected ? 'text-[#111827]' : 'text-[#94a3b8]'} aria-hidden="true" />
                                                    </div>
                                                </button>
                                            </li>
                                        );
                                    })}
                                </ul>
                            )}
                        </div>
                    </div>

                    {selectedStatementId && (
                        statementLoading ? (
                            <div className="ent-card space-y-3 p-5">
                                <Skeleton className="h-5 w-1/3" />
                                <Skeleton className="h-32 w-full" />
                            </div>
                        ) : statementError ? (
                            <div className="ent-card border-[#be123c]/20 p-5">
                                <p role="alert" className="text-[12.5px] font-medium text-[#be123c]">{statementError}</p>
                                <button type="button" onClick={() => loadStatement(selectedStatementId)} className="btn-secondary mt-2 whitespace-nowrap">Retry</button>
                            </div>
                        ) : statementDetail ? (
                            <StatementDetailPanel
                                statement={statementDetail}
                                snapshot={snapshot}
                                canUpdate={canUpdate}
                                onChanged={refreshAll}
                                onDeleted={() => {
                                    setSelectedStatementId('');
                                    setStatementDetail(null);
                                    loadStatements();
                                    loadSnapshot();
                                }}
                            />
                        ) : null
                    )}
                </>
            )}

            <StatementImportDialog
                isOpen={importOpen}
                onClose={() => setImportOpen(false)}
                accounts={bankAccounts}
                defaultAccountId={accountId}
                onImported={imported => {
                    setSelectedStatementId(imported.id);
                    loadStatements();
                    loadSnapshot();
                }}
            />
        </div>
    );
}
