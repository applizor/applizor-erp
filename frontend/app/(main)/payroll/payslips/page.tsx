'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';

import { payrollApi, Payroll } from '@/lib/api/payroll';
import Link from 'next/link';
import { useCurrency } from '@/context/CurrencyContext';
import { FileText, Activity, LayoutGrid, Search, Download, CheckCircle, Plus, Mail } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import PageHeader from '@/components/ui/PageHeader';
import { formatDateTime } from '@/lib/format';
import { ExportButton } from '@/components/import-export/ExportButton';
import { usePermission } from '@/hooks/usePermission';
import AccessDenied from '@/components/AccessDenied';

export default function PayslipsPage() {
    const toast = useToast();
    const queryClient = useQueryClient();
    const { formatCurrency } = useCurrency();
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
            toast.success('Payslip approved and finalized');
            queryClient.invalidateQueries({ queryKey: ['payroll', 'payslips'] });
        },
        onError: (error) => {
            console.error(error);
            toast.error('Failed to approve payslip');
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
            link.setAttribute('download', `PAYSLIP_${id}.pdf`);
            document.body.appendChild(link);
            link.click();
            link.remove();
        } catch (error) {
            console.error(error);
            toast.error('Failed to download payslip');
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
        <div className="space-y-5">
            <PageHeader
                title="Payroll ledger"
                subtitle="Review processed payslips, approve payouts, and send statements"
                icon={FileText}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <span className="ent-badge ent-badge-neutral tabular-nums">
                            <Activity size={12} aria-hidden="true" />
                            {payrolls.length} {payrolls.length === 1 ? 'record' : 'records'}
                        </span>
                        {canReadPayroll && (
                            <ExportButton
                                label="Export register"
                                filename={`payroll-register_${year}-${String(month).padStart(2, '0')}.csv`}
                                request={() => payrollApi.downloadRegisterCsv(month, year)}
                            />
                        )}
                        <Link href="/payroll/run" className="btn-primary gap-1.5 whitespace-nowrap">
                            <Plus size={14} aria-hidden="true" /> Run payroll
                        </Link>
                    </div>
                }
            />

            <div className="ent-card p-4">
                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 items-end">
                    <div className="ent-form-group mb-0">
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
                    <div className="ent-form-group mb-0">
                        <label htmlFor="payslips-year" className="ent-label">Pay period (year)</label>
                        <input
                            id="payslips-year"
                            type="number"
                            value={year}
                            onChange={(e) => setYear(Number(e.target.value))}
                            className="ent-input w-full h-9 tabular-nums"
                        />
                    </div>
                    <div className="md:col-span-2">
                        <div className="relative">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" size={14} aria-hidden="true" />
                            <input
                                type="text"
                                placeholder="Search by employee name or ID…"
                                className="ent-input w-full h-9 pl-9 pr-3"
                                value={search}
                                onChange={(e) => setSearch(e.target.value)}
                            />
                        </div>
                    </div>
                </div>
            </div>

            <div className="ent-card overflow-hidden">
                {loading ? (
                    <div className="p-20 flex flex-col items-center justify-center">
                        <LoadingSpinner size="lg" />
                        <p className="mt-4 text-[12.5px] font-medium text-[#64748b]">Loading payroll records…</p>
                    </div>
                ) : payrolls.length === 0 ? (
                    <div className="p-16 flex flex-col items-center justify-center text-center">
                        <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3" aria-hidden="true">
                            <LayoutGrid size={20} />
                        </div>
                        <p className="text-[13.5px] font-semibold text-[#0f172a]">No payslips found</p>
                        <p className="text-[12.5px] text-[#64748b] mt-1">No payroll records exist for the selected month and year.</p>
                    </div>
                ) : (
                    <>
                    <div className="ent-table-container hidden md:block">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Employee</th>
                                    <th className="text-left">Department</th>
                                    <th className="text-left">Gross salary</th>
                                    <th className="text-left">Deductions</th>
                                    <th className="text-left">Net pay</th>
                                    <th className="text-left">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredPayrolls
                                    .map((payroll) => (
                                    <tr key={payroll.id}>
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center font-semibold text-[11px] text-white shrink-0">
                                                    {payroll.employee.firstName[0]}
                                                </div>
                                                <div>
                                                    <div className="text-[13px] font-medium text-[#0f172a] leading-tight">
                                                        {payroll.employee.firstName} {payroll.employee.lastName}
                                                    </div>
                                                    <div className="text-[11.5px] text-[#64748b] mt-0.5 font-mono">{payroll.employee.employeeId}</div>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div className="text-[12.5px] text-[#475569]">
                                                {payroll.employee.department?.name || 'General'}
                                            </div>
                                        </td>
                                        <td className="text-[13px] font-semibold text-[#0f172a] font-mono tabular-nums">
                                            {formatCurrency(payroll.grossSalary)}
                                        </td>
                                        <td>
                                            <span className="ent-badge ent-badge-danger font-mono tabular-nums">
                                                -{formatCurrency(payroll.deductions ?? payroll.totalDeductions ?? 0)}
                                            </span>
                                        </td>
                                        <td className="text-[13.5px] font-semibold text-[#15803d] font-mono tabular-nums">
                                            {formatCurrency(payroll.netSalary)}
                                        </td>
                                        <td>
                                            <span className={`ent-badge capitalize ${payroll.status === 'paid' ? 'ent-badge-success' : payroll.status === 'processed' ? 'ent-badge-warning' : 'ent-badge-neutral'}`}>
                                                {payroll.status}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            <div className="flex justify-end gap-2">
                                                {payroll.status === 'processed' && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleApprove(payroll.id)}
                                                        className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                                    >
                                                        <CheckCircle size={13} className="text-[#15803d]" aria-hidden="true" /> Approve &amp; pay
                                                    </button>
                                                )}
                                                {payroll.status === 'paid' && (
                                                    <div className="flex gap-2">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleDownload(payroll.id)}
                                                            className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                                        >
                                                            <Download size={13} aria-hidden="true" /> Download
                                                        </button>
                                                        <button
                                                            type="button"
                                                            onClick={() => handleEmail(payroll.id, payroll.employee.firstName)}
                                                            className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                                        >
                                                            <Mail size={13} aria-hidden="true" /> Email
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
                    <ul className="md:hidden divide-y divide-slate-900/[0.06]" aria-label="Payslips">
                        {filteredPayrolls.map((payroll) => (
                            <li key={payroll.id} className="p-4 space-y-3">
                                <div className="flex items-start justify-between gap-3">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center font-semibold text-[11px] text-white shrink-0" aria-hidden="true">
                                            {payroll.employee.firstName[0]}
                                        </div>
                                        <div className="min-w-0">
                                            <p className="text-[13px] font-semibold text-[#0f172a] truncate">
                                                {payroll.employee.firstName} {payroll.employee.lastName}
                                            </p>
                                            <p className="text-[11.5px] text-[#64748b] font-mono">{payroll.employee.employeeId}</p>
                                        </div>
                                    </div>
                                    <span className={`ent-badge capitalize shrink-0 ${payroll.status === 'paid' ? 'ent-badge-success' : payroll.status === 'processed' ? 'ent-badge-warning' : 'ent-badge-neutral'}`}>
                                        {payroll.status}
                                    </span>
                                </div>

                                <dl className="grid grid-cols-2 gap-x-4 gap-y-2">
                                    <div>
                                        <dt className="text-[11px] font-medium text-[#64748b]">Department</dt>
                                        <dd className="text-[12.5px] text-[#334155] truncate">{payroll.employee.department?.name || 'General'}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-[11px] font-medium text-[#64748b]">Gross</dt>
                                        <dd className="text-[13px] font-semibold text-[#0f172a] font-mono tabular-nums">{formatCurrency(payroll.grossSalary)}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-[11px] font-medium text-[#64748b]">Deductions</dt>
                                        <dd className="text-[12.5px] font-semibold text-[#be123c] font-mono tabular-nums">-{formatCurrency(payroll.deductions ?? payroll.totalDeductions ?? 0)}</dd>
                                    </div>
                                    <div>
                                        <dt className="text-[11px] font-medium text-[#64748b]">Net pay</dt>
                                        <dd className="text-[13px] font-semibold text-[#15803d] font-mono tabular-nums">{formatCurrency(payroll.netSalary)}</dd>
                                    </div>
                                </dl>

                                <div className="flex flex-wrap items-center justify-end gap-2 pt-2.5 border-t border-slate-900/[0.06]">
                                    {payroll.status === 'processed' && (
                                        <button
                                            type="button"
                                            onClick={() => handleApprove(payroll.id)}
                                            className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                        >
                                            <CheckCircle size={13} className="text-[#15803d]" aria-hidden="true" /> Approve &amp; pay
                                        </button>
                                    )}
                                    {payroll.status === 'paid' && (
                                        <>
                                            <button
                                                type="button"
                                                onClick={() => handleDownload(payroll.id)}
                                                className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                            >
                                                <Download size={13} aria-hidden="true" /> Download
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => handleEmail(payroll.id, payroll.employee.firstName)}
                                                className="btn-secondary h-8 px-3 text-[12px] gap-1.5 whitespace-nowrap"
                                            >
                                                <Mail size={13} aria-hidden="true" /> Email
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
    );
}
