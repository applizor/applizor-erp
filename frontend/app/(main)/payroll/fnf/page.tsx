'use client';

import { Suspense, useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Eye, FileText, Plus } from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Skeleton, TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { Dialog } from '@/components/ui/Dialog';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { Label } from '@/components/ui/Label';
import { Textarea } from '@/components/ui/Textarea';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { useCurrency } from '@/context/CurrencyContext';
import { employeesApi, Employee } from '@/lib/api/hrms';
import { formatDate } from '@/lib/format';
import {
    FnFEmployeeSummary,
    FnFListResponse,
    FnFPreview,
    FnFStatus,
    fnfErrorMessage,
    payrollFnfApi,
} from '@/lib/api/payroll-fnf';

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

const STATUS_OPTIONS = [
    { label: 'All statuses', value: '' },
    { label: 'Draft', value: 'draft' },
    { label: 'Approved', value: 'approved' },
    { label: 'Paid', value: 'paid' },
    { label: 'Cancelled', value: 'cancelled' },
];

const STATUS_LABELS: Record<FnFStatus, string> = {
    draft: 'Draft',
    approved: 'Approved',
    paid: 'Paid',
    cancelled: 'Cancelled',
};

// Token background + dot + text label (never color-only).
const STATUS_TONES: Record<FnFStatus, string> = {
    draft: 'ent-badge-neutral',
    approved: 'ent-badge-info',
    paid: 'ent-badge-success',
    cancelled: 'ent-badge-danger',
};

function StatusBadge({ status }: { status?: FnFStatus }) {
    if (!status) return <span className="text-[#94a3b8]">—</span>;
    return (
        <span
            className={`ent-badge ${STATUS_TONES[status] ?? STATUS_TONES.draft}`}
        >
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-current" aria-hidden="true" />
            {STATUS_LABELS[status] ?? status}
        </span>
    );
}

const employeeName = (employee?: FnFEmployeeSummary | null): string =>
    employee ? `${employee.firstName} ${employee.lastName}`.trim() : '';

const shortId = (id: string): string => id.slice(0, 8).toUpperCase();

interface FnFFilters {
    status: FnFStatus | '';
    year: number | '';
    employeeId: string;
}

const DEFAULT_FILTERS: FnFFilters = { status: '', year: '', employeeId: '' };

const EMPTY_CREATE_FORM = { employeeId: '', lastWorkingDay: '', notes: '' };

