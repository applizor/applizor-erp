'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent, ReactNode } from 'react';
import PageHeader from '@/components/ui/PageHeader';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton } from '@/components/ui/Skeleton';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { useToast } from '@/hooks/useToast';
import { payrollApi, Payroll } from '@/lib/api/payroll';
import api from '@/lib/api';
import { useCurrency } from '@/context/CurrencyContext';
import { formatDate } from '@/lib/format';
import {
    Activity,
    Calendar,
    ChevronDown,
    Download,
    FileText,
    Receipt,
    Wallet,
} from 'lucide-react';

/* ------------------------------------------------------------------ */
/* API shapes - frozen contract: spec §4.1 `/loans/mine` and §4.5 `/mine` */
/* ------------------------------------------------------------------ */

/** Prisma Decimal serializes as a string in JSON; `formatCurrency` accepts both. */
type Money = number | string;

interface LoanInstallment {
    id: string;
    installmentNo: number;
    dueMonth: number;
    dueYear: number;
    principalDue: Money;
    interestDue: Money;
    totalDue: Money;
    status: 'pending' | 'included' | 'paid' | 'settled' | string;
    payrollId: string | null;
    paidAt: string | null;
}

interface EmployeeLoan {
    id: string;
    loanNumber: string;
    type: 'loan' | 'advance' | string;
    principal: Money;
    annualRate: Money;
    tenureMonths: number;
    emiAmount: Money;
    outstandingPrincipal: Money;
    disbursedOn: string;
    firstEmiMonth: number;
    firstEmiYear: number;
    status: 'pending' | 'active' | 'closed' | 'cancelled' | string;
    reason?: string | null;
    installments: LoanInstallment[];
}

interface Form16Statement {
    id: string;
    financialYear: string;
    certificateNo: string | null;
    regime: string;
    status: 'generated' | 'issued' | string;
    grossSalary: Money;
    totalTds: Money;
    totalTax: Money;
    generatedAt: string;
    issuedAt: string | null;
    downloadable: boolean;
}

/* ------------------------------------------------------------------ */
/* Shared helpers                                                      */
/* ------------------------------------------------------------------ */

type BadgeTone = 'success' | 'warning' | 'danger' | 'info' | 'neutral';

/** Status badge = token background + dot + text label (never color-only). */
function StatusBadge({ tone, children }: { tone: BadgeTone; children: ReactNode }) {
    return (
        <span className={`ent-badge ent-badge-${tone} inline-flex items-center gap-1.5 whitespace-nowrap`}>
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
            {children}
        </span>
    );
}

const LOAN_STATUS: Record<string, { tone: BadgeTone; label: string }> = {
    pending: { tone: 'warning', label: 'Pending' },
    active: { tone: 'info', label: 'Active' },
    closed: { tone: 'success', label: 'Closed' },
    cancelled: { tone: 'neutral', label: 'Cancelled' },
};

const INSTALLMENT_STATUS: Record<string, { tone: BadgeTone; label: string }> = {
    pending: { tone: 'neutral', label: 'Pending' },
    included: { tone: 'warning', label: 'In payroll' },
    paid: { tone: 'success', label: 'Paid' },
    settled: { tone: 'success', label: 'Settled' },
};

const FORM16_STATUS: Record<string, { tone: BadgeTone; label: string }> = {
    generated: { tone: 'warning', label: 'Generated' },
    issued: { tone: 'success', label: 'Issued' },
};

const badgeFor = (catalog: Record<string, { tone: BadgeTone; label: string }>, status: string) =>
    catalog[status] ?? { tone: 'neutral' as BadgeTone, label: status };

/** `Jan 2027` for an installment period. */
function monthLabel(month: number, year: number): string {
    return formatDate(new Date(year, month - 1, 1), { month: 'short', year: 'numeric' });
}

