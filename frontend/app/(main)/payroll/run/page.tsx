'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Clock, FileText, CheckCircle, Activity, Briefcase, ChevronRight, LayoutGrid, DollarSign, Download, ShieldCheck } from 'lucide-react';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';
import { payrollApi } from '@/lib/api/payroll';
import { PermissionGuard } from '@/components/PermissionGuard';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useCurrency } from '@/context/CurrencyContext';
import { getCountryCode } from '@/lib/country';
import api from '@/lib/api';
import { formatDateTime } from '@/lib/format';

export default function RunPayrollPage() {
    const toast = useToast();
    const router = useRouter();
    const { can, user } = usePermission();
    const { formatCurrency } = useCurrency();

    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const [year, setYear] = useState(new Date().getFullYear());
    const [loading, setLoading] = useState(false);
    const [posting, setPosting] = useState(false);
    const [result, setResult] = useState<any>(null);
    const [countryCode, setCountryCode] = useState('IN');
    const [exporting, setExporting] = useState<'epfo' | 'esic' | null>(null);

    useEffect(() => {
        const loadCountry = async () => {
            try {
                // GET /company country is a name ("India") + countryId; resolve the
                // code through the countries list like settings/company does.
                const [companyRes, countriesRes] = await Promise.all([
                    api.get('/company'),
                    api.get('/platform/countries'),
                ]);
                const countries = (countriesRes.data || []) as Array<{ id: string; code: string }>;
                setCountryCode(getCountryCode(companyRes.data?.company, countries));
            } catch (error) {
                console.error('Failed to load company country:', error);
            }
        };
        loadCountry();
    }, []);

    const isIndia = countryCode === 'IN';

    const handleComplianceExport = async (type: 'epfo' | 'esic') => {
        try {
            setExporting(type);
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
            toast.success(`Batch processed: ${data.payrolls.length} entities synchronized`);
        } catch (error: any) {
            console.error(error);
            toast.error(error.response?.data?.error || 'Batch initialization failed');
        } finally {
            setLoading(false);
        }
    };

    const handlePostToAccounting = async () => {
        try {
            setPosting(true);
            await payrollApi.postToAccounting({ month, year });
            setResult((prev: any) => (prev ? { ...prev, isPosted: true } : prev));
            toast.success('Governance synchronized: Journal entries posted to Ledger');
        } catch (error: any) {
            console.error(error);
            toast.error(error.response?.data?.error || 'Accounting synchronization failed');
        } finally {
            setPosting(false);
        }
    };

    return (
        <div className="space-y-6">
            {/* Page Header (Compact) */}
            <div className="flex justify-between items-center bg-slate-50/50 p-4 rounded-md border border-slate-100">
                <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-primary-900 rounded-md flex items-center justify-center shadow-md">
                        <DollarSign size={16} className="text-white" />
                    </div>
                    <div>
                        <h2 className="text-sm font-black text-gray-900 uppercase tracking-tight">Payroll Engine</h2>
                        <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest leading-none">Automated Batch Computation Cycle</p>
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-white border border-slate-200 rounded-md text-[9px] font-black uppercase tracking-widest text-slate-400">
                        <Activity size={12} className="text-primary-600" />
                        <span>Calculated: {result?.payrolls.length || 0} Entities</span>
                    </div>
                </div>
            </div>

            <div className="mx-2 mb-8">
                <div className="ent-card p-6 border-primary-100/50 bg-gradient-to-br from-white to-gray-50/50">
                    <div className="flex items-start gap-4 mb-6">
                        <div className="p-2.5 rounded-md bg-primary-900 text-white">
                            <Clock size={16} />
                        </div>
                        <div>
                            <h3 className="text-[10px] font-black text-gray-900 uppercase tracking-widest mb-1">Batch Parameters</h3>
                            <p className="text-[10px] text-gray-500 font-bold leading-relaxed max-w-2xl italic">
                                Initialize global remuneration synchronization for the specified fiscal period. Operations involve
                                net valuation logic based on active structures, attendance-based LOP, and authorized variances.
                            </p>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-4 gap-5 items-end">
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black text-primary-600 mb-1.5 uppercase tracking-widest">Pay Period (Month)</label>
                            <CustomSelect
                                options={Array.from({ length: 12 }, (_, i) => ({
                                    label: formatDateTime(new Date(0, i), { month: 'long' }).toUpperCase(),
                                    value: String(i + 1)
                                }))}
                                value={String(month)}
                                onChange={(val) => setMonth(Number(val))}
                                className="w-full"
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="text-[9px] font-black text-primary-600 mb-1.5 uppercase tracking-widest">Pay Period (Year)</label>
                            <input
                                type="number"
                                value={year}
                                onChange={(e) => setYear(Number(e.target.value))}
                                className="ent-input w-full p-2.5 text-[11px] font-black tracking-widest"
                            />
                        </div>

                        <div className="md:col-span-2">
                            <PermissionGuard module="Payroll" action="create">
                                <button
                                    onClick={handleProcess}
                                    disabled={loading}
                                    className="w-full h-[41px] bg-primary-900 text-white rounded-md font-black text-[11px] uppercase tracking-widest hover:bg-black transition-all flex items-center justify-center gap-3 shadow-xl shadow-primary-900/10 active:scale-95 disabled:opacity-50"
                                >
                                    {loading ? (
                                        <>
                                            <LoadingSpinner size="sm" />
                                            <span>Processing Batch...</span>
                                        </>
                                    ) : (
                                        <>
                                            <FileText size={16} />
                                            <span>Initialize Batch Protocol</span>
                                        </>
                                    )}
                                </button>
                            </PermissionGuard>
                        </div>
                    </div>

                    {/* MC-5: country-aware compliance exports (IN: EPFO/ESIC; others Phase later) */}
                    <div className="mt-5 pt-5 border-t border-gray-100 flex flex-wrap items-center gap-3">
                        <span className="text-[9px] font-black text-gray-400 uppercase tracking-widest flex items-center gap-1.5">
                            <ShieldCheck size={12} className="text-primary-600" />
                            Compliance Exports
                        </span>
                        {(['epfo', 'esic'] as const).map((type) => (
                            <span key={type} title={isIndia ? `Download ${type === 'epfo' ? 'EPFO ECR' : 'ESIC Return'} for ${month}/${year}` : 'Phase later'}>
                                <button
                                    type="button"
                                    onClick={() => handleComplianceExport(type)}
                                    disabled={!isIndia || exporting !== null}
                                    className={`inline-flex items-center gap-2 px-3 py-2 rounded-md text-[9px] font-black uppercase tracking-widest border transition-all ${
                                        isIndia
                                            ? 'bg-white border-primary-200 text-primary-700 hover:bg-primary-50 active:scale-95'
                                            : 'bg-slate-50 border-slate-200 text-slate-400 cursor-not-allowed'
                                    } disabled:opacity-60`}
                                >
                                    {exporting === type ? <LoadingSpinner size="sm" /> : <Download size={12} />}
                                    {type === 'epfo' ? 'EPFO ECR' : 'ESIC Return'}
                                </button>
                            </span>
                        ))}
                        {!isIndia && (
                            <span className="text-[9px] font-bold text-gray-400 uppercase tracking-widest">
                                {countryCode} statutory exports: Phase later
                            </span>
                        )}
                    </div>
                </div>
            </div>

            {result && (
                <div className="mx-2 animate-in fade-in slide-in-from-bottom-5 duration-500">
                    <div className="ent-card overflow-hidden">
                        <div className="px-5 py-4 border-b border-gray-100 bg-gray-50/50 flex justify-between items-center">
                            <h3 className="text-[10px] font-black text-gray-400 uppercase tracking-[0.2em] flex items-center gap-2">
                                <Activity size={12} className="text-primary-600" />
                                Execution Summary: {result.payrolls.length} Recognized Entities
                            </h3>
                            <div className="flex items-center gap-3">
                                <PermissionGuard module="Payroll" action="create">
                                    {result.isPosted ? (
                                        <span className="px-3 py-1 bg-emerald-100 text-emerald-800 text-[9px] font-black uppercase tracking-widest rounded-md border border-emerald-200 flex items-center gap-1.5 shadow-sm">
                                            <CheckCircle size={14} />
                                            Posted to Accounts
                                        </span>
                                    ) : (
                                        <button
                                            onClick={handlePostToAccounting}
                                            disabled={posting || result.payrolls.length === 0}
                                            className="btn-primary py-1 px-3 bg-emerald-600 hover:bg-emerald-700 shadow-emerald-900/10 text-[9px]"
                                        >
                                            {posting ? <LoadingSpinner size="sm" /> : <LayoutGrid size={12} className="mr-2 inline" />}
                                            Post to Accounts
                                        </button>
                                    )}
                                </PermissionGuard>
                                <span className="text-[9px] font-black text-emerald-700 bg-emerald-50 px-3 py-1 rounded-md border border-emerald-100 flex items-center gap-2 uppercase tracking-widest">
                                    <CheckCircle size={14} />
                                    Protocol Verified
                                </span>
                            </div>
                        </div>

                        <div className="ent-table-container">
                            <table className="ent-table">
                                <thead>
                                    <tr>
                                        <th>Resource Entity</th>
                                        <th className="text-center">LOP Days</th>
                                        <th>Gross Asset Value</th>
                                        <th>Statutory Deductions</th>
                                        <th>Net Remuneration</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {result.payrolls.map((payroll: any) => (
                                        <tr key={payroll.id}>
                                            <td className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-md bg-gray-100 flex items-center justify-center font-black text-[10px] text-gray-500 border border-gray-200 uppercase">
                                                    {payroll.employee?.firstName ? payroll.employee.firstName[0] : 'EMP'}
                                                </div>
                                                <div>
                                                    <div className="text-[11px] font-black text-gray-900 uppercase">
                                                        {payroll.employee ? `${payroll.employee.firstName} ${payroll.employee.lastName}` : `EMP-${payroll.employeeId.slice(0, 8).toUpperCase()}`}
                                                    </div>
                                                    <div className="text-[8px] font-bold text-gray-400 uppercase tracking-tighter">
                                                        {payroll.employee?.employeeId || `System ID: ${payroll.id.slice(-6).toUpperCase()}`}
                                                    </div>
                                                </div>
                                            </td>
                                            <td className="text-center">
                                                <div className={`text-[11px] font-black ${payroll.absentDays > 0 ? 'text-rose-600 bg-rose-50' : 'text-gray-400 bg-gray-50'} px-2 py-0.5 rounded-md inline-block border border-transparent`}>
                                                    {payroll.absentDays || 0}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[11px] font-black text-gray-900">
                                                    {formatCurrency(Number(payroll.grossSalary))}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[10px] font-black text-rose-500 bg-rose-50 px-2 py-0.5 rounded-md border border-rose-100 inline-block uppercase">
                                                    -{formatCurrency(Number(payroll.deductions))}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[12px] font-black text-primary-600 tracking-tight">
                                                    {formatCurrency(Number(payroll.netSalary))}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
