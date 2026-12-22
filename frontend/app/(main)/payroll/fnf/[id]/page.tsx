'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import Link from 'next/link';
import {
    AlertCircle,
    ArrowLeft,
    Banknote,
    CheckCircle2,
    Download,
    FileText,
    XCircle,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Skeleton } from '@/components/ui/Skeleton';
import { ErrorState } from '@/components/ui/ErrorState';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Textarea } from '@/components/ui/Textarea';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useCurrency } from '@/context/CurrencyContext';
import { accountingApi, LedgerAccount } from '@/lib/api/accounting';
import { formatDate, formatDateTime } from '@/lib/format';
import {
    FnFLine,
    FnFSettlement,
    FnFStatus,
    Money,
    fnfErrorMessage,
    payrollFnfApi,
} from '@/lib/api/payroll-fnf';

const CLEARANCE_DEPARTMENTS = ['IT', 'HR', 'Finance', 'Admin'];

const STATUS_LABELS: Record<FnFStatus, string> = {
    draft: 'Draft',
    approved: 'Approved',
    paid: 'Paid',
    cancelled: 'Cancelled',
};

const STATUS_TONES: Record<FnFStatus, string> = {
    draft: 'border-slate-200 bg-slate-100 text-slate-600',
    approved: 'border-sky-200 bg-sky-50 text-sky-700',
    paid: 'border-emerald-200 bg-emerald-50 text-emerald-700',
    cancelled: 'border-rose-200 bg-rose-50 text-rose-700',
};

const OVERRIDE_FIELDS = [
    { key: 'noticeRecovery', label: 'Notice recovery' },
    { key: 'otherEarnings', label: 'Other earnings' },
    { key: 'tds', label: 'TDS' },
    { key: 'otherDeductions', label: 'Other deductions' },
] as const;

type OverrideFieldKey = (typeof OVERRIDE_FIELDS)[number]['key'];

const money = (value: Money | null | undefined): number => Number(value) || 0;

const shortId = (id: string): string => id.slice(0, 8).toUpperCase();