/** Axios errors carry the API `{ error }` body; blob responses need async decoding. */
async function extractApiError(error: unknown, fallback: string): Promise<string> {
    const responseData = (error as { response?: { data?: unknown } })?.response?.data;

    if (responseData instanceof Blob) {
        try {
            const parsed = JSON.parse(await responseData.text());
            if (typeof parsed?.error === 'string' && parsed.error) return parsed.error;
        } catch {
            /* not a JSON error body - keep the fallback */
        }
        return fallback;
    }
    if (typeof responseData === 'string' && responseData) return responseData;
    if (responseData && typeof responseData === 'object' && 'error' in responseData) {
        const message = (responseData as { error?: unknown }).error;
        if (typeof message === 'string' && message) return message;
    }
    const message = (error as { message?: unknown })?.message;
    return typeof message === 'string' && message ? message : fallback;
}

/** Save a downloaded blob with the given filename. */
function saveBlob(blob: Blob, filename: string) {
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', filename);
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.URL.revokeObjectURL(url);
}

/* ------------------------------------------------------------------ */
/* Payslips tab - the existing list, unchanged                         */
/* ------------------------------------------------------------------ */

function PayslipsTab() {
    const toast = useToast();
    const { formatCurrency } = useCurrency();
    const [loading, setLoading] = useState(true);
    const [payrolls, setPayrolls] = useState<Payroll[]>([]);

    const loadMyPayslips = useCallback(async () => {
        try {
            setLoading(true);
            const data = await payrollApi.getMine();
            setPayrolls(data);
        } catch (error) {
            console.error('Failed to load payslips:', error);
            toast.error('Failed to load history');
        } finally {
            setLoading(false);
        }
    }, [toast]);

    useEffect(() => {
        void loadMyPayslips();
    }, [loadMyPayslips]);

    const handleDownload = async (id: string, month: string) => {
        try {
            const response = await payrollApi.downloadPayslip(id);
            const url = window.URL.createObjectURL(new Blob([response]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `PAYSLIP_${month}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch (error) {
            console.error(error);
            toast.error('Download failed');
        }
    };

    if (loading) {
        return (
            <div className="flex flex-col items-center justify-center min-h-[50vh]">
                <LoadingSpinner size="lg" className="text-primary-600 mb-4" />
                <p className="text-xs font-black text-slate-400 uppercase tracking-widest animate-pulse">
                    Retrieving Financial Records...
                </p>
            </div>
        );
    }

    return (
        <>
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {payrolls.map((payroll) => (
                    <div key={payroll.id} className="ent-card group hover:shadow-lg transition-all duration-300">
                        <div className="p-5">
                            <div className="flex justify-between items-start mb-4">
                                <div className="p-2 bg-emerald-50 text-emerald-600 rounded-md">
                                    <Activity size={20} />
                                </div>
                                <span
                                    className={`ent-badge ${
                                        payroll.status === 'paid'
                                            ? 'ent-badge-success'
                                            : payroll.status === 'processed'
                                              ? 'ent-badge-warning'
                                              : 'ent-badge-neutral'
                                    }`}
                                >
                                    {payroll.status.toUpperCase()}
                                </span>
                            </div>

                            <div className="space-y-4">
                                <div>
                                    <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                                        Pay Period
                                    </p>
                                    <h3 className="text-lg font-black text-slate-900 flex items-center gap-2">
                                        <Calendar size={16} className="text-primary-500" />
                                        {formatDate(new Date(0, payroll.month - 1), { month: 'long' }).toUpperCase()}{' '}
                                        {payroll.year}
                                    </h3>
                                </div>

                                <div className="pt-4 border-t border-slate-100 flex justify-between items-end">
                                    <div>
                                        <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mb-1">
                                            Net Pay
                                        </p>
                                        <p className="text-xl font-black text-emerald-600 tracking-tight font-mono tabular-nums">
                                            {formatCurrency(payroll.netSalary)}
                                        </p>
                                    </div>
                                    <button
                                        type="button"
                                        onClick={() => handleDownload(payroll.id, `${payroll.month}_${payroll.year}`)}
                                        aria-label={`Download payslip for ${payroll.month}/${payroll.year}`}
                                        className="btn-primary py-1.5 px-3 text-[9px]"
                                    >
                                        <Download size={12} className="mr-1.5" aria-hidden="true" /> PDF
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>
                ))}
            </div>

            {payrolls.length === 0 && (
                <div className="ent-card p-12 flex flex-col items-center justify-center text-center">
                    <div className="w-16 h-16 bg-slate-50 rounded-full flex items-center justify-center mb-4">
                        <FileText size={24} className="text-slate-300" />
                    </div>
                    <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest mb-1">
                        No Records Found
                    </h3>
                    <p className="text-xs text-slate-500 max-w-xs">
                        Your remuneration history is currently empty or pending processing.
                    </p>
                </div>
            )}
        </>
    );
}

/* ------------------------------------------------------------------ */
/* Loans tab - GET /payroll/loans/mine                                  */
/* ------------------------------------------------------------------ */

function LoanCard({ loan }: { loan: EmployeeLoan }) {
    const { formatCurrency } = useCurrency();
    const [open, setOpen] = useState(false);
    const scheduleId = `loan-schedule-${loan.id}`;
    const badge = badgeFor(LOAN_STATUS, loan.status);
    const installments = loan.installments ?? [];
    const settledCount = installments.filter((row) => row.status === 'paid' || row.status === 'settled').length;
    const progress = installments.length > 0 ? Math.round((settledCount / installments.length) * 100) : 0;
    const rate = Number(loan.annualRate);

    return (
        <article className="ent-card overflow-hidden">
            <div className="p-5 space-y-4">
                <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                        <p className="text-[9px] font-black uppercase tracking-widest text-slate-400">
                            {loan.type === 'advance' ? 'Advance' : 'Loan'} ·{' '}
                            {rate > 0 ? `${rate}% p.a.` : 'Interest-free'}
                        </p>
                        <h3 className="truncate text-sm font-black text-slate-900 font-mono">{loan.loanNumber}</h3>
                        <p className="text-[10px] font-bold text-slate-500">
                            Disbursed {formatDate(loan.disbursedOn)}
                        </p>
                    </div>
                    <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                </div>

                <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
                    <div className="min-w-0">
                        <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Outstanding</dt>
                        <dd className="truncate font-mono text-base font-black tabular-nums text-slate-900">
                            {formatCurrency(loan.outstandingPrincipal)}
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Monthly EMI</dt>
                        <dd className="truncate font-mono text-base font-black tabular-nums text-slate-900">
                            {formatCurrency(loan.emiAmount)}
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Principal</dt>
                        <dd className="truncate font-mono text-[11px] font-bold tabular-nums text-slate-700">
                            {formatCurrency(loan.principal)}
                        </dd>
                    </div>
                    <div className="min-w-0">
                        <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">Tenure</dt>
                        <dd className="truncate text-[11px] font-bold text-slate-700">
                            {loan.tenureMonths} months · {settledCount}/{installments.length} paid
                        </dd>
                    </div>
                </dl>

                {installments.length > 0 && (
                    <div
                        role="progressbar"
                        aria-label={`Repayment progress for ${loan.loanNumber}`}
                        aria-valuemin={0}
                        aria-valuemax={installments.length}
                        aria-valuenow={settledCount}
                        className="h-1.5 w-full overflow-hidden rounded-full bg-slate-100"
                    >
                        <div
                            className="h-full rounded-full bg-primary-600 motion-safe:transition-[width] motion-safe:duration-300"
                            style={{ width: `${progress}%` }}
                        />
                    </div>
                )}

                {loan.reason && (
                    <p className="line-clamp-2 text-[11px] font-medium text-slate-500" title={loan.reason}>
                        {loan.reason}
                    </p>
                )}

                <button
                    type="button"
                    aria-expanded={open}
                    aria-controls={scheduleId}
                    onClick={() => setOpen((value) => !value)}
                    className="inline-flex w-full items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-[10px] font-black uppercase tracking-widest text-slate-600 transition-colors hover:border-slate-300 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                >
                    <span>Repayment schedule ({installments.length})</span>
                    <ChevronDown
                        size={14}
                        aria-hidden="true"
                        className={`motion-safe:transition-transform ${open ? 'rotate-180' : ''}`}
                    />
                </button>

                <div id={scheduleId} hidden={!open}>
                    {installments.length === 0 ? (
                        <p className="px-1 py-3 text-[11px] font-bold text-slate-400">
                            No installments yet - the schedule is generated on approval.
                        </p>
                    ) : (
                        <>
                            <div className="ent-table-container hidden md:block">
                                <table className="ent-table">
                                    <caption className="sr-only">Repayment schedule for {loan.loanNumber}</caption>
                                    <thead>
                                        <tr>
                                            <th scope="col">No</th>
                                            <th scope="col">Due</th>
                                            <th scope="col" className="text-right">Principal</th>
                                            <th scope="col" className="text-right">Interest</th>
                                            <th scope="col" className="text-right">Total</th>
                                            <th scope="col">Status</th>
                                            <th scope="col">Payroll ref</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {installments.map((installment) => {
                                            const status = badgeFor(INSTALLMENT_STATUS, installment.status);
                                            return (
                                                <tr key={installment.id}>
                                                    <td className="font-mono tabular-nums">{installment.installmentNo}</td>
                                                    <td className="whitespace-nowrap">
                                                        {monthLabel(installment.dueMonth, installment.dueYear)}
                                                    </td>
                                                    <td className="text-right font-mono tabular-nums">
                                                        {formatCurrency(installment.principalDue)}
                                                    </td>
                                                    <td className="text-right font-mono tabular-nums">
                                                        {formatCurrency(installment.interestDue)}
                                                    </td>
                                                    <td className="text-right font-mono font-black tabular-nums">
                                                        {formatCurrency(installment.totalDue)}
                                                    </td>
                                                    <td>
                                                        <StatusBadge tone={status.tone}>{status.label}</StatusBadge>
                                                    </td>
                                                    <td className="font-mono text-[10px] uppercase text-slate-500">
                                                        {installment.payrollId ? installment.payrollId.slice(0, 8) : '—'}
                                                    </td>
                                                </tr>
                                            );
                                        })}
                                    </tbody>
                                </table>
                            </div>

                            <MobileCardList label={`Repayment schedule for ${loan.loanNumber}`}>
                                {installments.map((installment) => {
                                    const status = badgeFor(INSTALLMENT_STATUS, installment.status);
                                    return (
                                        <MobileCard key={installment.id}>
                                            <MobileCardHeader
                                                primary={`#${installment.installmentNo} · ${monthLabel(installment.dueMonth, installment.dueYear)}`}
                                                secondary={
                                                    installment.payrollId
                                                        ? `Payroll ${installment.payrollId.slice(0, 8)}`
                                                        : 'Not in payroll'
                                                }
                                                right={<StatusBadge tone={status.tone}>{status.label}</StatusBadge>}
                                            />
                                            <MobileCardFields>
                                                <MobileCardField
                                                    label="Principal"
                                                    value={formatCurrency(installment.principalDue)}
                                                    align="right"
                                                    mono
                                                />
                                                <MobileCardField
                                                    label="Interest"
                                                    value={formatCurrency(installment.interestDue)}
                                                    align="right"
                                                    mono
                                                />
                                                <MobileCardField
                                                    label="Total"
                                                    value={formatCurrency(installment.totalDue)}
                                                    align="right"
                                                    mono
                                                />
                                            </MobileCardFields>
                                        </MobileCard>
                                    );
                                })}
                            </MobileCardList>
                        </>
                    )}
                </div>
            </div>
        </article>
    );
}

