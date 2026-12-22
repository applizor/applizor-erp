'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    AlertTriangle,
    CheckCircle,
    Download,
    FileText,
    Lock,
    RefreshCw,
    Search,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Dialog } from '@/components/ui/Dialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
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
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { useConfirm } from '@/hooks/useConfirm';
import { useCurrency } from '@/context/CurrencyContext';
import api from '@/lib/api';
import { saveBlobResponse } from '@/lib/download';
import { getDefaultPayrollPeriod, getFiscalYearForPeriod } from '@/lib/fiscal-year';
import {
    Form16ListResponse,
    Form16PreflightResult,
    Form16Statement,
    payrollTaxFormsApi,
} from '@/lib/api/payroll-tax-forms';

/**
 * D7-T16: `/payroll/form16` - HR Form-16 workspace (spec §6.4).
 *
 * FY selector (default: current FY from the company fiscal config, same math
 * as the server), preflight dialog, generate with a progress toast, and the
 * statement table (Employee, PAN, Gross, TDS, Status, Certificate No,
 * Download PDF / Issue). Generation and issuing need `Payroll.update`; the
 * page itself needs `Payroll.read`. Form-16 is India-only - the backend
 * answers 501 for other countries and that message is surfaced as a dedicated
 * notice instead of a generic error. PDFs always arrive as authenticated
 * blobs through the shared axios client.
 */

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

const iconButtonClass =
    'inline-flex rounded-md p-1.5 text-slate-400 transition-colors disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1';

const mobileActionClass =
    'rounded-md border px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1';

/** Reads `{ error }` from a failed request; blob downloads wrap the JSON body in a Blob. */
const apiErrorMessage = async (error: unknown, fallback: string): Promise<string> => {
    const data = (error as any)?.response?.data;
    if (data instanceof Blob) {
        try {
            const parsed = JSON.parse(await data.text());
            if (typeof parsed?.error === 'string') return parsed.error;
        } catch {
            /* not JSON: keep the fallback */
        }
        return fallback;
    }
    if (typeof data?.error === 'string') return data.error;
    return fallback;
};

const httpStatus = (error: unknown): number | undefined => (error as any)?.response?.status;

const employeeName = (statement: Form16Statement): string => {
    const name = `${statement.employee?.firstName || ''} ${statement.employee?.lastName || ''}`.trim();
    return name || statement.employee?.employeeId || 'Employee';
};