/** Local calendar date (not UTC) as yyyy-mm-dd for the date input. */
const todayIso = (): string => {
    const now = new Date();
    return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

const employeeName = (settlement: FnFSettlement): string =>
    settlement.employee
        ? `${settlement.employee.firstName} ${settlement.employee.lastName}`.trim()
        : '';

function StatusBadge({ status }: { status?: FnFStatus }) {
    if (!status) return <span className="text-slate-400">—</span>;
    return (
        <span
            className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-widest ${STATUS_TONES[status] ?? STATUS_TONES.draft}`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {STATUS_LABELS[status] ?? status}
        </span>
    );
}

/**
 * Persisted `lines` snapshot is the source of truth; older/edge rows without
 * it fall back to the scalar columns (display only, signed arrears split).
 */
const linesOf = (settlement: FnFSettlement): { earnings: FnFLine[]; deductions: FnFLine[] } => {
    const lines = settlement.lines;
    if (lines && (Array.isArray(lines.earnings) || Array.isArray(lines.deductions))) {
        return { earnings: lines.earnings ?? [], deductions: lines.deductions ?? [] };
    }

    const earnings: FnFLine[] = [];
    const deductions: FnFLine[] = [];
    const push = (amount: Money, label: string, target: FnFLine[]) => {
        const value = money(amount);
        if (value !== 0) target.push({ label, amount: value });
    };

    push(settlement.gratuity, 'Gratuity', earnings);
    push(settlement.leaveEncashment, 'Leave Encashment', earnings);
    const arrears = money(settlement.arrearsAmount);
    if (arrears > 0) earnings.push({ label: 'Arrears', amount: arrears });
    if (arrears < 0) deductions.push({ label: 'Arrears Recovery', amount: -arrears });
    push(settlement.bonusAmount, 'Bonus', earnings);
    push(settlement.otherEarnings, 'Other Earnings', earnings);
    push(settlement.noticeRecovery, 'Notice Recovery', deductions);
    push(settlement.loanRecovery, 'Loan Recovery', deductions);
    push(settlement.tds, 'TDS', deductions);
    push(settlement.otherDeductions, 'Other Deductions', deductions);

    return { earnings, deductions };
};

function SummaryCard({
    label,
    value,
    hint,
    tone = 'slate',
    big = false,
}: {
    label: string;
    value: string;
    hint?: string;
    tone?: 'slate' | 'emerald' | 'rose';
    big?: boolean;
}) {
    const toneClass =
        tone === 'emerald' ? 'text-emerald-600' : tone === 'rose' ? 'text-rose-600' : 'text-slate-900';
    return (
        <div className="ent-card p-4">
            <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</p>
            <p className={`mt-1 font-mono font-black tabular-nums tracking-tight ${big ? 'text-xl' : 'text-base'} ${toneClass}`}>
                {value}
            </p>
            {hint && (
                <p className="mt-0.5 text-[9px] font-bold uppercase tracking-widest text-slate-400">{hint}</p>
            )}
        </div>
    );
}

function DetailRow({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="flex items-start justify-between gap-3">
            <dt className="shrink-0 text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</dt>
            <dd className="min-w-0 truncate text-right text-[11px] font-bold text-slate-700">{value}</dd>
        </div>
    );
}

export default function FnFSettlementDetailPage({ params }: { params: { id: string } }) {
    const { can } = usePermission();
    const canRead = can('FnF', 'read');
    const canUpdate = can('FnF', 'update');
    const canPostJournal = can('Accounting', 'update');
    const toast = useToast();
    const { confirm } = useConfirm();
    const { formatCurrency } = useCurrency();

    const [settlement, setSettlement] = useState<FnFSettlement | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const [pending, setPending] = useState<'approve' | 'cancel' | 'save' | null>(null);
    const [overrideForm, setOverrideForm] = useState({
        noticeRecovery: '0',
        otherEarnings: '0',
        tds: '0',
        otherDeductions: '0',
        notes: '',
    });
    const [overrideError, setOverrideError] = useState('');

    const [isPayOpen, setIsPayOpen] = useState(false);
    const [payForm, setPayForm] = useState({ paymentDate: todayIso(), bankAccountId: '' });
    const [payError, setPayError] = useState('');
    const [paying, setPaying] = useState(false);
    const [bankAccounts, setBankAccounts] = useState<LedgerAccount[]>([]);
    const [bankAccountsError, setBankAccountsError] = useState('');
    const [downloading, setDownloading] = useState(false);

    const load = useCallback(async (): Promise<void> => {
        try {
            setError('');
            const data = await payrollFnfApi.getById(params.id);
            setSettlement(data);
        } catch (err) {
            setSettlement(null);
            setError(fnfErrorMessage(err, 'Failed to load FnF settlement'));
        }
    }, [params.id]);

    useEffect(() => {
        if (!canRead) return;
        setLoading(true);
        load().finally(() => setLoading(false));
    }, [canRead, load]);

    // Keep the override form in sync with the server snapshot after every reload.
    useEffect(() => {
        if (!settlement) return;
        setOverrideForm({
            noticeRecovery: String(money(settlement.noticeRecovery)),
            otherEarnings: String(money(settlement.otherEarnings)),
            tds: String(money(settlement.tds)),
            otherDeductions: String(money(settlement.otherDeductions)),
            notes: settlement.notes ?? '',
        });
    }, [settlement]);

    const bankAccountOptions = useMemo(
        () => [
            { label: 'Company default bank account', value: '' },
            ...bankAccounts.map((account) => ({
                label: `${account.code} · ${account.name}`,
                value: account.id,
                description: account.type,
            })),
        ],
        [bankAccounts]
    );

    const parseOverride = (value: string, label: string): number => {
        const num = Number(value);
        if (value.trim() === '' || !Number.isFinite(num)) throw new Error(`${label} must be a number`);
        if (num < 0) throw new Error(`${label} cannot be negative`);
        if (Math.abs(num * 100 - Math.round(num * 100)) > 1e-6) {
            throw new Error(`${label} can have at most 2 decimals`);
        }
        return Math.round(num * 100) / 100;
    };

    const handleSaveOverrides = async (event: FormEvent) => {
        event.preventDefault();
        setOverrideError('');

        let payload: Record<OverrideFieldKey, number>;
        try {
            payload = {
                noticeRecovery: parseOverride(overrideForm.noticeRecovery, 'Notice recovery'),
                otherEarnings: parseOverride(overrideForm.otherEarnings, 'Other earnings'),
                tds: parseOverride(overrideForm.tds, 'TDS'),
                otherDeductions: parseOverride(overrideForm.otherDeductions, 'Other deductions'),
            };
        } catch (err) {
            setOverrideError((err as Error).message);
            return;
        }

        setPending('save');
        try {
            await payrollFnfApi.update(params.id, {
                ...payload,
                notes: overrideForm.notes.trim() ? overrideForm.notes.trim() : null,
            });
            toast.success('Settlement recalculated');
            await load();
        } catch (err) {
            setOverrideError(fnfErrorMessage(err, 'Failed to update settlement'));
        } finally {
            setPending(null);
        }
    };

    const handleApprove = async () => {
        const ok = await confirm({
            title: 'Approve FnF settlement?',
            message: 'Approved settlements can no longer be edited. You can still cancel or pay them.',
            confirmText: 'Approve',
        });
        if (!ok) return;

        setPending('approve');
        try {
            await payrollFnfApi.approve(params.id);
            toast.success('Settlement approved');
            await load();
        } catch (err) {
            toast.error(fnfErrorMessage(err, 'Failed to approve settlement'));
        } finally {
            setPending(null);
        }
    };

    const handleCancel = async () => {
        const ok = await confirm({
            title: 'Cancel FnF settlement?',
            message: 'The settlement will be cancelled and can no longer be approved or paid.',
            type: 'danger',
            confirmText: 'Cancel settlement',
        });
        if (!ok) return;

        setPending('cancel');
        try {
            await payrollFnfApi.cancel(params.id);
            toast.success('Settlement cancelled');
            await load();
        } catch (err) {
            toast.error(fnfErrorMessage(err, 'Failed to cancel settlement'));
        } finally {
            setPending(null);
        }
    };

    const openPay = () => {
        setPayForm({ paymentDate: todayIso(), bankAccountId: '' });
        setPayError('');
        setIsPayOpen(true);

        if (bankAccounts.length === 0 && can('Accounting', 'read')) {
            setBankAccountsError('');
            accountingApi
                .getAccounts()
                .then((accounts) => setBankAccounts(accounts.filter((account) => account.isActive !== false)))
                .catch(() =>
                    setBankAccountsError('Bank account list unavailable; the company default bank account will be used.')
                );
        }
    };

    const handlePay = async (event: FormEvent) => {
        event.preventDefault();
        setPayError('');
        setPaying(true);
        try {
            await payrollFnfApi.pay(params.id, {
                ...(payForm.paymentDate ? { paymentDate: payForm.paymentDate } : {}),
                ...(payForm.bankAccountId ? { bankAccountId: payForm.bankAccountId } : {}),
            });
            toast.success('FnF settlement paid');
            setIsPayOpen(false);
            await load();
        } catch (err) {
            setPayError(fnfErrorMessage(err, 'Failed to pay settlement'));
        } finally {
            setPaying(false);
        }
    };

    const handleDownloadPdf = async () => {
        setDownloading(true);
        try {
            const blob = await payrollFnfApi.downloadPdf(params.id);
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute(
                'download',
                `FnF_${settlement?.employee?.employeeId || settlement?.id || params.id}.pdf`
            );
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
        } catch (err) {
            toast.error(fnfErrorMessage(err, 'Failed to download FnF statement'));
        } finally {
            setDownloading(false);
        }
    };

    if (!canRead) return <AccessDenied />;

    if (loading) {
        return (
            <div className="space-y-4">
                <div className="ent-card space-y-3 p-5">
                    <Skeleton className="h-5 w-1/3" />
                    <Skeleton className="h-4 w-1/2" />
                </div>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                    {Array.from({ length: 4 }).map((_, index) => (
                        <div key={index} className="ent-card space-y-2 p-4">
                            <Skeleton className="h-3 w-1/2" />
                            <Skeleton className="h-5 w-2/3" />
                        </div>
                    ))}
                </div>
                <div className="ent-card space-y-3 p-5">
                    <Skeleton className="h-4 w-1/4" />
                    <Skeleton className="h-24 w-full" />
                </div>
            </div>
        );
    }

    if (error || !settlement) {
        return (
            <div className="space-y-4">
                <ErrorState title="Couldn't load FnF settlement" message={error || 'FnF settlement not found'} onRetry={load} />
                <div className="text-center">
                    <Link href="/payroll/fnf" className="text-[10px] font-black uppercase tracking-widest text-primary-600 hover:text-primary-700">
                        Back to FnF settlements
                    </Link>
                </div>
            </div>
        );
    }

    const status = settlement.status;
    const isDraft = status === 'draft';
    const isApproved = status === 'approved';
    const canCancel = (isDraft || isApproved) && canUpdate;
    const net = money(settlement.netPayable);
    const displayLines = linesOf(settlement);
    const meta = settlement.lines?.meta;
    const clearance = settlement.exitDetail?.clearanceDetails;
    const pendingClearances = clearance
        ? CLEARANCE_DEPARTMENTS.filter((dept) => clearance[dept]?.status !== 'cleared')
        : [];
    const employee = employeeName(settlement);

    return (
        <div className="space-y-4">
            <PageHeader
                title={`FnF · ${employee || 'Settlement'}`}
                subtitle={`Settlement #${shortId(settlement.id)} · LWD ${formatDate(settlement.lastWorkingDay)}`}
                icon={FileText}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <Link href="/payroll/fnf" className="ent-button-secondary inline-flex items-center gap-2">
                            <ArrowLeft size={14} aria-hidden="true" />
                            Back
                        </Link>
                        <button
                            type="button"
                            onClick={handleDownloadPdf}
                            disabled={downloading}
                            className="ent-button-secondary inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                            <Download size={14} aria-hidden="true" />
                            {downloading ? 'Preparing…' : 'Download PDF'}
                        </button>
                        {canCancel && (
                            <button
                                type="button"
                                onClick={handleCancel}
                                disabled={pending !== null}
                                className="ent-button-danger inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                <XCircle size={14} aria-hidden="true" />
                                Cancel
                            </button>
                        )}
                        {isDraft && canUpdate && (
                            <button
                                type="button"
                                onClick={handleApprove}
                                disabled={pending !== null || net < 0}
                                title={net < 0 ? 'Net payable is negative; adjust deductions first' : undefined}
                                className="ent-button-primary inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                <CheckCircle2 size={14} aria-hidden="true" />
                                Approve
                            </button>
                        )}
                        {isApproved && canUpdate && (
                            <button
                                type="button"
                                onClick={openPay}
                                disabled={!canPostJournal}
                                title={!canPostJournal ? 'Requires Accounting update permission' : undefined}
                                className="ent-button-primary inline-flex items-center gap-2 disabled:cursor-not-allowed disabled:opacity-50"
                            >
                                <Banknote size={14} aria-hidden="true" />
                                Pay
                            </button>
                        )}
                    </div>
                }
            />

            <div className="ent-card flex flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
                <StatusBadge status={status} />
                {settlement.approvedAt && (
                    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                        Approved {formatDateTime(settlement.approvedAt)}
                    </span>
                )}
                {settlement.paidAt && (
                    <span className="text-[10px] font-bold uppercase tracking-widest text-slate-500">
                        Paid {formatDateTime(settlement.paidAt)}
                    </span>
                )}
                {settlement.journalEntryId && (
                    <span className="font-mono text-[10px] font-bold text-slate-500">
                        Journal #{shortId(settlement.journalEntryId)}
                    </span>
                )}
                {pendingClearances.length > 0 && (
                    <span className="inline-flex items-center gap-1 text-[10px] font-bold uppercase tracking-widest text-amber-600">
                        <AlertCircle size={12} aria-hidden="true" />
                        Clearances pending: {pendingClearances.join(', ')}
                    </span>
                )}
            </div>

            {isApproved && canUpdate && !canPostJournal && (
                <div className="ent-card border-amber-200 bg-amber-50 px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-amber-700">
                    Pay requires Accounting update permission.
                </div>
            )}

            {net < 0 && (
                <div role="alert" className="ent-card border-rose-200 bg-rose-50 px-4 py-2 text-[10px] font-bold uppercase tracking-widest text-rose-700">
                    Net payable is negative. Adjust deductions before approving or paying.
                </div>
            )}

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <SummaryCard
                    label="Net payable"
                    value={formatCurrency(settlement.netPayable)}
                    tone={net < 0 ? 'rose' : 'emerald'}
                    big
                />
                <SummaryCard label="Gross payable" value={formatCurrency(settlement.grossPayable)} />
                <SummaryCard label="Total deductions" value={formatCurrency(settlement.totalDeductions)} tone="rose" />
                <SummaryCard
                    label="Loan recovery"
                    value={formatCurrency(settlement.loanRecovery)}
                    hint="Recovered from active loans · not editable"
                />
            </div>

            <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
                <div className="space-y-4 lg:col-span-2">
                    <div className="ent-card overflow-hidden">
                        <div className="border-b border-slate-100 px-4 py-3">
                            <h2 className="text-xs font-black uppercase tracking-widest text-slate-900">
                                Settlement breakdown
                            </h2>
                        </div>
                        <div className="ent-table-container">
                            <table className="ent-table">
                                <caption className="sr-only">FnF earnings and deductions</caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Particulars</th>
                                        <th scope="col" className="text-right">Amount</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <tr>
                                        <td colSpan={2} className="bg-slate-50 text-[9px] font-black uppercase tracking-widest text-emerald-600">
                                            Earnings
                                        </td>
                                    </tr>
                                    {displayLines.earnings.length === 0 ? (
                                        <tr>
                                            <td colSpan={2} className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                                None
                                            </td>
                                        </tr>
                                    ) : (
                                        displayLines.earnings.map((line) => (
                                            <tr key={`earning-${line.label}`}>
                                                <td className="max-w-[220px] truncate text-[11px] font-bold text-slate-700" title={line.label}>
                                                    {line.label}
                                                </td>
                                                <td className="whitespace-nowrap text-right font-mono text-[11px] font-bold tabular-nums text-slate-900">
                                                    {formatCurrency(line.amount)}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                    <tr>
                                        <td colSpan={2} className="bg-slate-50 text-[9px] font-black uppercase tracking-widest text-rose-600">
                                            Deductions
                                        </td>
                                    </tr>
                                    {displayLines.deductions.length === 0 ? (
                                        <tr>
                                            <td colSpan={2} className="text-[10px] font-bold uppercase tracking-widest text-slate-400">
                                                None
                                            </td>
                                        </tr>
                                    ) : (
                                        displayLines.deductions.map((line) => (
                                            <tr key={`deduction-${line.label}`}>
                                                <td className="max-w-[220px] truncate text-[11px] font-bold text-slate-700" title={line.label}>
                                                    {line.label}
                                                </td>
                                                <td className="whitespace-nowrap text-right font-mono text-[11px] font-bold tabular-nums text-rose-600">
                                                    {formatCurrency(line.amount)}
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                                <tfoot>
                                    <tr>
                                        <th scope="row" className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                                            Gross payable
                                        </th>
                                        <td className="text-right font-mono text-[11px] font-black tabular-nums text-slate-900">
                                            {formatCurrency(settlement.grossPayable)}
                                        </td>
                                    </tr>
                                    <tr>
                                        <th scope="row" className="text-[9px] font-black uppercase tracking-widest text-slate-500">
                                            Total deductions
                                        </th>
                                        <td className="text-right font-mono text-[11px] font-black tabular-nums text-rose-600">
                                            {formatCurrency(settlement.totalDeductions)}
                                        </td>
                                    </tr>
                                    <tr>
                                        <th scope="row" className="text-[9px] font-black uppercase tracking-widest text-slate-900">
                                            Net payable
                                        </th>
                                        <td
                                            className={`text-right font-mono text-xs font-black tabular-nums ${net < 0 ? 'text-rose-600' : 'text-emerald-600'}`}
                                        >
                                            {formatCurrency(settlement.netPayable)}
                                        </td>
                                    </tr>
                                </tfoot>
                            </table>
                        </div>
                    </div>

                    {isDraft && canUpdate && (
                        <form onSubmit={handleSaveOverrides} className="ent-card space-y-3 p-4" noValidate>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                                <h2 className="text-xs font-black uppercase tracking-widest text-slate-900">
                                    Overrides
                                </h2>
                                <span className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                    Draft only · saving recalculates totals
                                </span>
                            </div>

                            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                                {OVERRIDE_FIELDS.map((field) => (
                                    <div key={field.key} className="space-y-1.5">
                                        <Label htmlFor={`fnf-override-${field.key}`}>{field.label}</Label>
                                        <Input
                                            id={`fnf-override-${field.key}`}
                                            type="number"
                                            inputMode="decimal"
                                            min={0}
                                            step="0.01"
                                            value={overrideForm[field.key]}
                                            aria-invalid={overrideError ? true : undefined}
                                            aria-describedby={overrideError ? 'fnf-override-error' : undefined}
                                            onChange={(event) =>
                                                setOverrideForm((prev) => ({ ...prev, [field.key]: event.target.value }))
                                            }
                                        />
                                    </div>
                                ))}
                            </div>

                            <div className="space-y-1.5">
                                <Label htmlFor="fnf-override-notes">Notes</Label>
                                <Textarea
                                    id="fnf-override-notes"
                                    rows={2}
                                    maxLength={2000}
                                    value={overrideForm.notes}
                                    onChange={(event) =>
                                        setOverrideForm((prev) => ({ ...prev, notes: event.target.value }))
                                    }
                                    placeholder="Optional remarks stored with the settlement"
                                />
                            </div>

                            {overrideError && (
                                <p id="fnf-override-error" role="alert" className="text-[11px] font-bold text-rose-600">
                                    {overrideError}
                                </p>
                            )}

                            <div className="flex justify-end">
                                <Button type="submit" isLoading={pending === 'save'}>
                                    Recalculate &amp; Save
                                </Button>
                            </div>
                        </form>
                    )}
                </div>

                <div className="ent-card h-fit space-y-3 p-4">
                    <h2 className="text-xs font-black uppercase tracking-widest text-slate-900">
                        Settlement details
                    </h2>
                    <dl className="space-y-2.5">
                        <DetailRow
                            label="Employee"
                            value={
                                <>
                                    {employee || '—'}
                                    {settlement.employee?.employeeId ? (
                                        <span className="ml-1 text-[9px] uppercase text-slate-400">
                                            ({settlement.employee.employeeId})
                                        </span>
                                    ) : null}
                                </>
                            }
                        />
                        <DetailRow label="Last working day" value={formatDate(settlement.lastWorkingDay)} />
                        <DetailRow label="Tenure" value={`${meta?.tenureYears ?? 0} years`} />
                        <DetailRow label="Last gross" value={formatCurrency(meta?.lastGross ?? 0)} />
                        <DetailRow
                            label="Exit record"
                            value={settlement.exitDetail ? `#${shortId(settlement.exitDetail.id)}` : 'None'}
                        />
                        <DetailRow
                            label="Clearances"
                            value={
                                clearance ? (
                                    pendingClearances.length === 0 ? (
                                        <span className="text-emerald-600">Cleared</span>
                                    ) : (
                                        <span className="text-amber-600">{pendingClearances.length} pending</span>
                                    )
                                ) : (
                                    'Not tracked'
                                )
                            }
                        />
                        <DetailRow label="Created" value={formatDateTime(settlement.createdAt)} />
                    </dl>
                    {settlement.notes && (
                        <div className="border-t border-slate-100 pt-3">
                            <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">Notes</p>
                            <p className="mt-1 whitespace-pre-wrap text-xs font-medium text-slate-600">
                                {settlement.notes}
                            </p>
                        </div>
                    )}
                </div>
            </div>

            <Dialog isOpen={isPayOpen} onClose={() => setIsPayOpen(false)} title="Record FnF payment">
                <form onSubmit={handlePay} className="space-y-4" noValidate>
                    <div className="space-y-1.5">
                        <Label htmlFor="fnf-payment-date">Payment date</Label>
                        <Input
                            id="fnf-payment-date"
                            type="date"
                            value={payForm.paymentDate}
                            onChange={(event) =>
                                setPayForm((prev) => ({ ...prev, paymentDate: event.target.value }))
                            }
                        />
                    </div>

                    <div className="space-y-1.5">
                        <CustomSelect
                            label="Bank account (optional)"
                            options={bankAccountOptions}
                            value={payForm.bankAccountId}
                            onChange={(value) => setPayForm((prev) => ({ ...prev, bankAccountId: value }))}
                            placeholder="Company default bank account"
                            ariaLabel="Bank account for the FnF payment"
                            className="w-full"
                        />
                        {bankAccountsError && (
                            <p className="text-[10px] font-bold text-amber-600">{bankAccountsError}</p>
                        )}
                        <p className="text-[10px] font-medium text-slate-400">
                            Leave empty to use the company&apos;s default bank posting account.
                        </p>
                    </div>

                    {payError && (
                        <p role="alert" className="text-[11px] font-bold text-rose-600">
                            {payError}
                        </p>
                    )}

                    <div className="flex justify-end gap-2 pt-2">
                        <Button type="button" variant="outline" onClick={() => setIsPayOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" isLoading={paying}>
                            Record Payment
                        </Button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