function LoansTab() {
    const [loans, setLoans] = useState<EmployeeLoan[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await api.get<EmployeeLoan[]>('/payroll/loans/mine');
            setLoans(response.data);
        } catch (err) {
            setError(await extractApiError(err, 'Failed to load your loans'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    if (loading) {
        return (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4" role="status" aria-label="Loading loans">
                {[0, 1].map((index) => (
                    <div key={index} className="ent-card p-5 space-y-4">
                        <div className="flex items-start justify-between gap-3">
                            <Skeleton className="h-4 w-32" />
                            <Skeleton className="h-5 w-16" />
                        </div>
                        <Skeleton className="h-3 w-48" />
                        <div className="grid grid-cols-2 gap-3">
                            <Skeleton className="h-10 w-full" />
                            <Skeleton className="h-10 w-full" />
                            <Skeleton className="h-10 w-full" />
                            <Skeleton className="h-10 w-full" />
                        </div>
                        <Skeleton className="h-8 w-full" />
                    </div>
                ))}
            </div>
        );
    }

    if (error) {
        return <ErrorState title="Couldn't load your loans" message={error} onRetry={() => void load()} />;
    }

    if (loans.length === 0) {
        return (
            <EmptyState
                icon={Wallet}
                title="No loans or advances"
                description="Loans and salary advances approved for you will appear here with their repayment schedule."
            />
        );
    }

    return (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {loans.map((loan) => (
                <LoanCard key={loan.id} loan={loan} />
            ))}
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Tax Documents tab - GET /payroll/form16/mine                        */
/* ------------------------------------------------------------------ */

function DownloadAction({
    statement,
    downloading,
    onDownload,
}: {
    statement: Form16Statement;
    downloading: boolean;
    onDownload: () => void;
}) {
    if (!statement.downloadable) {
        return (
            <button
                type="button"
                disabled
                title={`Form-16 for ${statement.financialYear} can be downloaded once it is issued`}
                className="inline-flex min-h-[24px] items-center gap-1.5 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400"
            >
                <Download size={12} aria-hidden="true" /> Awaiting issue
            </button>
        );
    }

    return (
        <button
            type="button"
            onClick={onDownload}
            disabled={downloading}
            aria-label={`Download Form-16 for ${statement.financialYear}`}
            className="inline-flex min-h-[24px] items-center gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest text-slate-700 transition-colors hover:border-primary-200 hover:text-primary-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 disabled:cursor-wait disabled:opacity-60"
        >
            {downloading ? <LoadingSpinner size="sm" /> : <Download size={12} aria-hidden="true" />}
            {downloading ? 'Preparing' : 'PDF'}
        </button>
    );
}

function TaxDocumentsTab() {
    const toast = useToast();
    const { formatCurrency } = useCurrency();
    const [statements, setStatements] = useState<Form16Statement[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [downloading, setDownloading] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError('');
        try {
            const response = await api.get<Form16Statement[]>('/payroll/form16/mine');
            setStatements(response.data);
        } catch (err) {
            setError(await extractApiError(err, 'Failed to load tax documents'));
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        void load();
    }, [load]);

    const handleDownload = async (financialYear: string) => {
        setDownloading(financialYear);
        try {
            const response = await api.get<Blob>(
                `/payroll/form16/mine/${encodeURIComponent(financialYear)}/pdf`,
                { responseType: 'blob' }
            );
            saveBlob(new Blob([response.data]), `Form16_${financialYear}.pdf`);
        } catch (err) {
            toast.error(await extractApiError(err, 'Download failed'));
        } finally {
            setDownloading(null);
        }
    };

    if (loading) {
        return (
            <>
                <div className="ent-card hidden overflow-hidden md:block" role="status" aria-label="Loading tax documents">
                    <table className="ent-table" aria-hidden="true">
                        <tbody>
                            {[0, 1, 2].map((row) => (
                                <tr key={row}>
                                    {[0, 1, 2, 3, 4, 5].map((cell) => (
                                        <td key={cell} className="px-4 py-3">
                                            <Skeleton className="h-3 w-20" />
                                        </td>
                                    ))}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
                <MobileCardSkeleton label="Loading tax documents" />
            </>
        );
    }

    if (error) {
        return <ErrorState title="Couldn't load tax documents" message={error} onRetry={() => void load()} />;
    }

    if (statements.length === 0) {
        return (
            <EmptyState
                icon={Receipt}
                title="No tax documents yet"
                description="Form-16 statements generated for you will appear here. Download opens once the statement is issued."
            />
        );
    }

    return (
        <div className="ent-card overflow-hidden">
            <div className="ent-table-container hidden md:block">
                <table className="ent-table">
                    <caption className="sr-only">My Form-16 statements</caption>
                    <thead>
                        <tr>
                            <th scope="col">Financial year</th>
                            <th scope="col" className="text-right">Gross salary</th>
                            <th scope="col" className="text-right">TDS</th>
                            <th scope="col" className="text-right">Total tax</th>
                            <th scope="col">Status</th>
                            <th scope="col">Certificate no</th>
                            <th scope="col" className="text-right">Action</th>
                        </tr>
                    </thead>
                    <tbody>
                        {statements.map((statement) => {
                            const badge = badgeFor(FORM16_STATUS, statement.status);
                            return (
                                <tr key={statement.id}>
                                    <td className="whitespace-nowrap font-mono font-black tabular-nums">
                                        {statement.financialYear}
                                    </td>
                                    <td className="text-right font-mono tabular-nums">
                                        {formatCurrency(statement.grossSalary)}
                                    </td>
                                    <td className="text-right font-mono tabular-nums">
                                        {formatCurrency(statement.totalTds)}
                                    </td>
                                    <td className="text-right font-mono tabular-nums">
                                        {formatCurrency(statement.totalTax)}
                                    </td>
                                    <td>
                                        <StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>
                                    </td>
                                    <td className="font-mono text-[10px] uppercase text-slate-500">
                                        {statement.certificateNo || '—'}
                                    </td>
                                    <td className="text-right">
                                        <DownloadAction
                                            statement={statement}
                                            downloading={downloading === statement.financialYear}
                                            onDownload={() => void handleDownload(statement.financialYear)}
                                        />
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>

            <MobileCardList label="My Form-16 statements">
                {statements.map((statement) => {
                    const badge = badgeFor(FORM16_STATUS, statement.status);
                    return (
                        <MobileCard key={statement.id}>
                            <MobileCardHeader
                                primary={`FY ${statement.financialYear}`}
                                secondary={statement.certificateNo ? `Certificate ${statement.certificateNo}` : 'No certificate yet'}
                                right={<StatusBadge tone={badge.tone}>{badge.label}</StatusBadge>}
                            />
                            <MobileCardFields>
                                <MobileCardField
                                    label="Gross salary"
                                    value={formatCurrency(statement.grossSalary)}
                                    align="right"
                                    mono
                                />
                                <MobileCardField
                                    label="TDS"
                                    value={formatCurrency(statement.totalTds)}
                                    align="right"
                                    mono
                                />
                                <MobileCardField
                                    label="Total tax"
                                    value={formatCurrency(statement.totalTax)}
                                    align="right"
                                    mono
                                />
                                <MobileCardField label="Regime" value={statement.regime === 'old' ? 'Old' : 'New'} />
                            </MobileCardFields>
                            <MobileCardActions label={`Actions for FY ${statement.financialYear}`}>
                                <DownloadAction
                                    statement={statement}
                                    downloading={downloading === statement.financialYear}
                                    onDownload={() => void handleDownload(statement.financialYear)}
                                />
                            </MobileCardActions>
                        </MobileCard>
                    );
                })}
            </MobileCardList>
        </div>
    );
}

/* ------------------------------------------------------------------ */
/* Page - tabs: Payslips (existing) · Loans · Tax Documents            */
/* ------------------------------------------------------------------ */

const TABS = [
    { key: 'payslips', label: 'Payslips', icon: FileText },
    { key: 'loans', label: 'Loans', icon: Wallet },
    { key: 'tax', label: 'Tax Documents', icon: Receipt },
] as const;

type TabKey = (typeof TABS)[number]['key'];

export default function MyPayslipsPage() {
    const [activeTab, setActiveTab] = useState<TabKey>('payslips');
    // Payslips load eagerly (existing behavior); the other tabs mount on first visit.
    const [mountedTabs, setMountedTabs] = useState<Record<TabKey, boolean>>({
        payslips: true,
        loans: false,
        tax: false,
    });
    const tabRefs = useRef<Record<TabKey, HTMLButtonElement | null>>({
        payslips: null,
        loans: null,
        tax: null,
    });

    const selectTab = useCallback((key: TabKey) => {
        setActiveTab(key);
        setMountedTabs((previous) => (previous[key] ? previous : { ...previous, [key]: true }));
    }, []);

    const handleTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, index: number) => {
        const lastIndex = TABS.length - 1;
        let nextIndex: number | null = null;
        switch (event.key) {
            case 'ArrowRight':
                nextIndex = index === lastIndex ? 0 : index + 1;
                break;
            case 'ArrowLeft':
                nextIndex = index === 0 ? lastIndex : index - 1;
                break;
            case 'Home':
                nextIndex = 0;
                break;
            case 'End':
                nextIndex = lastIndex;
                break;
            default:
                return;
        }
        event.preventDefault();
        const nextKey = TABS[nextIndex].key;
        selectTab(nextKey);
        tabRefs.current[nextKey]?.focus();
    };

    return (
        <div className="space-y-6">
            <PageHeader title="My Payslips" subtitle="Payslips, loans and tax documents" icon={FileText} />

            <div
                role="tablist"
                aria-label="My payroll sections"
                className="flex flex-wrap gap-1 border-b border-slate-200"
            >
                {TABS.map((tab, index) => {
                    const Icon = tab.icon;
                    const selected = activeTab === tab.key;
                    return (
                        <button
                            key={tab.key}
                            ref={(element) => {
                                tabRefs.current[tab.key] = element;
                            }}
                            type="button"
                            role="tab"
                            id={`my-payroll-tab-${tab.key}`}
                            aria-selected={selected}
                            aria-controls={`my-payroll-panel-${tab.key}`}
                            tabIndex={selected ? 0 : -1}
                            onClick={() => selectTab(tab.key)}
                            onKeyDown={(event) => handleTabKeyDown(event, index)}
                            className={`-mb-px inline-flex min-h-[32px] items-center gap-1.5 border-b-2 px-3 py-2.5 text-[10px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 sm:px-4 ${
                                selected
                                    ? 'border-primary-600 text-primary-700'
                                    : 'border-transparent text-slate-400 hover:text-slate-600'
                            }`}
                        >
                            <Icon size={13} aria-hidden="true" />
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            <div
                id="my-payroll-panel-payslips"
                role="tabpanel"
                aria-labelledby="my-payroll-tab-payslips"
                hidden={activeTab !== 'payslips'}
            >
                <PayslipsTab />
            </div>

            <div
                id="my-payroll-panel-loans"
                role="tabpanel"
                aria-labelledby="my-payroll-tab-loans"
                hidden={activeTab !== 'loans'}
            >
                {mountedTabs.loans && <LoansTab />}
            </div>

            <div
                id="my-payroll-panel-tax"
                role="tabpanel"
                aria-labelledby="my-payroll-tab-tax"
                hidden={activeTab !== 'tax'}
            >
                {mountedTabs.tax && <TaxDocumentsTab />}
            </div>
        </div>
    );
}
