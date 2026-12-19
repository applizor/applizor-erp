'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { payrollApi, Payroll } from '@/lib/api/payroll';
import Link from 'next/link';
import { useCurrency } from '@/context/CurrencyContext';
import { FileText, Activity, ChevronRight, LayoutGrid, Search, Filter, Download, CheckCircle, Plus, Mail } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { useTheme } from '@/context/ThemeContext';
import { formatDateTime } from '@/lib/format';
import { ExportButton } from '@/components/import-export/ExportButton';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';

export default function PayslipsPage() {
    const toast = useToast();
    const queryClient = useQueryClient();
    const { formatCurrency } = useCurrency();
    const { theme } = useTheme();
    const isGlass = theme !== 'default';
    const [month, setMonth] = useState(new Date().getMonth() + 1);
    const [year, setYear] = useState(new Date().getFullYear());
    const [search, setSearch] = useState('');
    const { can, user } = usePermission();
    const canReadPayroll = can('Payroll', 'read');

    const {
        data: payrollsData,
        isPending,
        isError,
    } = useQuery({
        queryKey: ['payroll', 'payslips', { month, year }],
        queryFn: () => payrollApi.getList(month, year),
    });

    useEffect(() => {
        if (isError) toast.error('Ledger sync failed');
    }, [isError, toast]);

    const payrolls: Payroll[] = payrollsData || [];
    const loading = isPending;

    const approveMutation = useMutation({
        mutationFn: (id: string) => payrollApi.approve(id),
        onSuccess: () => {
            toast.success('Remuneration validated and committed');
            queryClient.invalidateQueries({ queryKey: ['payroll', 'payslips'] });
        },
        onError: (error) => {
            console.error(error);
            toast.error('Validation protocol failed');
        },
    });

    const handleApprove = (id: string) => {
        approveMutation.mutate(id);
    };

    const handleDownload = async (id: string) => {
        try {
            const response = await payrollApi.downloadPayslip(id);
            const url = window.URL.createObjectURL(new Blob([response]));
            const link = document.createElement('a');
            link.href = url;
            link.setAttribute('download', `REMUNERATION_MANIFEST_${id}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch (error) {
            console.error(error);
            toast.error('Manifest download failed');
        }
    };

    const handleEmail = async (id: string, name: string) => {
        try {
            await payrollApi.emailPayslip(id);
            toast.success(`Payslip emailed to ${name}`);
        } catch (error) {
            console.error(error);
            toast.error('Email transmission failed');
        }
    };

    const filteredPayrolls = payrolls.filter(p =>
        !search ||
        `${p.employee.firstName} ${p.employee.lastName} ${p.employee.employeeId}`
            .toUpperCase().includes(search.toUpperCase())
    );

    if (user && !canReadPayroll) return <AccessDenied />;

    return (
        <div className="space-y-6">
            {/* Page Header (Compact) */}
            <div className={`flex justify-between items-center bg-slate-50/50 p-4 rounded-md border border-slate-100${isGlass ? ' glass-card' : ''}`}>
                <div className="flex items-center gap-3">
                    <div className="w-8 h-8 bg-primary-900 rounded-md flex items-center justify-center shadow-md">
                        <FileText size={16} className="text-white" />
                    </div>
                    <div>
                        <h2 className="text-sm font-black text-gray-900 uppercase tracking-tight">Remuneration Ledger</h2>
                        <p className="text-[9px] text-gray-400 font-bold uppercase tracking-widest leading-none">Historical Disbursement Registry</p>
                    </div>
                </div>

                <div className="flex items-center gap-3">
                    <div className="hidden sm:flex items-center gap-2 px-3 py-1 bg-white border border-slate-200 rounded-md text-[9px] font-black uppercase tracking-widest text-slate-400">
                        <Activity size={12} className="text-primary-600" />
                        <span>Records: {payrolls.length} Entries</span>
                    </div>
                    {canReadPayroll && (
                        <ExportButton
                            label="Export Register"
                            filename={`payroll-register_${year}-${String(month).padStart(2, '0')}.csv`}
                            request={() => payrollApi.downloadRegisterCsv(month, year)}
                        />
                    )}
                    <Link href="/payroll/run">
                        <button className="btn-primary py-2 px-4 shadow-lg shadow-primary-900/10 active:scale-95">
                            <Plus size={14} className="mr-2" /> Initialize Batch
                        </button>
                    </Link>
                </div>
            </div>

            <div className="mx-2 mb-6">
                <div className="ent-card p-4 border-primary-100/50">
                    <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                        <div className="ent-form-group mb-0">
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
                        <div className="ent-form-group mb-0">
                            <label className="text-[9px] font-black text-primary-600 mb-1.5 uppercase tracking-widest">Pay Period (Year)</label>
                            <input
                                type="number"
                                value={year}
                                onChange={(e) => setYear(Number(e.target.value))}
                                className="ent-input w-full p-2.5 text-[11px] font-black tracking-widest"
                            />
                        </div>
                        <div className="md:col-span-2">
                            <div className="relative">
                                <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" size={14} />
                                <input
                                                                    type="text"
                                                                    placeholder="FILTER BY RESOURCE ID OR NAME..."
                                                                    className="ent-input w-full py-2.5 pl-9 pr-3 text-[10px] font-black uppercase tracking-widest"
                                                                    value={search}
                                                                    onChange={(e) => setSearch(e.target.value)}
                                                                />
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <div className="mx-2">
                <div className="ent-card overflow-hidden">
                    {loading ? (
                        <div className="p-20 flex flex-col items-center justify-center animate-pulse">
                            <LoadingSpinner size="lg" />
                            <p className="mt-4 text-[10px] font-black text-gray-400 uppercase tracking-widest">Synchronizing Ledger Intelligence...</p>
                        </div>
                    ) : payrolls.length === 0 ? (
                        <div className="p-20 flex flex-col items-center justify-center opacity-40">
                            <LayoutGrid size={40} className="text-gray-300 mb-4" />
                            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Zero disbursement records detected in current period</p>
                        </div>
                    ) : (
                        <>
                        <div className="ent-table-container hidden md:block">
                            <table className="ent-table">
                                <thead>
                                    <tr>
                                        <th>Resource Identity</th>
                                        <th>Division Assignment</th>
                                        <th>Gross Asset Value</th>
                                        <th>Statutory Deductions</th>
                                        <th>Net Remuneration</th>
                                        <th>Operational Status</th>
                                        <th className="text-right">Action Protocol</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {filteredPayrolls
                                        .map((payroll) => (
                                        <tr key={payroll.id}>
                                            <td className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded bg-gray-100 flex items-center justify-center font-black text-[10px] text-gray-500 border border-gray-200 uppercase">
                                                    {payroll.employee.firstName[0]}
                                                </div>
                                                <div>
                                                    <div className="text-[11px] font-black text-gray-900 uppercase leading-none">
                                                        {payroll.employee.firstName} {payroll.employee.lastName}
                                                    </div>
                                                    <div className="text-[8px] font-bold text-gray-400 uppercase tracking-tighter mt-1">{payroll.employee.employeeId}</div>
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[10px] font-black text-gray-500 uppercase tracking-widest">
                                                    {payroll.employee.department?.name || 'GENERIC'}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[11px] font-black text-gray-900">
                                                    {formatCurrency(payroll.grossSalary)}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[10px] font-black text-rose-500 bg-rose-50 px-2 py-0.5 rounded border border-rose-100 inline-block uppercase">
                                                    -{formatCurrency(payroll.deductions ?? payroll.totalDeductions ?? 0)}
                                                </div>
                                            </td>
                                            <td>
                                                <div className="text-[12px] font-black text-primary-600 tracking-tight">
                                                    {formatCurrency(payroll.netSalary)}
                                                </div>
                                            </td>
                                            <td>
                                                <span className={`ent-badge ${payroll.status === 'paid' ? 'ent-badge-success' : payroll.status === 'processed' ? 'ent-badge-warning' : 'ent-badge-default'
                                                    }`}>
                                                    {payroll.status?.toUpperCase()}
                                                </span>
                                            </td>
                                            <td className="text-right">
                                                <div className="flex justify-end gap-3 px-2">
                                                    {payroll.status === 'processed' && (
                                                        <button
                                                            onClick={() => handleApprove(payroll.id)}
                                                            className="text-[9px] font-black text-emerald-600 uppercase tracking-[0.15em] hover:text-emerald-700 transition-all flex items-center gap-1.5"
                                                        >
                                                            <CheckCircle size={12} /> Validate & Commit
                                                        </button>
                                                    )}
                                                    {payroll.status === 'paid' && (
                                                        <div className="flex gap-2">
                                                            <button
                                                                onClick={() => handleDownload(payroll.id)}
                                                                className="text-[9px] font-black text-primary-600 uppercase tracking-[0.15em] hover:text-primary-800 transition-all flex items-center gap-1.5"
                                                            >
                                                                <Download size={12} /> Download
                                                            </button>
                                                            <button
                                                                onClick={() => handleEmail(payroll.id, payroll.employee.firstName)}
                                                                className="text-[9px] font-black text-slate-500 uppercase tracking-[0.15em] hover:text-primary-600 transition-all flex items-center gap-1.5 ml-2"
                                                            >
                                                                <Mail size={12} /> Email
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>

                        {/* Mobile card layout (< md): same data and actions as the table */}
                        <ul className="md:hidden divide-y divide-gray-100" aria-label="Payslips">
                            {filteredPayrolls.map((payroll) => (
                                <li key={payroll.id} className="p-4 space-y-3">
                                    <div className="flex items-start justify-between gap-3">
                                        <div className="flex items-center gap-3 min-w-0">
                                            <div className="w-8 h-8 rounded bg-gray-100 flex items-center justify-center font-black text-[10px] text-gray-600 border border-gray-200 uppercase shrink-0" aria-hidden="true">
                                                {payroll.employee.firstName[0]}
                                            </div>
                                            <div className="min-w-0">
                                                <p className="text-[11px] font-black text-gray-900 uppercase truncate">
                                                    {payroll.employee.firstName} {payroll.employee.lastName}
                                                </p>
                                                <p className="text-[9px] font-bold text-gray-500 uppercase tracking-tight">{payroll.employee.employeeId}</p>
                                            </div>
                                        </div>
                                        <span className={`ent-badge shrink-0 ${payroll.status === 'paid' ? 'ent-badge-success' : payroll.status === 'processed' ? 'ent-badge-warning' : 'ent-badge-default'}`}>
                                            {payroll.status?.toUpperCase()}
                                        </span>
                                    </div>

                                    <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                                        <div>
                                            <dt className="text-[9px] font-black uppercase tracking-widest text-gray-500">Division</dt>
                                            <dd className="text-[10px] font-black text-gray-600 uppercase tracking-widest truncate">{payroll.employee.department?.name || 'GENERIC'}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[9px] font-black uppercase tracking-widest text-gray-500">Gross</dt>
                                            <dd className="text-[11px] font-black text-gray-900 tabular-nums">{formatCurrency(payroll.grossSalary)}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[9px] font-black uppercase tracking-widest text-gray-500">Deductions</dt>
                                            <dd className="text-[10px] font-black text-rose-600 tabular-nums">-{formatCurrency(payroll.deductions ?? payroll.totalDeductions ?? 0)}</dd>
                                        </div>
                                        <div>
                                            <dt className="text-[9px] font-black uppercase tracking-widest text-gray-500">Net</dt>
                                            <dd className="text-[12px] font-black text-primary-600 tabular-nums tracking-tight">{formatCurrency(payroll.netSalary)}</dd>
                                        </div>
                                    </dl>

                                    <div className="flex items-center justify-end gap-3 pt-2 border-t border-gray-100">
                                        {payroll.status === 'processed' && (
                                            <button
                                                onClick={() => handleApprove(payroll.id)}
                                                className="px-3 py-2 text-[10px] font-black text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-md uppercase tracking-widest flex items-center gap-1.5"
                                            >
                                                <CheckCircle size={12} aria-hidden="true" /> Validate & Commit
                                            </button>
                                        )}
                                        {payroll.status === 'paid' && (
                                            <>
                                                <button
                                                    onClick={() => handleDownload(payroll.id)}
                                                    className="px-3 py-2 text-[10px] font-black text-primary-700 bg-white border border-slate-200 rounded-md uppercase tracking-widest flex items-center gap-1.5"
                                                >
                                                    <Download size={12} aria-hidden="true" /> Download
                                                </button>
                                                <button
                                                    onClick={() => handleEmail(payroll.id, payroll.employee.firstName)}
                                                    className="px-3 py-2 text-[10px] font-black text-slate-600 bg-white border border-slate-200 rounded-md uppercase tracking-widest flex items-center gap-1.5"
                                                >
                                                    <Mail size={12} aria-hidden="true" /> Email
                                                </button>
                                            </>
                                        )}
                                    </div>
                                </li>
                            ))}
                        </ul>
                        </>
                    )}
                </div>
            </div>
        </div >
    );
}