/** Earnings/deductions preview shared by the create dialog. */
function PreviewLines({ preview }: { preview: FnFPreview }) {
    const { formatCurrency } = useCurrency();
    const rows = [
        ...preview.lines.earnings.map((line) => ({ ...line, kind: 'earning' as const })),
        ...preview.lines.deductions.map((line) => ({ ...line, kind: 'deduction' as const })),
    ];

    return (
        <div className="space-y-3">
            <p className="text-[12px] text-[#64748b]">
                Last working day:{' '}
                <span className="font-medium text-[#0f172a]">{formatDate(preview.lastWorkingDay)}</span>
            </p>

            {preview.warnings.length > 0 && (
                <div role="status" className="rounded-xl bg-[#fff2e5] px-4 py-3 text-[#c2410c]">
                    <p className="text-[12px] font-semibold">Warnings</p>
                    <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[12px]">
                        {preview.warnings.map((warning) => (
                            <li key={warning}>{warning}</li>
                        ))}
                    </ul>
                </div>
            )}

            <div className="ent-card overflow-hidden">
                <div className="overflow-x-auto">
                    <table className="ent-table w-full text-left">
                        <caption className="sr-only">FnF preview lines</caption>
                        <thead>
                            <tr>
                                <th scope="col">Particulars</th>
                                <th scope="col" className="text-right">Amount</th>
                            </tr>
                        </thead>
                        <tbody>
                            {rows.length === 0 ? (
                                <tr>
                                    <td colSpan={2} className="py-6 text-center text-[12px] text-[#64748b]">
                                        No earnings or deductions
                                    </td>
                                </tr>
                            ) : (
                                rows.map((line) => (
                                    <tr key={`${line.kind}-${line.label}`}>
                                        <td className="text-[12.5px] font-medium text-[#0f172a]">
                                            {line.label}
                                            <span
                                                className={`ml-2 ent-badge ${line.kind === 'earning' ? 'ent-badge-success' : 'ent-badge-danger'}`}
                                            >
                                                {line.kind === 'earning' ? 'Earning' : 'Deduction'}
                                            </span>
                                        </td>
                                        <td className="text-right font-mono text-[12.5px] font-medium tabular-nums text-[#0f172a]">
                                            {formatCurrency(line.amount)}
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                        <tfoot className="bg-[#f8fafc] border-t border-slate-900/[0.06]">
                            <tr>
                                <th scope="row" className="px-4 py-2 text-[12px] font-medium text-[#64748b]">Gross payable</th>
                                <td className="px-4 py-2 text-right font-mono text-[12.5px] font-semibold tabular-nums text-[#0f172a]">
                                    {formatCurrency(preview.grossPayable)}
                                </td>
                            </tr>
                            <tr>
                                <th scope="row" className="px-4 py-2 text-[12px] font-medium text-[#64748b]">Total deductions</th>
                                <td className="px-4 py-2 text-right font-mono text-[12.5px] font-semibold tabular-nums text-[#be123c]">
                                    {formatCurrency(preview.totalDeductions)}
                                </td>
                            </tr>
                            <tr>
                                <th scope="row" className="px-4 py-2.5 text-[12.5px] font-semibold text-[#0f172a]">Net payable</th>
                                <td
                                    className={`px-4 py-2.5 text-right font-mono text-[13.5px] font-semibold tabular-nums ${preview.netPayable < 0 ? 'text-[#be123c]' : 'text-[#15803d]'}`}
                                >
                                    {formatCurrency(preview.netPayable)}
                                </td>
                            </tr>
                        </tfoot>
                    </table>
                </div>
            </div>

            <p className="text-[11.5px] text-[#64748b]">
                Gratuity, leave encashment, pending arrears/bonus, and active-loan recovery are computed by the server;
                loan recovery is not editable.
            </p>
        </div>
    );
}

export default function FnFSettlementsPage() {
    return (
        <Suspense fallback={<FnFListFallback />}>
            <FnFListContent />
        </Suspense>
    );
}

/** Prerender/hydration fallback while `useSearchParams` resolves. */
function FnFListFallback() {
    return (
        <div className="space-y-4" role="status" aria-label="Loading FnF settlements">
            <div className="ent-card space-y-3 p-5">
                <Skeleton className="h-5 w-1/3" />
                <Skeleton className="h-4 w-1/2" />
            </div>
            <div className="ent-card space-y-2 p-4">
                {Array.from({ length: 4 }).map((_, index) => (
                    <Skeleton key={index} className="h-4 w-full" />
                ))}
            </div>
        </div>
    );
}

function FnFListContent() {
    const { can } = usePermission();
    const canRead = can('FnF', 'read');
    const canCreate = can('FnF', 'create');
    const toast = useToast();
    const router = useRouter();
    const searchParams = useSearchParams();
    const { formatCurrency } = useCurrency();

    const [filters, setFilters] = useState<FnFFilters>(() => ({
        ...DEFAULT_FILTERS,
        employeeId: searchParams.get('employeeId') ?? '',
    }));
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [result, setResult] = useState<FnFListResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    const [employees, setEmployees] = useState<Employee[]>([]);
    const [employeesError, setEmployeesError] = useState('');

    // Create dialog: employee -> preview -> save draft.
    const [isCreateOpen, setIsCreateOpen] = useState(false);
    const [createForm, setCreateForm] = useState(EMPTY_CREATE_FORM);
    const [preview, setPreview] = useState<FnFPreview | null>(null);
    const [previewing, setPreviewing] = useState(false);
    const [savingDraft, setSavingDraft] = useState(false);
    const [createError, setCreateError] = useState('');

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    const yearOptions = useMemo(() => {
        const current = new Date().getFullYear();
        return Array.from({ length: 6 }, (_, index) => current - index);
    }, []);

    const employeeOptions = useMemo(
        () => [
            { label: 'All employees', value: '' },
            ...employees.map((employee) => ({
                label: `${employee.firstName} ${employee.lastName}`.trim(),
                value: employee.id,
                description: employee.employeeId,
            })),
        ],
        [employees]
    );

    const createEmployeeOptions = useMemo(
        () =>
            employees.map((employee) => ({
                label: `${employee.firstName} ${employee.lastName}`.trim(),
                value: employee.id,
                description: employee.employeeId,
            })),
        [employees]
    );

    const handleFilterChange = useCallback((patch: Partial<FnFFilters>) => {
        setFilters((prev) => ({ ...prev, ...patch }));
        setPage(1);
    }, []);

    // Settlement list (paginated envelope).
    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError('');
            try {
                const response = await payrollFnfApi.list({
                    status: filters.status,
                    year: filters.year,
                    employeeId: filters.employeeId,
                    page,
                    limit: pageSize,
                });
                if (!cancelled) {
                    setResult(response);
                    if (response.data.length === 0 && response.pagination.page > 1) setPage(1);
                }
            } catch (err) {
                if (!cancelled) {
                    setError(fnfErrorMessage(err, 'Failed to load FnF settlements'));
                    setResult(null);
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [filters, page, pageSize, reloadKey, canRead]);

    // Employee options for the filter and the create dialog.
    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;
        employeesApi
            .getAll()
            .then((data) => {
                if (!cancelled) setEmployees(Array.isArray(data) ? data : []);
            })
            .catch(() => {
                if (!cancelled) setEmployeesError('Employee list unavailable (requires Employee read access)');
            });
        return () => {
            cancelled = true;
        };
    }, [canRead]);

    const openCreate = () => {
        setCreateForm({ ...EMPTY_CREATE_FORM, employeeId: filters.employeeId });
        setPreview(null);
        setCreateError('');
        setIsCreateOpen(true);
    };

    const patchCreateForm = (patch: Partial<typeof EMPTY_CREATE_FORM>) => {
        setCreateForm((prev) => ({ ...prev, ...patch }));
        // Any input change invalidates the preview snapshot.
        setPreview(null);
        setCreateError('');
    };

    const handlePreview = async () => {
        if (!createForm.employeeId) {
            setCreateError('Select an employee first');
            return;
        }
        setPreviewing(true);
        setCreateError('');
        try {
            const data = await payrollFnfApi.preview({
                employeeId: createForm.employeeId,
                ...(createForm.lastWorkingDay ? { lastWorkingDay: createForm.lastWorkingDay } : {}),
            });
            setPreview(data);
        } catch (err) {
            setPreview(null);
            setCreateError(fnfErrorMessage(err, 'Failed to compute FnF preview'));
        } finally {
            setPreviewing(false);
        }
    };

    const handleSaveDraft = async (event: FormEvent) => {
        event.preventDefault();
        if (!createForm.employeeId) {
            setCreateError('Select an employee first');
            return;
        }
        setSavingDraft(true);
        setCreateError('');
        try {
            const settlement = await payrollFnfApi.create({
                employeeId: createForm.employeeId,
                ...(createForm.lastWorkingDay ? { lastWorkingDay: createForm.lastWorkingDay } : {}),
                ...(createForm.notes.trim() ? { notes: createForm.notes.trim() } : {}),
            });
            toast.success('FnF draft created');
            setIsCreateOpen(false);
            router.push(`/payroll/fnf/${settlement.id}`);
        } catch (err) {
            setCreateError(fnfErrorMessage(err, 'Failed to create FnF settlement'));
        } finally {
            setSavingDraft(false);
        }
    };

    if (!canRead) return <AccessDenied />;

    const settlements = result?.data ?? [];
    const hasFilters = Boolean(filters.status || filters.year || filters.employeeId);
    const createEmployeeLabel =
        employees.find((employee) => employee.id === createForm.employeeId) ?? null;

    return (
        <div className="space-y-4">
            <PageHeader
                title="FnF settlements"
                subtitle="Full & final: gratuity, leave encashment, arrears, bonus, and recoveries"
                icon={FileText}
                actions={
                    canCreate ? (
                        <button
                            type="button"
                            onClick={openCreate}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" />
                            New settlement
                        </button>
                    ) : undefined
                }
            />

            <div className="ent-card flex flex-col gap-3 p-3.5 lg:flex-row lg:items-end">
                <div className="lg:w-72">
                    <CustomSelect
                        label="Employee"
                        options={employeeOptions}
                        value={filters.employeeId}
                        onChange={(value) => handleFilterChange({ employeeId: value })}
                        placeholder="All employees"
                        className="w-full"
                    />
                </div>
                <div className="lg:w-44">
                    <CustomSelect
                        label="Status"
                        options={STATUS_OPTIONS}
                        value={filters.status}
                        onChange={(value) => handleFilterChange({ status: value as FnFStatus | '' })}
                        searchable={false}
                        ariaLabel="Filter by status"
                    />
                </div>
                <div className="lg:w-36">
                    <CustomSelect
                        label="LWD year"
                        options={[
                            { label: 'All years', value: '' },
                            ...yearOptions.map((year) => ({ label: String(year), value: String(year) })),
                        ]}
                        value={filters.year === '' ? '' : String(filters.year)}
                        onChange={(value) => handleFilterChange({ year: value ? Number(value) : '' })}
                        searchable={false}
                        ariaLabel="Filter by last working day year"
                    />
                </div>
                {hasFilters && (
                    <button
                        type="button"
                        onClick={() => {
                            setFilters({ ...DEFAULT_FILTERS });
                            setPage(1);
                        }}
                        className="btn-secondary h-9 px-3.5 text-[12px] whitespace-nowrap"
                    >
                        Clear
                    </button>
                )}
                {employeesError && (
                    <p role="alert" className="pb-2 text-[11.5px] font-medium text-[#c2410c] lg:ml-auto">
                        {employeesError}
                    </p>
                )}
            </div>

            {error ? (
                <ErrorState title="Couldn't load FnF settlements" message={error} onRetry={reload} />
            ) : !loading && settlements.length === 0 ? (
                <EmptyState
                    icon={FileText}
                    title="No FnF settlements"
                    description={
                        hasFilters
                            ? 'No settlements match these filters. Adjust the filters or clear them.'
                            : 'Full & final settlements you create will appear here.'
                    }
                    action={
                        canCreate ? (
                            <button
                                type="button"
                                onClick={openCreate}
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={14} aria-hidden="true" />
                                New settlement
                            </button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <caption className="sr-only">FnF settlements</caption>
                            <thead>
                                <tr>
                                    <th scope="col">Employee</th>
                                    <th scope="col">Last working day</th>
                                    <th scope="col" className="text-right">Net payable</th>
                                    <th scope="col">Status</th>
                                    <th scope="col" className="text-center">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <TableRowSkeleton columns={5} rows={8} />
                                ) : (
                                    settlements.map((settlement) => (
                                        <tr key={settlement.id}>
                                            <td>
                                                <Link
                                                    href={`/payroll/fnf/${settlement.id}`}
                                                    className="block max-w-[240px] truncate text-[13px] font-medium text-[#0f172a] transition-colors hover:text-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20 rounded"
                                                >
                                                    {employeeName(settlement.employee) || 'Employee'}
                                                </Link>
                                                <span className="font-mono text-[11.5px] text-[#64748b]">
                                                    {settlement.employee?.employeeId || shortId(settlement.id)}
                                                </span>
                                            </td>
                                            <td className="whitespace-nowrap font-mono text-[12.5px] tabular-nums text-[#475569]">
                                                {formatDate(settlement.lastWorkingDay)}
                                            </td>
                                            <td
                                                className={`text-right font-mono text-[13px] font-semibold tabular-nums ${Number(settlement.netPayable) < 0 ? 'text-[#be123c]' : 'text-[#0f172a]'}`}
                                            >
                                                {formatCurrency(settlement.netPayable)}
                                            </td>
                                            <td>
                                                <StatusBadge status={settlement.status} />
                                            </td>
                                            <td className="text-center">
                                                <Link
                                                    href={`/payroll/fnf/${settlement.id}`}
                                                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#64748b] transition-colors hover:bg-slate-100 hover:text-[#0f172a]"
                                                    aria-label={`View FnF settlement ${shortId(settlement.id)}`}
                                                >
                                                    <Eye size={14} aria-hidden="true" />
                                                </Link>
                                            </td>
                                        </tr>
                                    ))
                                )}
                            </tbody>
                        </table>
                    </div>

                    {loading ? (
                        <MobileCardSkeleton label="Loading FnF settlements" rows={4} />
                    ) : (
                        <MobileCardList label="FnF settlements">
                            {settlements.map((settlement) => (
                                <MobileCard key={settlement.id}>
                                    <MobileCardHeader
                                        primary={
                                            <Link
                                                href={`/payroll/fnf/${settlement.id}`}
                                                className="rounded transition-colors hover:text-[#1d4ed8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-900/20"
                                            >
                                                {employeeName(settlement.employee) || 'Employee'}
                                            </Link>
                                        }
                                        secondary={`${settlement.employee?.employeeId || shortId(settlement.id)} · LWD ${formatDate(settlement.lastWorkingDay)}`}
                                        right={<StatusBadge status={settlement.status} />}
                                    />
                                    <MobileCardFields>
                                        <MobileCardField
                                            label="Net payable"
                                            value={formatCurrency(settlement.netPayable)}
                                            mono
                                            align="right"
                                        />
                                        <MobileCardField
                                            label="Gross payable"
                                            value={formatCurrency(settlement.grossPayable)}
                                            mono
                                            align="right"
                                        />
                                        <MobileCardField
                                            label="Deductions"
                                            value={formatCurrency(settlement.totalDeductions)}
                                            mono
                                            align="right"
                                        />
                                        <MobileCardField
                                            label="Settlement"
                                            value={`#${shortId(settlement.id)}`}
                                            mono
                                        />
                                    </MobileCardFields>
                                    <MobileCardActions label={`Actions for settlement ${shortId(settlement.id)}`}>
                                        <Link
                                            href={`/payroll/fnf/${settlement.id}`}
                                            className="btn-secondary h-8 px-3 text-[12px] whitespace-nowrap"
                                            aria-label={`View FnF settlement ${shortId(settlement.id)}`}
                                        >
                                            View
                                        </Link>
                                    </MobileCardActions>
                                </MobileCard>
                            ))}
                        </MobileCardList>
                    )}

                    {result && result.pagination.total > 0 && (
                        <Pagination
                            page={result.pagination.page}
                            pageSize={result.pagination.limit}
                            total={result.pagination.total}
                            onPageChange={setPage}
                            onPageSizeChange={(size) => {
                                setPageSize(size);
                                setPage(1);
                            }}
                            pageSizeOptions={PAGE_SIZE_OPTIONS}
                            disabled={loading}
                        />
                    )}
                </div>
            )}

            <Dialog isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} title="New FnF settlement" maxWidth="2xl">
                <form onSubmit={handleSaveDraft} className="space-y-4" noValidate>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <div className="space-y-1.5">
                            <CustomSelect
                                label="Employee (required)"
                                options={createEmployeeOptions}
                                value={createForm.employeeId}
                                onChange={(value) => patchCreateForm({ employeeId: value })}
                                placeholder="Select employee"
                                ariaLabel="Employee for the FnF settlement"
                                className="w-full"
                            />
                            {createEmployeeLabel && (
                                <p className="text-[11.5px] text-[#64748b]">
                                    {createEmployeeLabel.employeeId} · {createEmployeeLabel.department?.name || 'No department'}
                                </p>
                            )}
                            {employeesError && createEmployeeOptions.length === 0 && (
                                <p role="alert" className="text-[11.5px] font-medium text-[#c2410c]">
                                    {employeesError}
                                </p>
                            )}
                        </div>
                        <div className="space-y-1.5">
                            <Label htmlFor="fnf-create-lwd">Last working day</Label>
                            <Input
                                id="fnf-create-lwd"
                                type="date"
                                value={createForm.lastWorkingDay}
                                onChange={(event) => patchCreateForm({ lastWorkingDay: event.target.value })}
                            />
                            <p className="text-[11.5px] text-[#64748b]">
                                Leave empty to use the exit record&apos;s last working day.
                            </p>
                        </div>
                    </div>

                    <div className="space-y-1.5">
                        <Label htmlFor="fnf-create-notes">Notes</Label>
                        <Textarea
                            id="fnf-create-notes"
                            rows={2}
                            maxLength={2000}
                            value={createForm.notes}
                            onChange={(event) => patchCreateForm({ notes: event.target.value })}
                            placeholder="Optional remarks stored with the settlement"
                        />
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-900/[0.06] pt-3">
                        <Button
                            type="button"
                            variant="secondary"
                            onClick={handlePreview}
                            isLoading={previewing}
                            disabled={!createForm.employeeId || savingDraft}
                        >
                            Preview calculation
                        </Button>
                        <p className="text-[11.5px] text-[#64748b]">
                            Preview first, then save the draft
                        </p>
                    </div>

                    {preview && <PreviewLines preview={preview} />}

                    {createError && (
                        <p role="alert" className="text-[12px] font-medium text-[#be123c]">
                            {createError}
                        </p>
                    )}

                    <div className="flex justify-end gap-2 pt-3 border-t border-slate-900/[0.06]">
                        <Button type="button" variant="secondary" onClick={() => setIsCreateOpen(false)}>
                            Cancel
                        </Button>
                        <Button type="submit" isLoading={savingDraft} disabled={!preview || previewing}>
                            Save draft
                        </Button>
                    </div>
                </form>
            </Dialog>
        </div>
    );
}
