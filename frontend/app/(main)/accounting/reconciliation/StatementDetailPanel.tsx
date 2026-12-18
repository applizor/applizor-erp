'use client';

import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Link2, Link2Off, Trash2 } from 'lucide-react';
import { accountingApi, BankStatementDetail, BankStatementLine, ReconciliationSnapshot } from '@/lib/api/accounting';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { formatCurrency, formatDate } from '@/lib/format';

const lineAmount = (debit: string, credit: string) => Number(credit) - Number(debit);

const journalAmount = (debit: string, credit: string) => Number(debit) - Number(credit);

const daysApart = (a: string, b: string) => {
    const da = new Date(a).getTime();
    const db = new Date(b).getTime();
    if (Number.isNaN(da) || Number.isNaN(db)) return Number.MAX_SAFE_INTEGER;
    return Math.abs(da - db) / 86_400_000;
};

interface StatementDetailPanelProps {
    statement: BankStatementDetail;
    snapshot: ReconciliationSnapshot | null;
    canUpdate: boolean;
    /** Reload the statement, the journal snapshot and the statements list. */
    onChanged: () => Promise<void> | void;
    onDeleted: () => void;
}

export function StatementDetailPanel({ statement, snapshot, canUpdate, onChanged, onDeleted }: StatementDetailPanelProps) {
    const toast = useToast();
    const { confirm } = useConfirm();
    const [matchingLineId, setMatchingLineId] = useState<string | null>(null);
    const [candidateId, setCandidateId] = useState('');
    const [isBusy, setIsBusy] = useState(false);
    const [differenceWarning, setDifferenceWarning] = useState<{ lineId: string; difference: number } | null>(null);

    // Candidate journal lines: same ledger account (the snapshot is per account),
    // unreconciled only, closest journal date to the statement line first.
    const candidates = useMemo(() => {
        const matchingLine = statement.lines.find(line => line.id === matchingLineId);
        if (!snapshot || !matchingLine) return [];
        const merged = new Map<string, ReconciliationSnapshot['entries'][number]>();
        for (const entry of snapshot.entries) merged.set(entry.id, entry);
        for (const entry of snapshot.unreconciledEntries) merged.set(entry.id, entry);
        return Array.from(merged.values())
            .filter(entry => !entry.reconciledAt)
            .sort((a, b) => daysApart(a.journalEntry?.date, matchingLine.date) - daysApart(b.journalEntry?.date, matchingLine.date));
    }, [snapshot, statement.lines, matchingLineId]);

    const matchedCount = statement.lines.filter(line => !!line.matchedLineId).length;

    const handleMatch = async (line: BankStatementLine) => {
        if (!candidateId) return;
        try {
            setIsBusy(true);
            const result = await accountingApi.matchStatementLine(line.id, candidateId);
            toast.success('Statement line matched');
            if (Math.abs(Number(result.difference)) > 0.01) {
                setDifferenceWarning({ lineId: line.id, difference: Number(result.difference) });
            } else {
                setDifferenceWarning(null);
            }
            setMatchingLineId(null);
            setCandidateId('');
            await onChanged();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to match statement line');
        } finally {
            setIsBusy(false);
        }
    };

    const handleUnmatch = async (line: BankStatementLine) => {
        try {
            setIsBusy(true);
            await accountingApi.unmatchStatementLine(line.id);
            toast.success('Statement line unmatched');
            if (differenceWarning?.lineId === line.id) setDifferenceWarning(null);
            await onChanged();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to unmatch statement line');
        } finally {
            setIsBusy(false);
        }
    };

    const handleDelete = async () => {
        const ok = await confirm({
            title: 'Delete bank statement',
            message: `Delete ${statement.fileName || 'this statement'}? Imported lines will be removed. This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;
        try {
            setIsBusy(true);
            await accountingApi.deleteBankStatement(statement.id);
            toast.success('Bank statement deleted successfully');
            onDeleted();
        } catch (err: any) {
            // 400 while any line is matched is expected; surface the backend message.
            toast.error(err?.response?.data?.error || 'Failed to delete bank statement');
        } finally {
            setIsBusy(false);
        }
    };

    return (
        <div className="ent-card overflow-hidden">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-100 px-5 py-4">
                <div>
                    <h2 className="text-xs font-black uppercase tracking-widest text-slate-900">
                        {statement.fileName || 'Bank statement'}
                    </h2>
                    <p className="mt-0.5 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        {statement.account?.code} · {statement.account?.name} · {formatDate(statement.statementFrom)} → {formatDate(statement.statementTo)}
                    </p>
                    <p className="mt-1 text-[10px] font-bold uppercase tracking-widest text-slate-400">
                        {statement.lines.length} lines · {matchedCount} matched · opening {formatCurrency(statement.openingBalance)} · closing {formatCurrency(statement.closingBalance)}
                    </p>
                </div>
                {canUpdate && (
                    <button type="button" onClick={handleDelete} disabled={isBusy} className="ent-button-danger inline-flex items-center gap-2">
                        <Trash2 size={14} aria-hidden="true" />
                        Delete statement
                    </button>
                )}
            </div>

            {differenceWarning && (
                <div role="alert" className="mx-5 mt-4 flex items-start gap-2 rounded-md border border-amber-200 bg-amber-50 px-4 py-3">
                    <AlertTriangle size={15} className="mt-0.5 shrink-0 text-amber-600" aria-hidden="true" />
                    <div>
                        <p className="text-xs font-black text-amber-800">
                            Matched with a difference of {formatCurrency(Math.abs(differenceWarning.difference))}
                        </p>
                        <p className="mt-0.5 text-[11px] font-medium text-amber-700">
                            The statement and journal amounts do not agree. The match is kept, but consider posting an adjustment entry.
                        </p>
                    </div>
                </div>
            )}

            <div className="ent-table-container">
                <table className="ent-table">
                    <caption className="sr-only">Bank statement lines</caption>
                    <thead>
                        <tr>
                            <th>Date</th>
                            <th>Description</th>
                            <th>Reference</th>
                            <th className="text-right">Debit (out)</th>
                            <th className="text-right">Credit (in)</th>
                            <th>Match</th>
                            <th className="text-center">Actions</th>
                        </tr>
                    </thead>
                    <tbody>
                        {statement.lines.length === 0 ? (
                            <tr>
                                <td colSpan={7} className="py-8 text-center text-xs font-bold uppercase tracking-widest text-slate-400">
                                    This statement has no lines
                                </td>
                            </tr>
                        ) : statement.lines.map(line => {
                            const isMatched = !!line.matchedLineId;
                            const isMatching = matchingLineId === line.id;
                            return (
                                <tr key={line.id} className={isMatched ? 'bg-emerald-50/40' : ''}>
                                    <td className="text-slate-500">{formatDate(line.date)}</td>
                                    <td className="max-w-[220px] truncate text-slate-700" title={line.description || ''}>{line.description || '—'}</td>
                                    <td className="text-slate-500">{line.reference || '—'}</td>
                                    <td className="text-right font-mono tabular-nums text-slate-700">{Number(line.debit) ? formatCurrency(line.debit) : '—'}</td>
                                    <td className="text-right font-mono tabular-nums text-slate-700">{Number(line.credit) ? formatCurrency(line.credit) : '—'}</td>
                                    <td>
                                        {isMatched ? (
                                            <div className="flex items-start gap-1.5">
                                                <Link2 size={13} className="mt-0.5 shrink-0 text-emerald-600" aria-hidden="true" />
                                                <div>
                                                    <p className="text-[10px] font-black uppercase tracking-widest text-emerald-700">Matched</p>
                                                    <p className="text-[10px] font-bold text-slate-500">
                                                        {line.matchedLine?.journalEntry?.reference || line.matchedLine?.journalEntry?.id?.slice(0, 8) || 'Journal line'}
                                                        {line.matchedLine?.journalEntry?.date ? ` · ${formatDate(line.matchedLine.journalEntry.date)}` : ''}
                                                    </p>
                                                </div>
                                            </div>
                                        ) : (
                                            <span className="ent-badge ent-badge-neutral inline-flex items-center gap-1.5">
                                                <span className="h-1.5 w-1.5 rounded-full bg-slate-400" aria-hidden="true" />
                                                Unmatched
                                            </span>
                                        )}
                                    </td>
                                    <td className="text-center">
                                        {!canUpdate ? (
                                            <span className="text-slate-300">—</span>
                                        ) : isMatched ? (
                                            <button
                                                type="button"
                                                onClick={() => handleUnmatch(line)}
                                                disabled={isBusy}
                                                className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
                                                aria-label={`Unmatch statement line ${line.description || line.id}`}
                                            >
                                                <Link2Off size={13} aria-hidden="true" />
                                                <span className="text-[9px] font-black uppercase tracking-widest">Unmatch</span>
                                            </button>
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setMatchingLineId(isMatching ? null : line.id);
                                                    setCandidateId('');
                                                }}
                                                className="inline-flex items-center gap-1 rounded-md px-2 py-1.5 text-primary-600 transition-colors hover:bg-primary-50 hover:text-primary-700"
                                                aria-expanded={isMatching}
                                                aria-label={`Match statement line ${line.description || line.id}`}
                                            >
                                                <Link2 size={13} aria-hidden="true" />
                                                <span className="text-[9px] font-black uppercase tracking-widest">Match</span>
                                            </button>
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            {matchingLineId && (
                <div className="border-t border-slate-100 bg-slate-50/60 px-5 py-4">
                    <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                        Pick a journal line to match against
                    </p>
                    {candidates.length === 0 ? (
                        <p className="mt-2 text-xs font-medium text-slate-400">
                            No unreconciled journal lines available for this account. Mark lines reconciled? Unmark them first, or import a statement for the right account.
                        </p>
                    ) : (
                        <div className="mt-2 space-y-2">
                            <label htmlFor="match-candidate" className="sr-only">Journal line candidate</label>
                            <select
                                id="match-candidate"
                                className="ent-input"
                                value={candidateId}
                                onChange={e => setCandidateId(e.target.value)}
                            >
                                <option value="">Select journal line…</option>
                                {candidates.map(candidate => (
                                    <option key={candidate.id} value={candidate.id}>
                                        {formatDate(candidate.journalEntry?.date)} · {candidate.journalEntry?.reference || 'No ref'} · {candidate.journalEntry?.description || candidate.description || 'Journal line'} · Dr {Number(candidate.debit).toFixed(2)} / Cr {Number(candidate.credit).toFixed(2)}
                                    </option>
                                ))}
                            </select>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <p className="text-[10px] font-medium text-slate-400">
                                    Difference is advisory: {candidateId
                                        ? formatCurrency(Math.abs(
                                            lineAmount(
                                                statement.lines.find(l => l.id === matchingLineId)?.debit || '0',
                                                statement.lines.find(l => l.id === matchingLineId)?.credit || '0'
                                            ) - journalAmount(
                                                candidates.find(c => c.id === candidateId)?.debit || '0',
                                                candidates.find(c => c.id === candidateId)?.credit || '0'
                                            )
                                        ))
                                        : 'pick a line to preview'}
                                    {''}
                                </p>
                                <div className="flex gap-2">
                                    <button type="button" className="ent-button-secondary" onClick={() => { setMatchingLineId(null); setCandidateId(''); }}>
                                        Cancel
                                    </button>
                                    <button
                                        type="button"
                                        className="ent-button-primary inline-flex items-center gap-2"
                                        disabled={!candidateId || isBusy}
                                        onClick={() => {
                                            const line = statement.lines.find(l => l.id === matchingLineId);
                                            if (line) handleMatch(line);
                                        }}
                                    >
                                        <CheckCircle2 size={14} aria-hidden="true" />
                                        {isBusy ? 'Matching…' : 'Confirm match'}
                                    </button>
                                </div>
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
