'use client';

import { useEffect, useMemo, useState } from 'react';
import { AlertCircle, CheckCircle2, FileUp, Upload } from 'lucide-react';
import { Dialog } from '@/components/ui/Dialog';
import { accountingApi, BankStatementDetail, LedgerAccount } from '@/lib/api/accounting';
import { useToast } from '@/hooks/useToast';

// --- Minimal CSV parser (quoted fields, CRLF) so the preview needs no new deps ---
function parseCsv(text: string): string[][] {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let inQuotes = false;
    for (let i = 0; i < text.length; i++) {
        const char = text[i];
        if (inQuotes) {
            if (char === '"') {
                if (text[i + 1] === '"') { field += '"'; i++; }
                else inQuotes = false;
            } else {
                field += char;
            }
        } else if (char === '"') {
            inQuotes = true;
        } else if (char === ',') {
            row.push(field); field = '';
        } else if (char === '\n') {
            row.push(field); field = '';
            rows.push(row); row = [];
        } else if (char !== '\r') {
            field += char;
        }
    }
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    return rows.filter(r => r.some(c => String(c).trim() !== ''));
}

const HEADER_ALIASES: Record<string, string[]> = {
    date: ['date', 'transaction date', 'txn date'],
    description: ['description', 'narration', 'details'],
    reference: ['reference', 'ref', 'cheque no'],
    debit: ['debit', 'withdrawal', 'paid out'],
    credit: ['credit', 'deposit', 'paid in'],
    amount: ['amount'],
};

interface PreviewRow {
    lineNo: number;
    date: string;
    description: string;
    reference: string;
    debit: number;
    credit: number;
    errors: string[];
}

function buildPreview(csv: string): { rows: PreviewRow[]; headerError: string } {
    const parsed = parseCsv(csv);
    if (parsed.length === 0) return { rows: [], headerError: '' };
    const header = parsed[0].map(h => h.trim().toLowerCase());
    const indexOf = (key: string) => {
        const aliases = HEADER_ALIASES[key] || [];
        return header.findIndex(h => aliases.includes(h));
    };
    const idx = {
        date: indexOf('date'),
        description: indexOf('description'),
        reference: indexOf('reference'),
        debit: indexOf('debit'),
        credit: indexOf('credit'),
        amount: indexOf('amount'),
    };
    if (idx.date === -1 || idx.description === -1) {
        return { rows: [], headerError: 'CSV needs at least "date" and "description" columns.' };
    }
    if (idx.debit === -1 && idx.credit === -1 && idx.amount === -1) {
        return { rows: [], headerError: 'CSV needs a debit/credit column (or a signed amount column).' };
    }

    const value = (cells: string[], index: number) => (index >= 0 ? String(cells[index] ?? '').trim() : '');
    const rows = parsed.slice(1).map((cells, i): PreviewRow => {
        const errors: string[] = [];
        const date = value(cells, idx.date);
        const description = value(cells, idx.description);
        const reference = value(cells, idx.reference);
        const debitRaw = value(cells, idx.debit);
        const creditRaw = value(cells, idx.credit);
        const amountRaw = value(cells, idx.amount);

        if (!date || Number.isNaN(new Date(date).getTime())) errors.push('invalid date');
        if (!description) errors.push('description missing');

        let debit = debitRaw === '' ? 0 : Number(debitRaw);
        let credit = creditRaw === '' ? 0 : Number(creditRaw);
        if (!Number.isFinite(debit)) { debit = 0; errors.push('debit is not a number'); }
        if (!Number.isFinite(credit)) { credit = 0; errors.push('credit is not a number'); }

        if (debit === 0 && credit === 0 && amountRaw !== '') {
            const amount = Number(amountRaw);
            if (!Number.isFinite(amount) || amount === 0) {
                errors.push('amount must be a non-zero number');
            } else if (amount > 0) {
                credit = amount;
            } else {
                debit = Math.abs(amount);
            }
        }
        if (debit > 0 && credit > 0) errors.push('both debit and credit');
        if (debit === 0 && credit === 0 && errors.length === 0) errors.push('zero amount');

        return { lineNo: i + 1, date, description, reference, debit, credit, errors };
    });
    return { rows, headerError: '' };
}

interface StatementImportDialogProps {
    isOpen: boolean;
    onClose: () => void;
    accounts: LedgerAccount[];
    defaultAccountId: string;
    onImported: (statement: BankStatementDetail) => void;
}