/** Status badge: token background + dot + text label (never color-only). */
function Form16StatusBadge({ status }: { status: string }) {
    const issued = status === 'issued';
    return (
        <span
            className={`ent-badge inline-flex items-center gap-1.5 ${
                issued ? 'ent-badge-success' : 'ent-badge-warning'
            }`}
        >
            <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${issued ? 'bg-emerald-500' : 'bg-amber-500'}`}
                aria-hidden="true"
            />
            {issued ? 'Issued' : 'Generated'}
        </span>
    );
}

/** 501 surface: Form-16 only exists for Indian payroll (country gate). */
function IndiaOnlyNotice({ message }: { message: string }) {
    return (
        <div
            role="status"
            className="ent-card px-6 py-12 flex flex-col items-center justify-center text-center animate-fade-in"
        >
            <div className="w-14 h-14 rounded-full bg-white border border-slate-100 shadow-sm flex items-center justify-center mb-4">
                <AlertTriangle size={26} className="text-amber-500" aria-hidden="true" />
            </div>
            <h3 className="text-sm font-black text-slate-900 uppercase tracking-widest">India-only feature</h3>
            <p className="text-xs text-slate-500 font-medium mt-1.5 max-w-sm">{message}</p>
            <p className="text-[9px] font-bold text-slate-400 uppercase tracking-widest mt-4">
                Form-16 is generated only for companies with Indian payroll.
            </p>
        </div>
    );
}

export default function Form16Page() {
    const { can } = usePermission();
    const canRead = can('Payroll', 'read');
    const canUpdate = can('Payroll', 'update');
    const toast = useToast();
    const { confirm } = useConfirm();
    const { formatCurrency } = useCurrency();

    // ── Financial year (server resolves the current FY from company config) ──
    const [financialYear, setFinancialYear] = useState('');

    useEffect(() => {
        let cancelled = false;
        const loadFiscalYear = async () => {
            const period = getDefaultPayrollPeriod();
            try {
                const response = await api.get('/company');
                const company = response.data?.company;
                if (!cancelled) {
                    setFinancialYear(
                        getFiscalYearForPeriod(
                            period.year,
                            period.month,
                            company?.fiscalYearStartMonth,
                            company?.fiscalYearStartDay
                        ).label
                    );
                }
            } catch {
                // Same fallback the server uses for legacy companies (April 1).
                if (!cancelled) {
                    setFinancialYear(getFiscalYearForPeriod(period.year, period.month).label);
                }
            }
        };
        loadFiscalYear();
        return () => {
            cancelled = true;
        };
    }, []);

    const financialYearOptions = useMemo(() => {
        const anchor = Number(financialYear.slice(0, 4)) || new Date().getFullYear();
        const options: string[] = [];
        for (let start = anchor + 1; start >= anchor - 4; start--) {
            options.push(`${start}-${String((start + 1) % 100).padStart(2, '0')}`);
        }
        return options;
    }, [financialYear]);

    // ── Statement list (C5 states) ──
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [result, setResult] = useState<Form16ListResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<{ message: string; status?: number } | null>(null);
    const [reloadKey, setReloadKey] = useState(0);

    const reload = useCallback(() => setReloadKey((key) => key + 1), []);

    useEffect(() => {
        if (!canRead || !financialYear) return;
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError(null);
            try {
                const response = await payrollTaxFormsApi.list({ financialYear, page, limit: pageSize });
                if (!cancelled) {
                    setResult(response);
                    // Filters/page size can leave the page past the last result page.
                    if (response.data.length === 0 && response.pagination.page > 1) setPage(1);
                }
            } catch (err) {
                if (!cancelled) {
                    setResult(null);
                    setError({
                        message: await apiErrorMessage(err, 'Failed to load Form-16 statements'),
                        status: httpStatus(err),
                    });
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [canRead, financialYear, page, pageSize, reloadKey]);

    const statements = result?.data ?? [];
    const indiaOnly = error?.status === 501;

    // ── Generate (progress toast) ──
    const [generating, setGenerating] = useState(false);

    const handleGenerate = async () => {
        if (!financialYear) return;
        setGenerating(true);
        toast.info(`Generating Form-16 statements for FY ${financialYear}…`);
        try {
            const response = await payrollTaxFormsApi.generate({ financialYear });
            if (response.generated > 0) {
                toast.success(
                    `${response.generated} Form-16 statement${response.generated === 1 ? '' : 's'} generated for FY ${financialYear}`
                );
            } else {
                toast.warning(`Nothing generated for FY ${financialYear}`);
            }
            if (response.skipped.length > 0) {
                const counts = response.skipped.reduce<Record<string, number>>((acc, item) => {
                    const label =
                        item.reason === 'no_payroll'
                            ? 'without payroll'
                            : item.reason === 'issued'
                              ? 'already issued'
                              : item.reason;
                    acc[label] = (acc[label] || 0) + 1;
                    return acc;
                }, {});
                toast.warning(
                    `Skipped ${response.skipped.length}: ${Object.entries(counts)
                        .map(([label, count]) => `${count} ${label}`)
                        .join(', ')}`
                );
            }
            reload();
        } catch (err) {
            toast.error(await apiErrorMessage(err, 'Failed to generate Form-16 statements'));
        } finally {
            setGenerating(false);
        }
    };

    // ── Preflight dialog (same pattern as the payroll run page) ──
    const [preflightOpen, setPreflightOpen] = useState(false);
    const [preflightLoading, setPreflightLoading] = useState(false);
    const [preflight, setPreflight] = useState<Form16PreflightResult | null>(null);
    const [preflightError, setPreflightError] = useState('');

    const loadPreflight = async () => {
        if (!financialYear) return;
        setPreflightLoading(true);
        setPreflightError('');
        try {
            setPreflight(await payrollTaxFormsApi.preflight(financialYear));
        } catch (err) {
            setPreflight(null);
            setPreflightError(await apiErrorMessage(err, 'Preflight check failed'));
        } finally {
            setPreflightLoading(false);
        }
    };

    const openPreflight = () => {
        setPreflightOpen(true);
        void loadPreflight();
    };

    // ── Per-row actions ──
    const [downloadingId, setDownloadingId] = useState<string | null>(null);
    const [issuingId, setIssuingId] = useState<string | null>(null);

    const handleDownload = async (statement: Form16Statement) => {
        if (!financialYear) return;
        setDownloadingId(statement.id);
        try {
            const response = await payrollTaxFormsApi.downloadPdf(statement.employeeId, financialYear);
            const code = statement.employee?.employeeId || statement.employeeId;
            saveBlobResponse(response, `Form16_${code}_${financialYear}.pdf`);
            toast.success('Form-16 PDF downloaded');
        } catch (err) {
            toast.error(await apiErrorMessage(err, 'Failed to download Form-16 PDF'));
        } finally {
            setDownloadingId(null);
        }
    };

    const handleIssue = async (statement: Form16Statement) => {
        if (!financialYear) return;
        const name = employeeName(statement);
        const ok = await confirm({
            title: 'Issue Form-16',
            message: `Issue Form-16 for ${name} (FY ${financialYear})? This assigns a certificate number and locks the statement - it cannot be regenerated afterwards.`,
            type: 'warning',
            confirmText: 'Issue',
        });
        if (!ok) return;

        setIssuingId(statement.id);
        try {
            await payrollTaxFormsApi.issue(statement.employeeId, financialYear);
            toast.success(`Form-16 issued for ${name}`);
            reload();
        } catch (err) {
            toast.error(await apiErrorMessage(err, 'Failed to issue Form-16'));
        } finally {
            setIssuingId(null);
        }
    };

    // Page-level gate first: no data UI before this.
    if (!canRead) return <AccessDenied />;

    const money = (value: number | string | null | undefined) => formatCurrency(Number(value) || 0);
    const preflightClean =
        preflight !== null &&
        preflight.companyMissing.length === 0 &&
        preflight.employees.every((employee) => employee.missing.length === 0);
    const preflightMissingEmployees = (preflight?.employees ?? []).filter(
        (employee) => employee.missing.length > 0
    );

    return (
        <div className="space-y-4">
            <PageHeader
                title="Form-16"
                subtitle="India TDS certificates from processed payroll"
                icon={FileText}
                actions={
                    <>
                        <button
                            type="button"
                            onClick={openPreflight}
                            disabled={!financialYear || indiaOnly || preflightLoading}
                            className="ent-button-secondary inline-flex items-center gap-1.5"
                        >
                            {preflightLoading ? (
                                <LoadingSpinner size="sm" />
                            ) : (
                                <Search size={14} aria-hidden="true" />
                            )}
                            Preflight
                        </button>
                        {canUpdate && (
                            <button
                                type="button"
                                onClick={handleGenerate}
                                disabled={!financialYear || indiaOnly || generating}
                                className="ent-button-primary inline-flex items-center gap-1.5"
                            >
                                {generating ? (
                                    <LoadingSpinner size="sm" />
                                ) : (
                                    <RefreshCw size={14} aria-hidden="true" />
                                )}
                                {generating ? 'Generating…' : 'Generate'}
                            </button>
                        )}
                    </>
                }
            />

            {/* FY selector */}
            <div className="ent-card p-3">
                <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
                    <div className="min-w-0 md:w-44">
                        <label htmlFor="form16-financial-year" className="ent-label">
                            Financial Year
                        </label>
                        <select
                            id="form16-financial-year"
                            className="ent-select"
                            value={financialYear}
                            onChange={(event) => {
                                setFinancialYear(event.target.value);
                                setPage(1);
                            }}
                            disabled={!financialYear}
                        >
                            {!financialYear && <option value="">Resolving…</option>}
                            {financialYearOptions.map((option) => (
                                <option key={option} value={option}>
                                    FY {option}
                                </option>
                            ))}
                        </select>
                    </div>
                    <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400 md:ml-auto">
                        Snapshots from payroll + approved declarations · issued statements are locked
                    </p>
                </div>
            </div>

            {/* List: 501 → India-only notice; other errors → ErrorState; empty → EmptyState */}
            {error ? (
                indiaOnly ? (
                    <IndiaOnlyNotice message={error.message} />
                ) : (
                    <ErrorState
                        title="Couldn't load Form-16 statements"
                        message={error.message}
                        onRetry={reload}
                    />
                )
            ) : !loading && statements.length === 0 ? (
                <EmptyState
                    icon={FileText}
                    title="No Form-16 statements yet"
                    description={`No statements were generated for FY ${financialYear}. Generate them from processed payroll - issued statements are locked.`}
                    action={
                        canUpdate ? (
                            <button
                                type="button"
                                onClick={handleGenerate}
                                disabled={generating || !financialYear}
                                className="ent-button-primary inline-flex items-center gap-1.5"
                            >
                                <RefreshCw size={14} aria-hidden="true" />
                                Generate
                            </button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <caption className="sr-only">Form-16 statements for FY {financialYear}</caption>
                            <thead>
                                <tr>
                                    <th scope="col" className="text-left">Employee</th>
                                    <th scope="col" className="text-left">PAN</th>
                                    <th scope="col" className="text-right">Gross</th>
                                    <th scope="col" className="text-right">TDS</th>
                                    <th scope="col" className="text-left">Status</th>
                                    <th scope="col" className="text-left">Certificate No</th>
                                    <th scope="col" className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {loading ? (
                                    <TableRowSkeleton columns={7} rows={5} />
                                ) : (
                                    statements.map((statement) => {
                                        const name = employeeName(statement);
                                        const busy =
                                            downloadingId === statement.id || issuingId === statement.id;
                                        return (
                                            <tr key={statement.id}>
                                                <td>
                                                    <span
                                                        className="block max-w-[220px] truncate text-[11px] font-bold text-slate-900"
                                                        title={name}
                                                    >
                                                        {name}
                                                    </span>
                                                    <span className="font-mono text-[9px] font-bold text-slate-500">
                                                        {statement.employee?.employeeId || '—'}
                                                    </span>
                                                </td>
                                                <td className="font-mono text-[10px] tabular-nums text-slate-600">
                                                    {statement.employee?.panNumber || (
                                                        <span className="italic text-slate-400">Not available</span>
                                                    )}
                                                </td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {money(statement.grossSalary)}
                                                </td>
                                                <td className="text-right font-mono tabular-nums">
                                                    {money(statement.totalTds)}
                                                </td>
                                                <td>
                                                    <Form16StatusBadge status={statement.status} />
                                                </td>
                                                <td className="font-mono text-[10px] tabular-nums text-slate-600">
                                                    {statement.certificateNo || (
                                                        <span className="text-slate-400">—</span>
                                                    )}
                                                </td>
                                                <td className="text-right">
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDownload(statement)}
                                                            disabled={busy}
                                                            className={`${iconButtonClass} hover:bg-slate-100 hover:text-slate-700`}
                                                            aria-label={`Download Form-16 PDF for ${name}`}
                                                        >
                                                            {downloadingId === statement.id ? (
                                                                <LoadingSpinner size="sm" />
                                                            ) : (
                                                                <Download size={14} aria-hidden="true" />
                                                            )}
                                                        </button>
                                                        {canUpdate && statement.status === 'generated' && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleIssue(statement)}
                                                                disabled={busy}
                                                                className={`${iconButtonClass} hover:bg-amber-50 hover:text-amber-600`}
                                                                aria-label={`Issue Form-16 for ${name}`}
                                                            >
                                                                {issuingId === statement.id ? (
                                                                    <LoadingSpinner size="sm" />
                                                                ) : (
                                                                    <Lock size={14} aria-hidden="true" />
                                                                )}
                                                            </button>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>

                    {loading ? (
                        <MobileCardSkeleton label="Loading Form-16 statements" rows={4} />
                    ) : (
                        <MobileCardList label={`Form-16 statements for FY ${financialYear}`}>
                            {statements.map((statement) => {
                                const name = employeeName(statement);
                                const busy =
                                    downloadingId === statement.id || issuingId === statement.id;
                                return (
                                    <MobileCard key={statement.id}>
                                        <MobileCardHeader
                                            primary={name}
                                            secondary={`${statement.employee?.employeeId || 'Employee'} · FY ${statement.financialYear}`}
                                            right={<Form16StatusBadge status={statement.status} />}
                                        />
                                        <MobileCardFields>
                                            <MobileCardField
                                                label="PAN"
                                                value={statement.employee?.panNumber || 'Not available'}
                                                mono
                                            />
                                            <MobileCardField
                                                label="Certificate No"
                                                value={statement.certificateNo || '—'}
                                                mono
                                                align="right"
                                            />
                                            <MobileCardField
                                                label="Gross"
                                                value={money(statement.grossSalary)}
                                                mono
                                                align="right"
                                            />
                                            <MobileCardField
                                                label="TDS"
                                                value={money(statement.totalTds)}
                                                mono
                                                align="right"
                                            />
                                        </MobileCardFields>
                                        <MobileCardActions label={`Actions for ${name}`}>
                                            <button
                                                type="button"
                                                onClick={() => handleDownload(statement)}
                                                disabled={busy}
                                                className={`${mobileActionClass} border-slate-200 text-slate-600`}
                                                aria-label={`Download Form-16 PDF for ${name}`}
                                            >
                                                Download
                                            </button>
                                            {canUpdate && statement.status === 'generated' && (
                                                <button
                                                    type="button"
                                                    onClick={() => handleIssue(statement)}
                                                    disabled={busy}
                                                    className={`${mobileActionClass} border-amber-200 text-amber-700`}
                                                    aria-label={`Issue Form-16 for ${name}`}
                                                >
                                                    Issue
                                                </button>
                                            )}
                                        </MobileCardActions>
                                    </MobileCard>
                                );
                            })}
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

            {/* Preflight dialog: missing company/employee data before generating */}
            <Dialog
                isOpen={preflightOpen}
                onClose={() => setPreflightOpen(false)}
                title="Form-16 Preflight"
                maxWidth="2xl"
            >
                <div className="space-y-6">
                    {preflightLoading ? (
                        <div className="flex flex-col items-center justify-center py-10">
                            <LoadingSpinner size="lg" className="text-primary-600 mb-3" />
                            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">
                                Checking Form-16 data…
                            </p>
                        </div>
                    ) : preflightError ? (
                        <ErrorState
                            title="Preflight check failed"
                            message={preflightError}
                            onRetry={loadPreflight}
                        />
                    ) : !preflight ? (
                        <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest text-center py-8">
                            No results.
                        </p>
                    ) : (
                        <section className="space-y-4" aria-label="form16 preflight">
                            <div className="flex items-center justify-between gap-3 border-b border-gray-100 pb-2">
                                <h4 className="text-[11px] font-black uppercase tracking-widest text-gray-900">
                                    FORM 16
                                    <span className="text-gray-400"> · {preflight.country}</span>
                                    <span className="text-gray-400"> · FY {financialYear}</span>
                                </h4>
                                <span
                                    className={`ent-badge ${preflightClean ? 'ent-badge-success' : 'ent-badge-warning'}`}
                                >
                                    {preflightClean ? 'Ready' : 'Missing data'}
                                </span>
                            </div>

                            {preflightClean ? (
                                <div className="flex items-center gap-2 text-[10px] font-bold text-emerald-700 uppercase tracking-widest">
                                    <CheckCircle size={14} aria-hidden="true" /> All required fields present
                                </div>
                            ) : (
                                <>
                                    {preflight.companyMissing.length > 0 && (
                                        <div>
                                            <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-2">
                                                Company fields missing
                                            </p>
                                            <div className="flex flex-wrap gap-1.5">
                                                {preflight.companyMissing.map((field) => (
                                                    <span key={field} className="ent-badge ent-badge-danger">
                                                        {field}
                                                    </span>
                                                ))}
                                            </div>
                                        </div>
                                    )}

                                    {preflightMissingEmployees.length > 0 && (
                                        <div>
                                            <p className="text-[9px] font-black text-gray-400 uppercase tracking-widest mb-2">
                                                {preflightMissingEmployees.length} of{' '}
                                                {preflight.employees.length} active employees need
                                                attention
                                            </p>
                                            <div className="ent-table-container rounded-md border border-gray-200">
                                                <table className="ent-table w-full">
                                                    <caption className="sr-only">
                                                        Employees with missing Form-16 data
                                                    </caption>
                                                    <thead>
                                                        <tr>
                                                            <th scope="col">Employee</th>
                                                            <th scope="col">Missing fields</th>
                                                        </tr>
                                                    </thead>
                                                    <tbody>
                                                        {preflightMissingEmployees.map((employee) => (
                                                            <tr key={employee.id}>
                                                                <td className="text-[11px] font-black">
                                                                    {employee.name}
                                                                </td>
                                                                <td>
                                                                    <div className="flex flex-wrap gap-1.5">
                                                                        {employee.missing.map((field) => (
                                                                            <span
                                                                                key={field}
                                                                                className="ent-badge ent-badge-danger"
                                                                            >
                                                                                {field}
                                                                            </span>
                                                                        ))}
                                                                    </div>
                                                                </td>
                                                            </tr>
                                                        ))}
                                                    </tbody>
                                                </table>
                                            </div>
                                        </div>
                                    )}

                                    <p className="text-[9px] font-bold text-gray-500 uppercase tracking-tight">
                                        Missing PAN/TAN or an approved declaration does not block
                                        generation (they are recorded as warnings); employees without
                                        payroll in the FY are skipped.
                                    </p>
                                </>
                            )}
                        </section>
                    )}

                    <div className="flex justify-end gap-2 border-t border-gray-100 pt-4">
                        <button
                            type="button"
                            onClick={loadPreflight}
                            disabled={preflightLoading || !financialYear}
                            className="inline-flex items-center gap-2 rounded-md bg-primary-700 px-4 py-2 text-[9px] font-black uppercase tracking-widest text-white transition-colors hover:bg-primary-800 disabled:opacity-50"
                        >
                            {preflightLoading ? <LoadingSpinner size="sm" /> : <Search size={12} aria-hidden="true" />}
                            Recheck
                        </button>
                        <button
                            type="button"
                            onClick={() => setPreflightOpen(false)}
                            className="rounded-md border border-gray-200 px-4 py-2 text-[9px] font-black uppercase tracking-widest text-gray-600 transition-colors hover:bg-gray-50"
                        >
                            Close
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
