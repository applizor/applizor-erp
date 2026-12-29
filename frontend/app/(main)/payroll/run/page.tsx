'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Clock, FileText, CheckCircle, Activity, LayoutGrid, DollarSign, Download, ShieldCheck, Search } from 'lucide-react';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import { CompliancePreflightResult, payrollApi } from '@/lib/api/payroll';
import { PermissionGuard } from '@/components/PermissionGuard';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { useCurrency } from '@/context/CurrencyContext';
import { getCountryCode } from '@/lib/country';
import { FiscalYearInfo, getDefaultPayrollPeriod, getFiscalYearForPeriod } from '@/lib/fiscal-year';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';

export default function RunPayrollPage() {
    const toast = useToast();
    const router = useRouter();
    const { can, user } = usePermission();
    const { formatCurrency } = useCurrency();

    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const [year, setYear] = useState(new Date().getFullYear());
    const [fiscalYear, setFiscalYear] = useState<FiscalYearInfo>(() => {
        const period = getDefaultPayrollPeriod();
        return getFiscalYearForPeriod(period.year, period.month);
    });
    const [loading, setLoading] = useState(false);
    const [posting, setPosting] = useState(false);
    const [result, setResult] = useState<any>(null);
    const [countryCode, setCountryCode] = useState('IN');
    const [exporting, setExporting] = useState<'epfo' | 'esic' | null>(null);

    // Compliance preflight dialog (missing statutory fields before export)
    const [preflightOpen, setPreflightOpen] = useState(false);
    const [preflightLoading, setPreflightLoading] = useState(false);
    const [preflightResults, setPreflightResults] = useState<CompliancePreflightResult[]>([]);

    useEffect(() => {
        const loadCompanyContext = async () => {
            try {
                // GET /company country is a name ("India") + countryId; resolve the
                // code through the countries list like settings/company does.
                const [companyRes, countriesRes] = await Promise.all([
                    api.get('/company'),
                    api.get('/platform/countries'),
                ]);
                const company = companyRes.data?.company;
                const countries = (countriesRes.data || []) as Array<{ id: string; code: string }>;
                setCountryCode(getCountryCode(company, countries));

                // Pay period defaults to the current calendar month/year; the FY
                // label is resolved month-granular exactly like the backend.
                const period = getDefaultPayrollPeriod();
                setMonth(period.month);
                setYear(period.year);
                setFiscalYear(getFiscalYearForPeriod(
                    period.year,
                    period.month,
                    company?.fiscalYearStartMonth,
                    company?.fiscalYearStartDay
                ));
            } catch (error) {
                console.error('Failed to load company context:', error);
            }
        };
        loadCompanyContext();
    }, []);

    const isIndia = countryCode === 'IN';

    const fetchPreflight = async (types: Array<'epfo' | 'esic'>) =>
        Promise.all(types.map((type) => payrollApi.preflightCompliance(type, month, year)));

    const preflightHasIssues = (result: CompliancePreflightResult) =>
        result.companyMissing.length > 0 || result.employees.some((emp) => emp.missing.length > 0);

    const hasPreflightIssues = (results: CompliancePreflightResult[]) => results.some(preflightHasIssues);

    const handlePreflightCheck = async () => {
        try {
            setPreflightLoading(true);
            setPreflightResults([]);
            setPreflightOpen(true);
            const results = await fetchPreflight(['epfo', 'esic']);
            setPreflightResults(results);
        } catch (error) {
            console.error(error);
            toast.error('Preflight check failed');
            setPreflightOpen(false);
        } finally {
            setPreflightLoading(false);
        }
    };

    const handleComplianceExport = async (type: 'epfo' | 'esic') => {
        try {
            setExporting(type);
            // Preflight first: never export a file with missing statutory data.
            const results = await fetchPreflight([type]);
            if (hasPreflightIssues(results)) {
                setPreflightResults(results);
                setPreflightOpen(true);
                return;
            }
            const blob = await payrollApi.exportCompliance(month, year, type);
            const url = window.URL.createObjectURL(new Blob([blob]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', type === 'epfo' ? `EPF_ECR_${month}_${year}.txt` : `ESI_Return_${month}_${year}.csv`);
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            toast.success(`${type === 'epfo' ? 'EPFO ECR' : 'ESIC Return'} exported`);
        } catch (error) {
            console.error(error);
            toast.error(`${type === 'epfo' ? 'EPFO' : 'ESIC'} export failed`);
        } finally {
            setExporting(null);
        }
    };

    if (user && !can('Payroll', 'create')) {
        return <AccessDenied />;
    }

    const handleProcess = async () => {
        try {
            setLoading(true);
            const data = await payrollApi.process({ month, year });
            setResult(data);
            toast.success(`Payroll processed for ${data.payrolls.length} employees`);
        } catch (error: any) {
            console.error(error);
            toast.error(error.response?.data?.error || 'Payroll run failed');
        } finally {
            setLoading(false);
        }
    };

    const handlePostToAccounting = async () => {
        try {
            setPosting(true);
            await payrollApi.postToAccounting({ month, year });
            setResult((prev: any) => (prev ? { ...prev, isPosted: true } : prev));
            toast.success('Journal entries posted to accounting');
        } catch (error: any) {
            console.error(error);
            toast.error(error.response?.data?.error || 'Accounting sync failed');
        } finally {
            setPosting(false);
        }
    };

    return (
        <div className="space-y-5">
            <PageHeader
                title="Run payroll"
                subtitle="Calculate monthly salaries, statutory deductions, and post to accounting"
                icon={DollarSign}
                actions={
                    <span className="ent-badge ent-badge-info tabular-nums">
                        <Activity size={12} aria-hidden="true" />
                        Calculated: {result?.payrolls.length || 0} employees
                    </span>
                }
            />

            <div className="ent-card ent-hero-tint p-6">
                <div className="flex items-start gap-3.5 mb-6">
                    <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0" aria-hidden="true">
                        <Clock size={16} />
                    </div>
                    <div>
                        <h2 className="text-[14px] font-semibold text-[#0f172a]">Batch parameters</h2>
                        <p className="text-[12.5px] text-[#64748b] mt-0.5 leading-relaxed max-w-2xl">
                            Run payroll calculations for the selected period using active salary structures, attendance LOP, and approved adjustments.
                        </p>
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                    <div className="ent-form-group">
                        <CustomSelect
                            label="Pay period (month)"
                            options={Array.from({ length: 12 }, (_, i) => ({
                                label: formatDateTime(new Date(0, i), { month: 'long' }),
                                value: String(i + 1)
                            }))}
                            value={String(month)}
                            onChange={(val) => setMonth(Number(val))}
                            searchable={false}
                            className="w-full"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="run-payroll-year" className="ent-label">Pay period (year)</label>
                        <input
                            id="run-payroll-year"
                            type="number"
                            value={year}
                            onChange={(e) => setYear(Number(e.target.value))}
                            className="ent-input w-full h-9 tabular-nums"
                            aria-describedby="payroll-fiscal-year"
                        />
                        <p id="payroll-fiscal-year" className="text-[11.5px] font-medium text-[#1d4ed8] mt-1">
                            {fiscalYear.displayLabel}
                        </p>
                    </div>

                    <div className="md:col-span-2 md:pb-5">
                        <PermissionGuard module="Payroll" action="create">
                            <button
                                type="button"
                                onClick={handleProcess}
                                disabled={loading}
                                className="btn-primary w-full h-10 gap-2.5 whitespace-nowrap"
                            >
                                {loading ? (
                                    <>
                                        <LoadingSpinner size="sm" />
                                        <span>Processing payroll…</span>
                                    </>
                                ) : (
                                    <>
                                        <FileText size={15} aria-hidden="true" />
                                        <span>Run payroll</span>
                                    </>
                                )}
                            </button>
                        </PermissionGuard>
                    </div>
                </div>

                {/* MC-5: country-aware compliance exports (IN: EPFO/ESIC; others Phase later) */}
                <div className="mt-5 pt-5 border-t border-slate-900/[0.06] flex flex-wrap items-center gap-2.5">
                    <span className="text-[12px] font-medium text-[#64748b] flex items-center gap-1.5 mr-1">
                        <ShieldCheck size={14} className="text-[#1d4ed8]" aria-hidden="true" />
                        Compliance exports
                    </span>
                    <button
                        type="button"
                        onClick={handlePreflightCheck}
                        disabled={!isIndia || preflightLoading}
                        title={isIndia ? `Check missing statutory data for ${month}/${year}` : 'Phase later'}
                        className="btn-secondary h-8 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
                    >
                        {preflightLoading ? <LoadingSpinner size="sm" /> : <Search size={13} aria-hidden="true" />}
                        Preflight check
                    </button>
                    {(['epfo', 'esic'] as const).map((type) => (
                        <span key={type} title={isIndia ? `Download ${type === 'epfo' ? 'EPFO ECR' : 'ESIC Return'} for ${month}/${year}` : 'Phase later'}>
                            <button
                                type="button"
                                onClick={() => handleComplianceExport(type)}
                                disabled={!isIndia || exporting !== null}
                                className="btn-secondary h-8 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
                            >
                                {exporting === type ? <LoadingSpinner size="sm" /> : <Download size={13} aria-hidden="true" />}
                                {type === 'epfo' ? 'EPFO ECR' : 'ESIC Return'}
                            </button>
                        </span>
                    ))}
                    {!isIndia && (
                        <span className="ent-badge ent-badge-neutral">
                            {countryCode} statutory exports: Phase later
                        </span>
                    )}
                </div>
            </div>

            {result && (
                <div className="animate-in fade-in slide-in-from-bottom-5 duration-500">
                    <div className="ent-card overflow-hidden">
                        <div className="px-5 py-4 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-center gap-3">
                            <h3 className="text-[13.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <Activity size={15} className="text-[#1d4ed8]" aria-hidden="true" />
                                Payroll summary · {result.payrolls.length} employees
                            </h3>
                            <div className="flex flex-wrap items-center gap-2.5">
                                <PermissionGuard module="Payroll" action="create">
                                    {result.isPosted ? (
                                        <span className="ent-badge ent-badge-success">
                                            <CheckCircle size={13} aria-hidden="true" />
                                            Posted to accounts
                                        </span>
                                    ) : (
                                        <button
                                            type="button"
                                            onClick={handlePostToAccounting}
                                            disabled={posting || result.payrolls.length === 0}
                                            className="btn-primary h-8 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
                                        >
                                            {posting ? <LoadingSpinner size="sm" /> : <LayoutGrid size={13} aria-hidden="true" />}
                                            Post to accounts
                                        </button>
                                    )}
                                </PermissionGuard>
                                <span className="ent-badge ent-badge-success">
                                    <CheckCircle size={13} aria-hidden="true" />
                                    Calculated
                                </span>
                            </div>
                        </div>

                        <div className="overflow-x-auto">
                            <table className="ent-table">
                                <thead>
                                    <tr>
                                        <th className="text-left">Employee</th>
                                        <th className="text-center">LOP days</th>
                                        <th className="text-left">Gross salary</th>
                                        <th className="text-left">Deductions</th>
                                        <th className="text-left">Net pay</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {result.payrolls.map((payroll: any) => (
                                        <tr key={payroll.id}>
                                            <td>
                                                <div className="flex items-center gap-3">
                                                    <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center font-semibold text-[11px] text-white shrink-0">
                                                        {payroll.employee?.firstName ? payroll.employee.firstName[0] : 'E'}
                                                    </div>
                                                    <div>
                                                        <div className="text-[13px] font-medium text-[#0f172a] leading-tight">
                                                            {payroll.employee ? `${payroll.employee.firstName} ${payroll.employee.lastName}` : `EMP-${payroll.employeeId.slice(0, 8).toUpperCase()}`}
                                                        </div>
                                                        <div className="text-[11.5px] text-[#64748b] mt-0.5 font-mono">
                                                            {payroll.employee?.employeeId || `ID: ${payroll.id.slice(-6).toUpperCase()}`}
                                                        </div>
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="text-center">
                                                <span className={`ent-badge tabular-nums ${payroll.absentDays > 0 ? 'ent-badge-danger' : 'ent-badge-neutral'}`}>
                                                    {payroll.absentDays || 0}
                                                </span>
                                            </td>
                                            <td className="text-[13px] font-semibold text-[#0f172a] font-mono tabular-nums">
                                                {formatCurrency(Number(payroll.grossSalary))}
                                            </td>
                                            <td>
                                                <span className="ent-badge ent-badge-danger font-mono tabular-nums">
                                                    -{formatCurrency(Number(payroll.deductions))}
                                                </span>
                                            </td>
                                            <td className="text-[13.5px] font-semibold text-[#15803d] font-mono tabular-nums">
                                                {formatCurrency(Number(payroll.netSalary))}
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}
            {/* Compliance preflight: missing statutory fields before an export */}
            <Dialog
                isOpen={preflightOpen}
                onClose={() => setPreflightOpen(false)}
                title="Compliance preflight"
                maxWidth="2xl"
            >
                <div className="space-y-5">
                    {preflightLoading ? (
                        <div className="flex flex-col items-center justify-center py-10">
                            <LoadingSpinner size="lg" className="mb-3" />
                            <p className="text-[12.5px] font-medium text-[#64748b]">Checking statutory data…</p>
                        </div>
                    ) : preflightResults.length === 0 ? (
                        <p className="text-[12.5px] text-[#64748b] text-center py-8">No results.</p>
                    ) : (
                        preflightResults.map((preflight) => {
                            const missingEmployees = preflight.employees.filter((emp) => emp.missing.length > 0);
                            const clean = !preflightHasIssues(preflight);
                            return (
                                <section key={preflight.exporterType} className="space-y-3.5" aria-label={`${preflight.exporterType} preflight`}>
                                    <div className="flex items-center justify-between gap-3 border-b border-slate-900/[0.06] pb-2.5">
                                        <h4 className="text-[13px] font-semibold text-[#0f172a]">
                                            {(preflight.exporterType || 'export').toUpperCase()}
                                            <span className="text-[#64748b] font-normal"> · {preflight.country}</span>
                                        </h4>
                                        <span className={`ent-badge ${clean ? 'ent-badge-success' : 'ent-badge-warning'}`}>
                                            {clean ? 'Ready' : 'Missing data'}
                                        </span>
                                    </div>

                                    {clean ? (
                                        <div className="flex items-center gap-2 text-[12.5px] font-medium text-[#15803d]">
                                            <CheckCircle size={15} aria-hidden="true" /> All required fields present
                                        </div>
                                    ) : (
                                        <>
                                            {preflight.companyMissing.length > 0 && (
                                                <div>
                                                    <p className="text-[12px] font-medium text-[#64748b] mb-2">Company fields missing</p>
                                                    <div className="flex flex-wrap gap-1.5">
                                                        {preflight.companyMissing.map((field) => (
                                                            <span key={field} className="ent-badge ent-badge-danger">{field}</span>
                                                        ))}
                                                    </div>
                                                </div>
                                            )}
                                            {missingEmployees.length > 0 && (
                                                <div className="ent-card overflow-hidden">
                                                    <div className="overflow-x-auto">
                                                        <table className="ent-table w-full">
                                                            <thead>
                                                                <tr>
                                                                    <th className="text-left">Employee</th>
                                                                    <th className="text-left">Missing fields</th>
                                                                </tr>
                                                            </thead>
                                                            <tbody>
                                                                {missingEmployees.map((emp) => (
                                                                    <tr key={emp.id}>
                                                                        <td className="font-medium text-[13px]">{emp.name}</td>
                                                                        <td>
                                                                            <div className="flex flex-wrap gap-1.5">
                                                                                {emp.missing.map((field) => (
                                                                                    <span key={field} className="ent-badge ent-badge-danger">{field}</span>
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
                                            <p className="text-[12px] text-[#64748b]">
                                                Fix company registrations in Settings → Company and employee identifiers in HRMS → Employees, then retry.
                                            </p>
                                        </>
                                    )}
                                </section>
                            );
                        })
                    )}

                    <div className="flex justify-end gap-2 border-t border-slate-900/[0.06] pt-4">
                        <button
                            type="button"
                            onClick={handlePreflightCheck}
                            disabled={preflightLoading || !isIndia}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            {preflightLoading ? <LoadingSpinner size="sm" /> : <Search size={13} aria-hidden="true" />}
                            Recheck
                        </button>
                        <button
                            type="button"
                            onClick={() => setPreflightOpen(false)}
                            className="btn-secondary whitespace-nowrap"
                        >
                            Close
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