export function StatementImportDialog({ isOpen, onClose, accounts, defaultAccountId, onImported }: StatementImportDialogProps) {
    const toast = useToast();
    const [accountId, setAccountId] = useState(defaultAccountId);
    const [fileName, setFileName] = useState('');
    const [openingBalance, setOpeningBalance] = useState('');
    const [closingBalance, setClosingBalance] = useState('');
    const [csv, setCsv] = useState('');
    const [isDragging, setIsDragging] = useState(false);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [submitError, setSubmitError] = useState('');
    const [touched, setTouched] = useState(false);

    useEffect(() => {
        if (isOpen) {
            setAccountId(defaultAccountId);
            setFileName('');
            setOpeningBalance('');
            setClosingBalance('');
            setCsv('');
            setSubmitError('');
            setIsSubmitting(false);
            setTouched(false);
        }
    }, [isOpen, defaultAccountId]);

    const { rows, headerError } = useMemo(() => buildPreview(csv), [csv]);
    const invalidRows = rows.filter(r => r.errors.length > 0);
    const canImport = !!accountId && rows.length > 0 && invalidRows.length === 0 && !headerError;

    const readFile = async (file: File) => {
        const text = await file.text();
        setCsv(text);
        if (!fileName) setFileName(file.name);
        setTouched(true);
    };

    const handleImport = async () => {
        if (!canImport) return;
        try {
            setIsSubmitting(true);
            setSubmitError('');
            const statement = await accountingApi.importBankStatement({
                accountId,
                fileName: fileName.trim() || undefined,
                openingBalance: openingBalance === '' ? undefined : Number(openingBalance),
                closingBalance: closingBalance === '' ? undefined : Number(closingBalance),
                csv,
            });
            toast.success(`Imported ${statement.lines?.length ?? rows.length} statement lines`);
            onImported(statement);
            onClose();
        } catch (err: any) {
            setSubmitError(err?.response?.data?.error || 'Failed to import bank statement');
        } finally {
            setIsSubmitting(false);
        }
    };

    return (
        <Dialog isOpen={isOpen} onClose={onClose} title="Import bank statement" maxWidth="4xl">
            <div className="space-y-4">
                <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                    <div className="ent-form-group">
                        <label htmlFor="statement-account" className="ent-label">
                            Ledger account <span className="text-rose-500" aria-hidden="true">*</span>
                        </label>
                        <select
                            id="statement-account"
                            className="ent-input"
                            value={accountId}
                            onChange={e => setAccountId(e.target.value)}
                            aria-required="true"
                        >
                            <option value="">Select bank account…</option>
                            {accounts.map(account => (
                                <option key={account.id} value={account.id}>{account.code} · {account.name}</option>
                            ))}
                        </select>
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="statement-file-name" className="ent-label">File name</label>
                        <input
                            id="statement-file-name"
                            type="text"
                            className="ent-input"
                            placeholder="hdfc-june.csv"
                            value={fileName}
                            maxLength={255}
                            onChange={e => setFileName(e.target.value)}
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="statement-opening" className="ent-label">Opening balance</label>
                        <input
                            id="statement-opening"
                            type="number"
                            step="0.01"
                            className="ent-input text-right tabular-nums"
                            value={openingBalance}
                            onChange={e => setOpeningBalance(e.target.value)}
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="statement-closing" className="ent-label">Closing balance</label>
                        <input
                            id="statement-closing"
                            type="number"
                            step="0.01"
                            className="ent-input text-right tabular-nums"
                            value={closingBalance}
                            onChange={e => setClosingBalance(e.target.value)}
                        />
                    </div>
                </div>

                <div
                    onDragOver={e => { e.preventDefault(); setIsDragging(true); }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={e => {
                        e.preventDefault();
                        setIsDragging(false);
                        const file = e.dataTransfer.files?.[0];
                        if (file) readFile(file);
                    }}
                    className={`flex flex-col items-center justify-center rounded-md border-2 border-dashed px-4 py-6 text-center transition-colors ${isDragging ? 'border-primary-400 bg-primary-50/50' : 'border-slate-200 bg-slate-50/50'}`}
                >
                    <FileUp size={20} className="text-slate-400" aria-hidden="true" />
                    <p className="mt-2 text-[10px] font-black uppercase tracking-widest text-slate-500">
                        Drop a CSV here, or
                    </p>
                    <label className="mt-1 cursor-pointer text-[10px] font-black uppercase tracking-widest text-primary-600 hover:text-primary-700">
                        browse a file
                        <input
                            type="file"
                            accept=".csv,text/csv,text/plain"
                            className="sr-only"
                            onChange={e => {
                                const file = e.target.files?.[0];
                                if (file) readFile(file);
                                e.target.value = '';
                            }}
                        />
                    </label>
                    <p className="mt-1 text-[10px] font-medium text-slate-400">
                        Columns: date, description, reference, debit, credit (or signed amount).
                    </p>
                </div>

                <div className="ent-form-group">
                    <label htmlFor="statement-csv" className="ent-label">Or paste CSV</label>
                    <textarea
                        id="statement-csv"
                        className="ent-input min-h-[120px] font-mono text-[11px]"
                        placeholder={'date,description,debit,credit\n2026-06-01,Deposit,,500'}
                        value={csv}
                        onChange={e => { setCsv(e.target.value); setTouched(true); }}
                        onBlur={() => setTouched(true)}
                        aria-describedby="statement-csv-help"
                    />
                    <p id="statement-csv-help" className="text-[10px] font-medium text-slate-400">
                        Bank convention: debit = money out, credit = money in. Max 5000 lines.
                    </p>
                </div>

                {headerError && (
                    <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">{headerError}</p>
                )}

                {rows.length > 0 && (
                    <div className="overflow-hidden rounded-md border border-slate-200">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 bg-slate-50/60 px-3 py-2">
                            <p className="text-[10px] font-black uppercase tracking-widest text-slate-500">
                                Preview · {rows.length} row{rows.length === 1 ? '' : 's'}
                            </p>
                            {invalidRows.length > 0 ? (
                                <p className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-rose-600" role="alert">
                                    <AlertCircle size={12} aria-hidden="true" /> {invalidRows.length} row{invalidRows.length === 1 ? '' : 's'} with errors
                                </p>
                            ) : (
                                <p className="inline-flex items-center gap-1 text-[10px] font-black uppercase tracking-widest text-emerald-600">
                                    <CheckCircle2 size={12} aria-hidden="true" /> All rows valid
                                </p>
                            )}
                        </div>
                        <div className="max-h-64 overflow-y-auto">
                            <table className="ent-table">
                                <caption className="sr-only">Statement preview</caption>
                                <thead>
                                    <tr>
                                        <th>#</th>
                                        <th>Date</th>
                                        <th>Description</th>
                                        <th>Reference</th>
                                        <th className="text-right">Debit</th>
                                        <th className="text-right">Credit</th>
                                        <th>Validation</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.map(row => (
                                        <tr key={row.lineNo} className={row.errors.length > 0 ? 'bg-rose-50/40' : ''}>
                                            <td className="text-slate-400">{row.lineNo}</td>
                                            <td className="text-slate-500">{row.date || '—'}</td>
                                            <td className="max-w-[180px] truncate text-slate-700" title={row.description}>{row.description || '—'}</td>
                                            <td className="text-slate-500">{row.reference || '—'}</td>
                                            <td className="text-right font-mono tabular-nums">{row.debit ? row.debit.toFixed(2) : '—'}</td>
                                            <td className="text-right font-mono tabular-nums">{row.credit ? row.credit.toFixed(2) : '—'}</td>
                                            <td>
                                                {row.errors.length > 0 ? (
                                                    <span className="text-[10px] font-bold text-rose-600">{row.errors.join(', ')}</span>
                                                ) : (
                                                    <span className="text-[10px] font-bold uppercase tracking-widest text-emerald-600">OK</span>
                                                )}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {touched && csv.trim() === '' && (
                    <p className="text-[10px] font-bold text-slate-400">Paste CSV or pick a file to preview the rows.</p>
                )}

                {submitError && (
                    <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-bold text-rose-700">
                        {submitError}
                    </div>
                )}

                <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 pt-4">
                    <button type="button" onClick={onClose} className="ent-button-secondary" disabled={isSubmitting}>Cancel</button>
                    <button type="button" onClick={handleImport} disabled={!canImport || isSubmitting} className="ent-button-primary inline-flex items-center gap-2">
                        <Upload size={14} aria-hidden="true" />
                        {isSubmitting ? 'Importing…' : 'Import statement'}
                    </button>
                </div>
            </div>
        </Dialog>
    );
}
