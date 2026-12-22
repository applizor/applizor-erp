'use client';

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
    AlertTriangle,
    Ban,
    CheckCircle2,
    Eye,
    Loader2,
    Plus,
    Search,
    WalletCards,
} from 'lucide-react';

import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Dialog } from '@/components/ui/Dialog';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { useCurrency } from '@/context/CurrencyContext';
import { formatDate } from '@/lib/format';
import { employeesApi, type Employee } from '@/lib/api/hrms';
import {
    payrollLoansApi,
    type CreateLoanInput,
    type EmployeeLoan,
    type LoanInstallment,
    type LoanType,
    type Money,
} from '@/lib/api/payroll-loans';

/**
 * D7-T13: `/payroll/loans` (spec §6.1, C5/C7).
 *
 * Contract: backend `payroll-loan.routes.ts` + `loan.service.ts`. This page
 * never invents fields: money columns come back as Decimal strings and are
 * normalized with `num()` before formatting.
 */

const MONTH_NAMES = [
    'January',
    'February',
    'March',
    'April',
    'May',
    'June',
    'July',
    'August',
    'September',
    'October',
    'November',
    'December',
];

const MONTH_OPTIONS = MONTH_NAMES.map((name, index) => ({ label: name, value: String(index + 1) }));

const STATUS_FILTER_OPTIONS = [
    { label: 'All statuses', value: '' },
    { label: 'Pending', value: 'pending' },
    { label: 'Active', value: 'active' },
    { label: 'Closed', value: 'closed' },
    { label: 'Cancelled', value: 'cancelled' },
];

const TYPE_FILTER_OPTIONS = [
    { label: 'All types', value: '' },
    { label: 'Loan', value: 'loan' },
    { label: 'Advance', value: 'advance' },
];

const LOAN_TYPE_OPTIONS = [
    { label: 'Loan (interest allowed)', value: 'loan' },
    { label: 'Advance (interest-free)', value: 'advance' },
];

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];
const LOAN_FORM_ERROR_ID = 'loan-form-error';

/** Decimal fields arrive as strings; normalize before formatting. */
const num = (value: Money | null | undefined): number => {
    const parsed = Number(value ?? 0);
    return Number.isFinite(parsed) ? parsed : 0;
};

const employeeName = (employee?: { firstName: string; lastName: string }): string =>
    employee ? `${employee.firstName} ${employee.lastName}`.trim() : 'Unknown employee';

