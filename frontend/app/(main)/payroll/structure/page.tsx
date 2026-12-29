'use client';

import { useEffect, useState } from 'react';
import { ErrorState } from '@/components/ui/ErrorState';
import { employeesApi } from '@/lib/api/hrms';
import { Search, Edit, Calculator } from 'lucide-react';
import Link from 'next/link';
import PageHeader from '@/components/ui/PageHeader';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import { useCurrency } from '@/context/CurrencyContext';
import api from '@/lib/api';

export default function SalaryStructureListPage() {
    const { formatCurrency } = useCurrency();
    const [loading, setLoading] = useState(true);
    const [loadError, setLoadError] = useState('');
    const [employees, setEmployees] = useState<any[]>([]);
    const [structures, setStructures] = useState<any[]>([]);

    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        const timer = setTimeout(() => {
            loadData(searchQuery);
        }, 300);
        return () => clearTimeout(timer);
    }, [searchQuery]);

    const loadData = async (query?: string) => {
        try {
            setLoading(true);
            setLoadError('');
            const [emps, structs] = await Promise.all([
                employeesApi.getAll(query ? { search: query } : undefined),
                api.get('/payroll/structures').then(res => res.data).catch(() => [])
            ]);
            setEmployees(emps);
            setStructures(structs);
        } catch (error: any) {
            console.error('Failed to load data:', error);
            setLoadError(error?.response?.data?.error || 'Failed to load salary structures');
        } finally {
            setLoading(false);
        }
    };

    const getStructureForEmployee = (empId: string) => {
        return structures.find(s => s.employeeId === empId);
    };

    return (
        <div className="space-y-5">
            <PageHeader
                title="Salary structures"
                subtitle="Configure individual employee CTC and pay breakdowns"
                icon={Calculator}
                actions={
                    <span className="ent-badge ent-badge-neutral tabular-nums">
                        {employees.length} {employees.length === 1 ? 'employee' : 'employees'}
                    </span>
                }
            />

            {/* Search */}
            <div className="ent-card p-3 flex items-center gap-3">
                <div className="relative flex-1">
                    <Search size={15} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                    <input
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Search employee by name, ID, or department…"
                        className="ent-input w-full pl-9 h-9"
                    />
                </div>
                {searchQuery && (
                    <button
                        type="button"
                        onClick={() => setSearchQuery('')}
                        className="btn-secondary h-9 px-3.5 text-[12px] whitespace-nowrap"
                    >
                        Clear
                    </button>
                )}
            </div>

            {/* Data Grid */}
            <div className="ent-card overflow-hidden">
                <div className="ent-table-container">
                    <table className="ent-table">
                        <thead>
                            <tr>
                                <th className="text-left">Employee</th>
                                <th className="text-left">Department &amp; role</th>
                                <th className="text-left">Current CTC</th>
                                <th className="text-left">Monthly net (est.)</th>
                                <th className="text-right">Action</th>
                            </tr>
                        </thead>
                        <tbody>
                            {loading ? (
                                <TableRowSkeleton columns={5} rows={5} />
                            ) : loadError ? (
                                <tr>
                                    <td colSpan={5} className="p-6">
                                        <ErrorState
                                            title="Couldn't load salary structures"
                                            message={loadError}
                                            onRetry={() => loadData(searchQuery)}
                                        />
                                    </td>
                                </tr>
                            ) : employees.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="text-center py-12 text-[12.5px] text-[#64748b]">
                                        {searchQuery ? `No employees found matching "${searchQuery}".` : 'No employees registered yet.'}
                                    </td>
                                </tr>
                            ) : employees.map((emp) => {
                                const struct = getStructureForEmployee(emp.id);
                                return (
                                    <tr key={emp.id} className="group">
                                        <td>
                                            <div className="flex items-center gap-3">
                                                <div className="h-8 w-8 rounded-full bg-[#111827] flex items-center justify-center text-[11px] font-semibold text-white shrink-0">
                                                    {emp.firstName[0]}
                                                </div>
                                                <div>
                                                    <div className="text-[13px] font-medium text-[#0f172a] leading-tight">
                                                        {emp.firstName} {emp.lastName}
                                                    </div>
                                                    <div className="text-[11.5px] text-[#64748b] mt-0.5 font-mono">
                                                        {emp.employeeId || 'No ID'}
                                                    </div>
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            <div>
                                                <div className="text-[12.5px] font-medium text-[#334155] leading-tight">
                                                    {emp.department?.name || 'General'}
                                                </div>
                                                <div className="text-[11.5px] text-[#64748b] mt-0.5">
                                                    {emp.position?.title || 'Unassigned'}
                                                </div>
                                            </div>
                                        </td>
                                        <td>
                                            {struct ? (
                                                <div className="text-[13px] font-semibold text-[#0f172a] font-mono tabular-nums">
                                                    {formatCurrency(Number(struct.ctc))}
                                                </div>
                                            ) : (
                                                <span className="ent-badge ent-badge-neutral">Not configured</span>
                                            )}
                                        </td>
                                        <td>
                                            {struct ? (
                                                <div className="text-[13px] font-semibold text-[#15803d] font-mono tabular-nums">
                                                    {formatCurrency(Number(struct.netSalary))}
                                                </div>
                                            ) : (
                                                <span className="text-[12px] text-[#94a3b8]">—</span>
                                            )}
                                        </td>
                                        <td className="text-right">
                                            <Link
                                                href={`/payroll/structure/${emp.id}`}
                                                className="btn-secondary h-8 px-3.5 text-[12px] gap-1.5 whitespace-nowrap"
                                            >
                                                <Edit size={12} aria-hidden="true" /> {struct ? 'Edit' : 'Set up'}
                                            </Link>
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            </div>
        </div>
    );
}