const apiErrorMessage = (error: unknown, fallback: string): string => {
    const message = (error as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
    return typeof message === 'string' && message ? message : fallback;
};

const periodLabel = (month: number, year: number): string =>
    formatDate(new Date(year, month - 1, 1), { month: 'short', year: 'numeric' });

const shortId = (id: string): string => (id.length > 8 ? `${id.slice(0, 8)}…` : id);

const STATUS_TONES: Record<string, string> = {
    pending: 'ent-badge-warning',
    active: 'ent-badge-success',
    included: 'ent-badge-info',
    paid: 'ent-badge-success',
    settled: 'ent-badge-neutral',
    closed: 'ent-badge-neutral',
    cancelled: 'ent-badge-danger',
};

const ACTION_BUTTON =
    'inline-flex min-h-[28px] items-center gap-1 rounded-md border bg-white px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1';
const ACTION_NEUTRAL = `${ACTION_BUTTON} border-slate-200 text-slate-600 hover:bg-slate-50`;
const ACTION_POSITIVE = `${ACTION_BUTTON} border-emerald-200 text-emerald-700 hover:bg-emerald-50`;
const ACTION_DANGER = `${ACTION_BUTTON} border-rose-200 text-rose-600 hover:bg-rose-50`;

interface LoanFormState {
    employeeId: string;
    type: LoanType;
    principal: string;
    annualRate: string;
    tenureMonths: string;
    disbursedOn: string;
    firstEmiMonth: string;
    firstEmiYear: string;
    reason: string;
}

const buildEmptyLoanForm = (): LoanFormState => {
    const today = new Date();
    const nextEmi = new Date(today.getFullYear(), today.getMonth() + 1, 1);
    return {
        employeeId: '',
        type: 'loan',
        principal: '',
        annualRate: '0',
        tenureMonths: '12',
        disbursedOn: today.toISOString().slice(0, 10),
        firstEmiMonth: String(nextEmi.getMonth() + 1),
        firstEmiYear: String(nextEmi.getFullYear()),
        reason: '',
    };
};

/** Which required fields are missing/invalid (client-side only, §4.1 basics). */
const validateLoanForm = (form: LoanFormState): string[] => {
    const invalid: string[] = [];
    if (!form.employeeId) invalid.push('employeeId');
    if (!form.principal || !(Number(form.principal) > 0)) invalid.push('principal');
    const tenure = Number(form.tenureMonths);
    if (!Number.isInteger(tenure) || tenure < 1 || tenure > 60) invalid.push('tenureMonths');
    if (!form.disbursedOn) invalid.push('disbursedOn');
    const firstEmiYear = Number(form.firstEmiYear);
    if (!form.firstEmiYear || !Number.isInteger(firstEmiYear) || firstEmiYear < 2000 || firstEmiYear > 2100) {
        invalid.push('firstEmiYear');
    }
    return invalid;
};

function StatusBadge({ status }: { status: string }) {
    return (
        <span
            className={`ent-badge inline-flex items-center gap-1 ${STATUS_TONES[status] ?? 'ent-badge-neutral'}`}
        >
            <span aria-hidden="true" className="h-1 w-1 rounded-full bg-current" />
            {status}
        </span>
    );
}

function FormError({ id, message }: { id: string; message: string }) {
    if (!message) return null;
    return (
        <div
            id={id}
            role="alert"
            className="flex items-start gap-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-bold text-rose-700"
        >
            <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            <span>{message}</span>
        </div>
    );
}

function SummaryItem({ label, value }: { label: string; value: ReactNode }) {
    return (
        <div className="min-w-0">
            <dt className="text-[9px] font-black uppercase tracking-widest text-slate-400">{label}</dt>
            <dd className="truncate text-[11px] font-bold text-slate-800">{value}</dd>
        </div>
    );
}

export default function PayrollLoansPage() {
    const toast = useToast();
    const { confirm } = useConfirm();
    const queryClient = useQueryClient();
    const { can, user } = usePermission();
    const { formatCurrency } = useCurrency();

    const canRead = can('Loan', 'read');
    const canCreate = can('Loan', 'create');
    const canUpdate = can('Loan', 'update');

    // Filters
    const [statusFilter, setStatusFilter] = useState('');
    const [typeFilter, setTypeFilter] = useState('');
    const [search, setSearch] = useState('');
    const [debouncedSearch, setDebouncedSearch] = useState('');
    const [page, setPage] = useState(1);
    const [limit, setLimit] = useState(20);

    // Dialogs
    const [createOpen, setCreateOpen] = useState(false);
    const [detailId, setDetailId] = useState<string | null>(null);
    const [form, setForm] = useState<LoanFormState>(buildEmptyLoanForm);
    const [createError, setCreateError] = useState('');
    const [invalidFields, setInvalidFields] = useState<string[]>([]);

    useEffect(() => {
        const timer = setTimeout(() => setDebouncedSearch(search.trim()), 300);
        return () => clearTimeout(timer);
    }, [search]);

    useEffect(() => {
        setPage(1);
    }, [statusFilter, typeFilter, debouncedSearch]);

    const hasFilters = Boolean(statusFilter || typeFilter || debouncedSearch);

    const loansQuery = useQuery({
        queryKey: ['payroll', 'loans', { status: statusFilter, type: typeFilter, q: debouncedSearch, page, limit }],
        queryFn: () =>
            payrollLoansApi.list({
                status: statusFilter || undefined,
                type: typeFilter || undefined,
                q: debouncedSearch || undefined,
                page,
                limit,
            }),
        placeholderData: keepPreviousData,
        enabled: canRead,
    });

    const detailQuery = useQuery({
        queryKey: ['payroll', 'loans', 'detail', detailId],
        queryFn: () => payrollLoansApi.getById(detailId as string),
        enabled: canRead && Boolean(detailId),
    });

    const employeesQuery = useQuery({
        queryKey: ['employees', 'loan-options'],
        queryFn: () => employeesApi.getAll(),
        enabled: createOpen && canCreate,
        staleTime: 60_000,
    });

    // Self-heal when a page empties out (e.g. the last row was cancelled on page 2).
    useEffect(() => {
        if (loansQuery.data && loansQuery.data.data.length === 0 && page > 1) setPage(1);
    }, [loansQuery.data, page]);

    const employeeOptions = useMemo(() => {
        const employees = (employeesQuery.data as Employee[] | undefined) ?? [];
        return [
            { label: 'Select an employee', value: '' },
            ...employees
                .filter((employee) => employee.status !== 'inactive')
                .map((employee) => ({
                    label: `${employee.firstName} ${employee.lastName}`.trim(),
                    value: employee.id,
                    description: [employee.employeeId, employee.department?.name].filter(Boolean).join(' · '),
                })),
        ];
    }, [employeesQuery.data]);

    const invalidateLoans = () => {
        queryClient.invalidateQueries({ queryKey: ['payroll', 'loans'] });
    };

    const createMutation = useMutation({
        mutationFn: (input: CreateLoanInput) => payrollLoansApi.create(input),
        onSuccess: (loan) => {
            setCreateOpen(false);
            toast.success(`Loan ${loan.loanNumber} created`);
            invalidateLoans();
        },
        onError: (error) => setCreateError(apiErrorMessage(error, 'Failed to create loan')),
    });

    const approveMutation = useMutation({
        mutationFn: (id: string) => payrollLoansApi.approve(id),
        onSuccess: (loan) => {
            toast.success(`Loan ${loan.loanNumber} approved and disbursed`);
            invalidateLoans();
        },
        onError: (error) => toast.error(apiErrorMessage(error, 'Failed to approve loan')),
    });

    const cancelMutation = useMutation({
        mutationFn: (id: string) => payrollLoansApi.cancel(id),
        onSuccess: (loan) => {
            toast.success(`Loan ${loan?.loanNumber ?? ''} cancelled`);
            invalidateLoans();
        },
        onError: (error) => toast.error(apiErrorMessage(error, 'Failed to cancel loan')),
    });

    const openCreate = () => {
        setForm(buildEmptyLoanForm());
        setCreateError('');
        setInvalidFields([]);
        setCreateOpen(true);
    };

    const handleCreateSubmit = (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const invalid = validateLoanForm(form);
        setInvalidFields(invalid);
        if (invalid.length > 0) {
            setCreateError('Fill the highlighted required fields.');
            return;
        }
        setCreateError('');
        createMutation.mutate({
            employeeId: form.employeeId,
            type: form.type,
            principal: Number(form.principal),
            annualRate: form.type === 'advance' ? 0 : Number(form.annualRate || 0),
            tenureMonths: Number(form.tenureMonths),
            disbursedOn: form.disbursedOn,
            firstEmiMonth: Number(form.firstEmiMonth),
            firstEmiYear: Number(form.firstEmiYear),
            reason: form.reason.trim() || undefined,
        });
    };

    const handleApprove = async (loan: EmployeeLoan) => {
        const ok = await confirm({
            title: 'Approve loan?',
            message: `Approve ${loan.loanNumber} and post the disbursement journal? The EMI schedule is generated on approval.`,
            type: 'warning',
            confirmText: 'Approve',
        });
        if (ok) approveMutation.mutate(loan.id);
    };

    const handleCancel = async (loan: EmployeeLoan) => {
        const ok = await confirm({
            title: 'Cancel loan?',
            message: `Cancel ${loan.loanNumber}? Only pending loans can be cancelled and this cannot be undone.`,
            type: 'danger',
            confirmText: 'Cancel loan',
        });
        if (ok) cancelMutation.mutate(loan.id);
    };

    if (user && !canRead) return <AccessDenied />;

    const loans = loansQuery.data?.data ?? [];
    const pagination = loansQuery.data?.pagination;
    const detail = detailQuery.data;
    const installments: LoanInstallment[] = detail?.installments ?? [];

    return (
        <div className="space-y-6">
            <PageHeader
                title="Loans & Advances"
                subtitle="Employee loan registry, EMI schedules and approvals"
                icon={WalletCards}
                actions={
                    canCreate ? (
                        <button type="button" className="ent-button-primary" onClick={openCreate}>
                            <Plus size={14} className="mr-1.5" aria-hidden="true" /> New Loan
                        </button>
                    ) : undefined
                }
            />

            {/* Filters */}
            <div className="ent-card p-4">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
                    <CustomSelect
                        options={STATUS_FILTER_OPTIONS}
                        value={statusFilter}
                        onChange={setStatusFilter}
                        ariaLabel="Filter loans by status"
                        searchable={false}
                        className="w-full"
                    />
                    <CustomSelect
                        options={TYPE_FILTER_OPTIONS}
                        value={typeFilter}
                        onChange={setTypeFilter}
                        ariaLabel="Filter loans by type"
                        searchable={false}
                        className="w-full"
                    />
                    <div className="relative sm:col-span-2">
                        <Search
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                            size={14}
                            aria-hidden="true"
                        />
                        <input
                            type="search"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                            placeholder="Search employee, employee ID or loan #"
                            aria-label="Search loans"
                            className="ent-input pl-9"
                        />
                    </div>
                </div>
                {hasFilters && (
                    <div className="mt-3 flex justify-end">
                        <button
                            type="button"
                            onClick={() => {
                                setStatusFilter('');
                                setTypeFilter('');
                                setSearch('');
                            }}
                            className="text-[9px] font-black uppercase tracking-widest text-slate-500 hover:text-slate-800"
                        >
                            Clear filters
                        </button>
                    </div>
                )}
            </div>

            {/* List */}
            {loansQuery.isPending ? (
                <>
                    <div className="ent-card hidden overflow-hidden md:block" role="status" aria-label="Loading loans">
                        <div className="ent-table-container">
                            <table className="ent-table">
                                <caption className="sr-only">Loans and advances</caption>
                                <thead>
                                    <tr>
                                        <th scope="col">Loan #</th>
                                        <th scope="col">Employee</th>
                                        <th scope="col">Type</th>
                                        <th scope="col" className="text-right">Principal</th>
                                        <th scope="col" className="text-right">Outstanding</th>
                                        <th scope="col" className="text-right">EMI</th>
                                        <th scope="col">Status</th>
                                        <th scope="col" className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    <TableRowSkeleton columns={8} rows={5} />
                                </tbody>
                            </table>
                        </div>
                    </div>
                    <MobileCardSkeleton label="Loading loans" rows={4} />
                </>
            ) : loansQuery.isError ? (
                <ErrorState
                    title="Couldn't load loans"
                    message={apiErrorMessage(loansQuery.error, 'Failed to fetch loans')}
                    onRetry={() => loansQuery.refetch()}
                />
            ) : loans.length === 0 ? (
                <EmptyState
                    icon={WalletCards}
                    title={hasFilters || page > 1 ? 'No matching loans' : 'No loans yet'}
                    description={
                        hasFilters || page > 1
                            ? 'No loans match the current filters.'
                            : 'Create the first employee loan or advance to start tracking EMIs.'
                    }
                    action={
                        hasFilters || page > 1 ? (
                            <button
                                type="button"
                                className="ent-button-secondary"
                                onClick={() => {
                                    setStatusFilter('');
                                    setTypeFilter('');
                                    setSearch('');
                                    setPage(1);
                                }}
                            >
                                Clear filters
                            </button>
                        ) : canCreate ? (
                            <button type="button" className="ent-button-primary" onClick={openCreate}>
                                New Loan
                            </button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    {/* Desktop table */}
                    <div className="ent-table-container hidden max-h-[70vh] overflow-y-auto md:block">
                        <table className="ent-table">
                            <caption className="sr-only">Loans and advances</caption>
                            <thead>
                                <tr>
                                    <th scope="col">Loan #</th>
                                    <th scope="col">Employee</th>
                                    <th scope="col">Type</th>
                                    <th scope="col" className="text-right">Principal</th>
                                    <th scope="col" className="text-right">Outstanding</th>
                                    <th scope="col" className="text-right">EMI</th>
                                    <th scope="col">Status</th>
                                    <th scope="col" className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loans.map((loan) => (
                                    <tr key={loan.id}>
                                        <td>
                                            <button
                                                type="button"
                                                onClick={() => setDetailId(loan.id)}
                                                className="rounded font-mono text-[11px] font-black text-primary-700 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
                                            >
                                                {loan.loanNumber}
                                            </button>
                                            <div className="mt-0.5 text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                {formatDate(loan.disbursedOn)}
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-[11px] font-black uppercase text-slate-900">
                                                {employeeName(loan.employee)}
                                            </div>
                                            <div className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                {loan.employee?.employeeId ?? '—'}
                                            </div>
                                        </td>
                                        <td>
                                            <span className="ent-badge ent-badge-info">{loan.type}</span>
                                        </td>
                                        <td className="text-right font-mono tabular-nums">
                                            {formatCurrency(num(loan.principal))}
                                        </td>
                                        <td className="text-right font-mono tabular-nums">
                                            {formatCurrency(num(loan.outstandingPrincipal))}
                                        </td>
                                        <td className="text-right font-mono tabular-nums">
                                            {formatCurrency(num(loan.emiAmount))}
                                        </td>
                                        <td>
                                            <StatusBadge status={loan.status} />
                                        </td>
                                        <td className="text-right">
                                            <div className="flex justify-end gap-2">
                                                <button
                                                    type="button"
                                                    onClick={() => setDetailId(loan.id)}
                                                    aria-label={`View ${loan.loanNumber}`}
                                                    className={ACTION_NEUTRAL}
                                                >
                                                    <Eye size={12} aria-hidden="true" /> View
                                                </button>
                                                {canUpdate && loan.status === 'pending' && (
                                                    <>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleApprove(loan)}
                                                            aria-label={`Approve ${loan.loanNumber}`}
                                                            disabled={approveMutation.isPending}
                                                            className={ACTION_POSITIVE}
                                                        >
                                                            <CheckCircle2 size={12} aria-hidden="true" /> Approve
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleCancel(loan)}
                                                            aria-label={`Cancel ${loan.loanNumber}`}
                                                            disabled={cancelMutation.isPending}
                                                            className={ACTION_DANGER}
                                                        >
                                                            <Ban size={12} aria-hidden="true" /> Cancel
                                                        </button>
                                                    </>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>

                    {/* Mobile cards (< md): same data, same actions */}
                    <MobileCardList label="Loans and advances">
                        {loans.map((loan) => (
                            <MobileCard key={loan.id}>
                                <MobileCardHeader
                                    primary={loan.loanNumber}
                                    secondary={`${loan.type} · ${formatDate(loan.disbursedOn)}`}
                                    right={<StatusBadge status={loan.status} />}
                                />
                                <MobileCardFields>
                                    <MobileCardField label="Employee" value={employeeName(loan.employee)} />
                                    <MobileCardField
                                        label="EMI"
                                        value={formatCurrency(num(loan.emiAmount))}
                                        align="right"
                                        mono
                                    />
                                    <MobileCardField
                                        label="Principal"
                                        value={formatCurrency(num(loan.principal))}
                                        align="right"
                                        mono
                                    />
                                    <MobileCardField
                                        label="Outstanding"
                                        value={formatCurrency(num(loan.outstandingPrincipal))}
                                        align="right"
                                        mono
                                    />
                                </MobileCardFields>
                                <MobileCardActions label={`Actions for ${loan.loanNumber}`}>
                                    <button
                                        type="button"
                                        onClick={() => setDetailId(loan.id)}
                                        aria-label={`View ${loan.loanNumber}`}
                                        className={ACTION_NEUTRAL}
                                    >
                                        <Eye size={12} aria-hidden="true" /> View
                                    </button>
                                    {canUpdate && loan.status === 'pending' && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => handleApprove(loan)}
                                                aria-label={`Approve ${loan.loanNumber}`}
                                                disabled={approveMutation.isPending}
                                                className={ACTION_POSITIVE}
                                            >
                                                <CheckCircle2 size={12} aria-hidden="true" /> Approve
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleCancel(loan)}
                                                aria-label={`Cancel ${loan.loanNumber}`}
                                                disabled={cancelMutation.isPending}
                                                className={ACTION_DANGER}
                                            >
                                                <Ban size={12} aria-hidden="true" /> Cancel
                                            </button>
                                        </>
                                    )}
                                </MobileCardActions>
                            </MobileCard>
                        ))}
                    </MobileCardList>

                    {pagination && (
                        <Pagination
                            page={pagination.page}
                            pageSize={pagination.limit}
                            total={pagination.total}
                            onPageChange={setPage}
                            onPageSizeChange={(size) => {
                                setLimit(size);
                                setPage(1);
                            }}
                            pageSizeOptions={PAGE_SIZE_OPTIONS}
                            disabled={loansQuery.isFetching}
                        />
                    )}
                </div>
            )}

            {/* Create dialog */}
            <Dialog isOpen={createOpen} onClose={() => setCreateOpen(false)} title="New Loan" maxWidth="2xl">
                <form onSubmit={handleCreateSubmit} className="space-y-4" noValidate>
                    <FormError id={LOAN_FORM_ERROR_ID} message={createError} />

                    <CustomSelect
                        label="Employee *"
                        options={employeeOptions}
                        value={form.employeeId}
                        onChange={(value) => setForm((prev) => ({ ...prev, employeeId: value }))}
                        error={invalidFields.includes('employeeId') ? 'Select an employee' : undefined}
                        disabled={employeesQuery.isPending}
                        className="w-full"
                    />
                    {employeesQuery.isError && (
                        <p className="text-[10px] font-bold text-rose-600">
                            Couldn&apos;t load employees.{' '}
                            <button
                                type="button"
                                onClick={() => employeesQuery.refetch()}
                                className="underline hover:no-underline"
                            >
                                Retry
                            </button>
                        </p>
                    )}

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div>
                            <CustomSelect
                                label="Type *"
                                options={LOAN_TYPE_OPTIONS}
                                value={form.type}
                                onChange={(value) => {
                                    const type = value as LoanType;
                                    setForm((prev) => ({
                                        ...prev,
                                        type,
                                        annualRate: type === 'advance' ? '0' : prev.annualRate,
                                    }));
                                }}
                                searchable={false}
                                ariaLabel="Loan type"
                                className="w-full"
                            />
                        </div>

                        <div className="ent-form-group">
                            <label htmlFor="loan-principal" className="ent-label">Principal *</label>
                            <input
                                id="loan-principal"
                                type="number"
                                min="0.01"
                                step="0.01"
                                required
                                value={form.principal}
                                onChange={(event) => setForm((prev) => ({ ...prev, principal: event.target.value }))}
                                aria-invalid={invalidFields.includes('principal') || undefined}
                                aria-describedby={
                                    invalidFields.includes('principal') ? LOAN_FORM_ERROR_ID : undefined
                                }
                                className={`ent-input ${invalidFields.includes('principal') ? 'ent-input-error' : ''}`}
                            />
                        </div>

                        <div className="ent-form-group">
                            <label htmlFor="loan-rate" className="ent-label">Annual Interest Rate (%)</label>
                            <input
                                id="loan-rate"
                                type="number"
                                min="0"
                                max="36"
                                step="0.01"
                                value={form.type === 'advance' ? '0' : form.annualRate}
                                onChange={(event) => setForm((prev) => ({ ...prev, annualRate: event.target.value }))}
                                disabled={form.type === 'advance'}
                                aria-describedby="loan-rate-help"
                                className="ent-input disabled:cursor-not-allowed disabled:bg-slate-50"
                            />
                            <p id="loan-rate-help" className="text-[10px] font-medium text-slate-500">
                                {form.type === 'advance'
                                    ? 'Advances cannot carry interest.'
                                    : 'Between 0 and 36%.'}
                            </p>
                        </div>

                        <div className="ent-form-group">
                            <label htmlFor="loan-tenure" className="ent-label">Tenure (months) *</label>
                            <input
                                id="loan-tenure"
                                type="number"
                                min="1"
                                max="60"
                                step="1"
                                required
                                value={form.tenureMonths}
                                onChange={(event) => setForm((prev) => ({ ...prev, tenureMonths: event.target.value }))}
                                aria-invalid={invalidFields.includes('tenureMonths') || undefined}
                                aria-describedby={
                                    invalidFields.includes('tenureMonths') ? LOAN_FORM_ERROR_ID : undefined
                                }
                                className={`ent-input ${invalidFields.includes('tenureMonths') ? 'ent-input-error' : ''}`}
                            />
                        </div>

                        <div className="ent-form-group">
                            <label htmlFor="loan-disbursed-on" className="ent-label">Disbursement Date *</label>
                            <input
                                id="loan-disbursed-on"
                                type="date"
                                required
                                value={form.disbursedOn}
                                onChange={(event) => setForm((prev) => ({ ...prev, disbursedOn: event.target.value }))}
                                aria-invalid={invalidFields.includes('disbursedOn') || undefined}
                                aria-describedby={
                                    invalidFields.includes('disbursedOn') ? LOAN_FORM_ERROR_ID : undefined
                                }
                                className={`ent-input ${invalidFields.includes('disbursedOn') ? 'ent-input-error' : ''}`}
                            />
                        </div>

                        <div className="grid grid-cols-2 gap-3">
                            <div>
                                <CustomSelect
                                    label="First EMI Month *"
                                    options={MONTH_OPTIONS}
                                    value={form.firstEmiMonth}
                                    onChange={(value) => setForm((prev) => ({ ...prev, firstEmiMonth: value }))}
                                    searchable={false}
                                    ariaLabel="First EMI month"
                                    className="w-full"
                                />
                            </div>
                            <div className="ent-form-group">
                                <label htmlFor="loan-first-emi-year" className="ent-label">First EMI Year *</label>
                                <input
                                    id="loan-first-emi-year"
                                    type="number"
                                    min="2000"
                                    max="2100"
                                    step="1"
                                    required
                                    value={form.firstEmiYear}
                                    onChange={(event) =>
                                        setForm((prev) => ({ ...prev, firstEmiYear: event.target.value }))
                                    }
                                    aria-invalid={invalidFields.includes('firstEmiYear') || undefined}
                                    aria-describedby={
                                        invalidFields.includes('firstEmiYear') ? LOAN_FORM_ERROR_ID : undefined
                                    }
                                    className={`ent-input ${invalidFields.includes('firstEmiYear') ? 'ent-input-error' : ''}`}
                                />
                            </div>
                        </div>

                        <div className="ent-form-group sm:col-span-2">
                            <label htmlFor="loan-reason" className="ent-label">Reason</label>
                            <textarea
                                id="loan-reason"
                                rows={2}
                                maxLength={500}
                                value={form.reason}
                                onChange={(event) => setForm((prev) => ({ ...prev, reason: event.target.value }))}
                                placeholder="Purpose of the loan or advance…"
                                className="ent-textarea"
                            />
                            <p className="text-[10px] font-medium text-slate-500">{form.reason.length}/500</p>
                        </div>
                    </div>

                    <div className="flex justify-end gap-3 border-t border-slate-100 pt-4">
                        <button
                            type="button"
                            className="ent-button-secondary"
                            onClick={() => setCreateOpen(false)}
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            className="ent-button-primary"
                            disabled={createMutation.isPending}
                            aria-busy={createMutation.isPending || undefined}
                        >
                            {createMutation.isPending ? (
                                <Loader2 size={14} className="mr-1.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
                            ) : (
                                <Plus size={14} className="mr-1.5" aria-hidden="true" />
                            )}
                            {createMutation.isPending ? 'Creating…' : 'Create Loan'}
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* Detail dialog */}
            <Dialog
                isOpen={Boolean(detailId)}
                onClose={() => setDetailId(null)}
                title={detail ? `Loan ${detail.loanNumber}` : 'Loan detail'}
                maxWidth="4xl"
            >
                {detailQuery.isPending ? (
                    <div
                        role="status"
                        className="flex items-center justify-center gap-2 py-12 text-[10px] font-black uppercase tracking-widest text-slate-400"
                    >
                        <Loader2 size={16} className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
                        Loading loan…
                    </div>
                ) : detailQuery.isError ? (
                    <ErrorState
                        title="Couldn't load loan"
                        message={apiErrorMessage(detailQuery.error, 'Failed to fetch loan')}
                        onRetry={() => detailQuery.refetch()}
                    />
                ) : detail ? (
                    <div className="space-y-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                            <div className="min-w-0">
                                <p className="truncate text-[12px] font-black uppercase text-slate-900">
                                    {employeeName(detail.employee)}
                                </p>
                                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                    {detail.employee?.employeeId ?? '—'} · {detail.type}
                                </p>
                            </div>
                            <div className="flex items-center gap-2">
                                <StatusBadge status={detail.status} />
                                {canUpdate && detail.status === 'pending' && (
                                    <>
                                        <button
                                            type="button"
                                            onClick={() => handleApprove(detail)}
                                            disabled={approveMutation.isPending}
                                            className={ACTION_POSITIVE}
                                        >
                                            <CheckCircle2 size={12} aria-hidden="true" /> Approve
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => handleCancel(detail)}
                                            disabled={cancelMutation.isPending}
                                            className={ACTION_DANGER}
                                        >
                                            <Ban size={12} aria-hidden="true" /> Cancel
                                        </button>
                                    </>
                                )}
                            </div>
                        </div>

                        <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                            <SummaryItem label="Principal" value={formatCurrency(num(detail.principal))} />
                            <SummaryItem
                                label="Outstanding"
                                value={formatCurrency(num(detail.outstandingPrincipal))}
                            />
                            <SummaryItem label="EMI" value={formatCurrency(num(detail.emiAmount))} />
                            <SummaryItem label="Interest rate" value={`${num(detail.annualRate)}% p.a.`} />
                            <SummaryItem label="Tenure" value={`${detail.tenureMonths} months`} />
                            <SummaryItem
                                label="First EMI"
                                value={periodLabel(detail.firstEmiMonth, detail.firstEmiYear)}
                            />
                            <SummaryItem label="Disbursed on" value={formatDate(detail.disbursedOn)} />
                            <SummaryItem
                                label="Approved at"
                                value={detail.approvedAt ? formatDate(detail.approvedAt) : 'Not approved'}
                            />
                        </dl>

                        {detail.reason && (
                            <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-[11px] font-medium text-slate-600">
                                <span className="font-black uppercase tracking-widest text-slate-400">Reason: </span>
                                {detail.reason}
                            </p>
                        )}

                        {detail.approvedAt && (
                            <p className="text-[10px] font-bold text-slate-500">
                                Disbursement journal reference:{' '}
                                <span className="font-mono text-slate-800">LOAN-DISBURSE-{detail.id}</span>
                            </p>
                        )}

                        <section aria-labelledby="loan-schedule-heading" className="space-y-2">
                            <h4
                                id="loan-schedule-heading"
                                className="text-[10px] font-black uppercase tracking-widest text-slate-500"
                            >
                                EMI Schedule
                            </h4>

                            {installments.length === 0 ? (
                                <p className="rounded-md border border-dashed border-slate-200 px-4 py-6 text-center text-[10px] font-black uppercase tracking-widest text-slate-400">
                                    {detail.status === 'pending'
                                        ? 'The EMI schedule is generated when the loan is approved.'
                                        : 'No installments recorded.'}
                                </p>
                            ) : (
                                <>
                                    <div className="ent-table-container hidden max-h-[40vh] overflow-y-auto md:block">
                                        <table className="ent-table">
                                            <caption className="sr-only">
                                                EMI schedule for {detail.loanNumber}
                                            </caption>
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
                                                {installments.map((row) => (
                                                    <tr key={row.id}>
                                                        <td className="font-mono tabular-nums">{row.installmentNo}</td>
                                                        <td>{periodLabel(row.dueMonth, row.dueYear)}</td>
                                                        <td className="text-right font-mono tabular-nums">
                                                            {formatCurrency(num(row.principalDue))}
                                                        </td>
                                                        <td className="text-right font-mono tabular-nums">
                                                            {formatCurrency(num(row.interestDue))}
                                                        </td>
                                                        <td className="text-right font-mono tabular-nums">
                                                            {formatCurrency(num(row.totalDue))}
                                                        </td>
                                                        <td>
                                                            <StatusBadge status={row.status} />
                                                        </td>
                                                        <td className="font-mono text-[10px] text-slate-500">
                                                            {row.payrollId ? (
                                                                <span title={row.payrollId}>{shortId(row.payrollId)}</span>
                                                            ) : (
                                                                '—'
                                                            )}
                                                        </td>
                                                    </tr>
                                                ))}
                                            </tbody>
                                        </table>
                                    </div>

                                    <MobileCardList label={`EMI schedule for ${detail.loanNumber}`}>
                                        {installments.map((row) => (
                                            <MobileCard key={row.id}>
                                                <MobileCardHeader
                                                    primary={`#${row.installmentNo} · ${periodLabel(row.dueMonth, row.dueYear)}`}
                                                    right={<StatusBadge status={row.status} />}
                                                />
                                                <MobileCardFields>
                                                    <MobileCardField
                                                        label="Principal"
                                                        value={formatCurrency(num(row.principalDue))}
                                                        align="right"
                                                        mono
                                                    />
                                                    <MobileCardField
                                                        label="Interest"
                                                        value={formatCurrency(num(row.interestDue))}
                                                        align="right"
                                                        mono
                                                    />
                                                    <MobileCardField
                                                        label="Total"
                                                        value={formatCurrency(num(row.totalDue))}
                                                        align="right"
                                                        mono
                                                    />
                                                    <MobileCardField
                                                        label="Payroll ref"
                                                        value={
                                                            row.payrollId ? (
                                                                <span title={row.payrollId}>{shortId(row.payrollId)}</span>
                                                            ) : (
                                                                '—'
                                                            )
                                                        }
                                                        mono
                                                    />
                                                </MobileCardFields>
                                            </MobileCard>
                                        ))}
                                    </MobileCardList>
                                </>
                            )}
                        </section>
                    </div>
                ) : null}
            </Dialog>
        </div>
    );
}
