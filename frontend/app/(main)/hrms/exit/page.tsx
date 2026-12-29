'use client';

import { useState, useEffect } from 'react';
import Link from 'next/link';
import { LogOut, FileText, Package, CheckCircle2, AlertCircle, Calendar, Download, DollarSign, ArrowRight, Search, Loader2 } from 'lucide-react';
import { useToast } from '@/hooks/useToast';
import { performanceApi } from '@/lib/api/performance';
import { useCurrency } from '@/context/CurrencyContext';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { MicroBentoCard, InfoGrid, InfoField } from '@/components/ui/DetailBentoPrimitives';

export default function ExitManagementPage() {
    const { formatCurrency } = useCurrency();
    const toast = useToast();
    const [employees, setEmployees] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [selectedEmployee, setSelectedEmployee] = useState<any>(null);
    const [fnfData, setFnfData] = useState<any>(null);
    const [fnfLoading, setFnfLoading] = useState(false);
    const [showExitModal, setShowExitModal] = useState(false);
    const [exitForm, setExitForm] = useState({ resignationDate: '', lastWorkingDay: '', reason: '' });
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        loadEmployees();
    }, []);

    const loadEmployees = async () => {
        try {
            setLoading(true);
            const res = await fetch('/api/employees');
            const data = await res.json();
            setEmployees(Array.isArray(data) ? data : data?.data || []);
        } catch {
            console.error('Failed to load employees');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        if (selectedEmployee) {
            loadFnF(selectedEmployee.id);
        } else {
            setFnfData(null);
        }
    }, [selectedEmployee]);

    const loadFnF = async (employeeId: string) => {
        try {
            setFnfLoading(true);
            const data = await performanceApi.getFnF(employeeId);
            setFnfData(data);
        } catch {
            console.error('Failed to load FnF data');
            setFnfData(null);
        } finally {
            setFnfLoading(false);
        }
    };

    const handleInitiateExit = async () => {
        if (!selectedEmployee || !exitForm.resignationDate || !exitForm.lastWorkingDay) {
            toast.error('Please fill all required fields');
            return;
        }
        try {
            setSubmitting(true);
            await performanceApi.initiateExit({
                employeeId: selectedEmployee.id,
                resignationDate: exitForm.resignationDate,
                lastWorkingDay: exitForm.lastWorkingDay,
                reason: exitForm.reason
            });
            toast.success('Exit initiated successfully');
            setShowExitModal(false);
            setExitForm({ resignationDate: '', lastWorkingDay: '', reason: '' });
            loadEmployees();
        } catch {
            toast.error('Failed to initiate exit');
        } finally {
            setSubmitting(false);
        }
    };

    const filteredEmployees = employees.filter((e: any) =>
        `${e.firstName} ${e.lastName} ${e.employeeId}`.toLowerCase().includes(searchTerm.toLowerCase())
    );

    const totalEarnings = fnfData ? (fnfData.gratuity + fnfData.leaveEncashment) : 0;
    const totalDeductions = fnfData?.noticeRecovery || 0;
    const netPayable = totalEarnings - totalDeductions;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Exit & offboarding"
                subtitle="Manage resignations, clearances, and full & final settlements"
                icon={LogOut}
                actions={
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            onClick={() => setShowExitModal(true)}
                            disabled={!selectedEmployee}
                            className="btn-secondary h-9"
                        >
                            Initiate resignation
                        </button>
                        <button className="ent-button-danger h-9">
                            Finalize exit
                        </button>
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Team directory"
                    value={employees.length}
                    sublabel="Eligible for offboarding workflows"
                    visual="bars"
                />
                <MicroBentoCard
                    label="Selected employee"
                    value={selectedEmployee ? `${selectedEmployee.firstName} ${selectedEmployee.lastName}` : 'None'}
                    sublabel={selectedEmployee?.employeeId || 'Search below to inspect'}
                />
                <MicroBentoCard
                    label="Leave encashment"
                    value={selectedEmployee ? `${fnfData?.earnedLeaveBalance || 0}d` : '—'}
                    sublabel={selectedEmployee ? `${fnfData?.tenureYears || 0} yrs service tenure` : 'Select employee to calculate'}
                    visual="progress"
                    progress={selectedEmployee ? Math.min(100, Math.round(((fnfData?.tenureYears || 0) / 5) * 100)) : 0}
                />
                <MicroBentoCard
                    label="Estimated FnF"
                    value={selectedEmployee ? formatCurrency(netPayable) : '—'}
                    sublabel={selectedEmployee ? `Earnings ${formatCurrency(totalEarnings)} · Deductions ${formatCurrency(totalDeductions)}` : 'Net payable settlement'}
                    highlight
                />
            </div>

            <div className="ent-card p-4">
                <div className="relative">
                    <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-[#64748b] pointer-events-none" />
                    <input
                        type="text"
                        placeholder="Search employees by name or ID…"
                        className="ent-input pl-10 h-10"
                        value={searchTerm}
                        onChange={(e) => setSearchTerm(e.target.value)}
                    />
                </div>
                {searchTerm && (
                    <div className="mt-3 max-h-48 overflow-y-auto rounded-xl border border-slate-900/[0.06] divide-y divide-slate-900/[0.05] bg-white/80">
                        {loading ? (
                            <p className="p-3 text-[12px] text-[#64748b] text-center">Loading…</p>
                        ) : filteredEmployees.length === 0 ? (
                            <p className="p-3 text-[12px] text-[#64748b] text-center">No employees found</p>
                        ) : (
                            filteredEmployees.map((emp: any) => (
                                <button
                                    key={emp.id}
                                    onClick={() => { setSelectedEmployee(emp); setSearchTerm(''); }}
                                    className={`w-full text-left p-3 hover:bg-[#f8fafc] transition-colors flex items-center gap-3 ${selectedEmployee?.id === emp.id ? 'bg-[#e8f2ff]/60' : ''}`}
                                >
                                    <div className="w-8 h-8 rounded-full bg-[#111827] flex items-center justify-center text-[11px] font-semibold text-white shrink-0">
                                        {emp.firstName?.[0]}{emp.lastName?.[0]}
                                    </div>
                                    <div>
                                        <p className="text-[13px] font-medium text-[#0f172a]">{emp.firstName} {emp.lastName}</p>
                                        <p className="text-[11.5px] text-[#64748b] font-mono">{emp.employeeId}</p>
                                    </div>
                                </button>
                            ))
                        )}
                    </div>
                )}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                <div className="lg:col-span-4 space-y-4">
                    <div className="ent-card p-6">
                        <h3 className="text-[13.5px] font-semibold text-[#0f172a] mb-5">Offboarding steps</h3>

                        <div className="space-y-6 relative">
                            <div className="absolute left-4 top-2 bottom-2 w-px bg-slate-900/[0.08]" />

                            {[
                                { title: "Resignation submitted", status: selectedEmployee ? "completed" : "pending", date: selectedEmployee ? "Completed" : "Pending", icon: CheckCircle2 },
                                { title: "Notice period", status: "pending", date: "Awaiting", icon: Calendar },
                                { title: "Asset recovery & clearance", status: "pending", date: "Pending", icon: Package },
                                { title: "Final settlement (FnF)", status: fnfData ? "active" : "pending", date: fnfData ? "Ready" : "Awaiting", icon: DollarSign },
                            ].map((s, i) => (
                                <div key={i} className="flex gap-3.5 relative z-10">
                                    <div className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 ${
                                        s.status === 'completed' ? 'bg-[#e6f7ee] text-[#15803d]' :
                                        s.status === 'active' ? 'bg-[#e8f2ff] text-[#1d4ed8]' :
                                        'bg-[#f1f5f9] text-[#94a3b8]'
                                    }`}>
                                        <s.icon size={15} />
                                    </div>
                                    <div>
                                        <p className="text-[13px] font-medium text-[#0f172a]">{s.title}</p>
                                        <p className="text-[11.5px] text-[#64748b] mt-0.5">{s.date}</p>
                                    </div>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="ent-tip-card p-4">
                        <div className="flex gap-3">
                            <AlertCircle size={17} className="text-[#6d28d9] shrink-0 mt-0.5" />
                            <div>
                                <p className="text-[12.5px] font-semibold text-[#0f172a]">Settlement preview</p>
                                <p className="text-[12px] text-[#475569] mt-0.5 leading-relaxed">
                                    Select an employee above to view their estimated full and final settlement.
                                </p>
                            </div>
                        </div>
                    </div>
                </div>

                <div className="lg:col-span-8">
                    {!selectedEmployee ? (
                        <div className="ent-card p-12 text-center">
                            <div className="w-12 h-12 rounded-full bg-[#f1f5f9] flex items-center justify-center mx-auto mb-3 text-[#64748b]">
                                <DollarSign size={22} />
                            </div>
                            <p className="text-[14px] font-semibold text-[#0f172a]">Select an employee</p>
                            <p className="text-[12.5px] text-[#64748b] mt-1">Search for an employee above to review their settlement breakdown.</p>
                        </div>
                    ) : fnfLoading ? (
                        <div className="ent-card p-12 text-center">
                            <Loader2 size={28} className="mx-auto text-[#64748b] mb-3 animate-spin" />
                            <p className="text-[13px] font-medium text-[#64748b]">Calculating settlement…</p>
                        </div>
                    ) : (
                        <div className="ent-card overflow-hidden">
                            <div className="ent-hero-tint p-6 border-b border-slate-900/[0.06] flex flex-wrap justify-between items-start gap-4">
                                <div>
                                    <h3 className="text-[18px] font-semibold text-[#0f172a]">Full &amp; final settlement</h3>
                                    <p className="text-[12.5px] text-[#475569] mt-0.5">
                                        {selectedEmployee.firstName} {selectedEmployee.lastName} · <span className="font-mono">{selectedEmployee.employeeId}</span>
                                    </p>
                                </div>
                                <div className="flex flex-wrap items-center gap-2 shrink-0">
                                    <Link
                                        href={`/payroll/fnf?employeeId=${selectedEmployee.id}`}
                                        className="btn-secondary h-8.5 px-3 text-[12px] gap-1.5"
                                    >
                                        Open FnF settlement <ArrowRight size={13} aria-hidden="true" />
                                    </Link>
                                    <button className="btn-primary h-8.5 px-3.5 text-[12px] gap-1.5">
                                        <Download size={13} /> Download PDF
                                    </button>
                                </div>
                            </div>

                            <div className="p-6 space-y-6">
                                <InfoGrid columns={3}>
                                    <InfoField
                                        label="Employee"
                                        value={`${selectedEmployee.firstName} ${selectedEmployee.lastName}`}
                                    />
                                    <InfoField
                                        label="Tenure"
                                        value={`${fnfData?.tenureYears || 0} years`}
                                        valueClassName="tabular-nums"
                                    />
                                    <InfoField
                                        label="Earned leave balance"
                                        value={`${fnfData?.earnedLeaveBalance || 0} days`}
                                        valueClassName="tabular-nums"
                                    />
                                </InfoGrid>

                                <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                                    <div className="space-y-3">
                                        <div className="flex justify-between items-center pb-2 border-b border-slate-900/[0.06]">
                                            <h4 className="text-[13px] font-semibold text-[#0f172a]">Earnings</h4>
                                            <span className="ent-badge ent-badge-success">Additions</span>
                                        </div>
                                        <div className="space-y-2.5 text-[12.5px]">
                                            <div className="flex justify-between">
                                                <span className="text-[#475569]">Gratuity</span>
                                                <span className="font-semibold text-[#0f172a] tabular-nums">{formatCurrency(fnfData?.gratuity || 0)}</span>
                                            </div>
                                            <div className="flex justify-between">
                                                <span className="text-[#475569]">Leave encashment</span>
                                                <span className="font-semibold text-[#0f172a] tabular-nums">{formatCurrency(fnfData?.leaveEncashment || 0)}</span>
                                            </div>
                                        </div>
                                        <div className="pt-3 border-t border-slate-900/[0.06] flex justify-between items-center text-[13px]">
                                            <span className="font-semibold text-[#0f172a]">Total earnings</span>
                                            <span className="font-semibold text-[#15803d] tabular-nums">{formatCurrency(totalEarnings)}</span>
                                        </div>
                                    </div>

                                    <div className="space-y-3">
                                        <div className="flex justify-between items-center pb-2 border-b border-slate-900/[0.06]">
                                            <h4 className="text-[13px] font-semibold text-[#0f172a]">Deductions</h4>
                                            <span className="ent-badge ent-badge-danger">Recoveries</span>
                                        </div>
                                        <div className="space-y-2.5 text-[12.5px]">
                                            <div className="flex justify-between">
                                                <span className="text-[#475569]">Notice pay recovery</span>
                                                <span className="font-semibold text-[#0f172a] tabular-nums">{formatCurrency(fnfData?.noticeRecovery || 0)}</span>
                                            </div>
                                        </div>
                                        <div className="pt-3 border-t border-slate-900/[0.06] flex justify-between items-center text-[13px]">
                                            <span className="font-semibold text-[#0f172a]">Total deductions</span>
                                            <span className="font-semibold text-[#be123c] tabular-nums">{formatCurrency(totalDeductions)}</span>
                                        </div>
                                    </div>
                                </div>

                                <div className="ent-hero-tint rounded-xl border border-slate-900/[0.06] p-5 flex flex-col md:flex-row justify-between items-center gap-4">
                                    <div className="flex items-center gap-3.5">
                                        <div className="w-11 h-11 rounded-full bg-[#111827] text-white flex items-center justify-center shrink-0">
                                            <DollarSign size={20} />
                                        </div>
                                        <div>
                                            <p className="text-[12px] text-[#64748b] font-medium">Net settlement payable</p>
                                            <p className="text-[28px] font-semibold text-[#0f172a] leading-tight tabular-nums">{formatCurrency(netPayable)}</p>
                                        </div>
                                    </div>
                                    <button className="btn-primary h-10 px-6 gap-2 w-full md:w-auto">
                                        Approve settlement <ArrowRight size={14} />
                                    </button>
                                </div>
                            </div>

                            <div className="px-6 py-3.5 border-t border-slate-900/[0.06] flex items-center gap-2.5">
                                <FileText size={14} className="text-[#64748b] shrink-0" />
                                <p className="text-[11.5px] text-[#64748b]">
                                    This statement is an estimated preview and remains subject to final audit and asset clearance verification.
                                </p>
                            </div>
                        </div>
                    )}
                </div>
            </div>

            <Dialog
                isOpen={showExitModal}
                onClose={() => setShowExitModal(false)}
                title="Initiate resignation"
                maxWidth="md"
            >
                <div className="space-y-4">
                    {selectedEmployee && (
                        <div className="pb-3.5 border-b border-slate-900/[0.06]">
                            <p className="text-[11.5px] font-medium text-[#64748b]">Employee</p>
                            <p className="text-[14px] font-semibold text-[#0f172a] mt-0.5">{selectedEmployee.firstName} {selectedEmployee.lastName}</p>
                        </div>
                    )}

                    <div className="ent-form-group">
                        <label htmlFor="exit-resignation-date" className="ent-label">Resignation date</label>
                        <input
                            id="exit-resignation-date"
                            type="date"
                            value={exitForm.resignationDate}
                            onChange={(e) => setExitForm({ ...exitForm, resignationDate: e.target.value })}
                            className="ent-input h-10"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="exit-last-working-day" className="ent-label">Last working day</label>
                        <input
                            id="exit-last-working-day"
                            type="date"
                            value={exitForm.lastWorkingDay}
                            onChange={(e) => setExitForm({ ...exitForm, lastWorkingDay: e.target.value })}
                            className="ent-input h-10"
                        />
                    </div>
                    <div className="ent-form-group">
                        <label htmlFor="exit-reason" className="ent-label">Reason</label>
                        <textarea
                            id="exit-reason"
                            value={exitForm.reason}
                            onChange={(e) => setExitForm({ ...exitForm, reason: e.target.value })}
                            className="ent-textarea resize-none"
                            rows={3}
                            placeholder="Reason for resignation…"
                        />
                    </div>

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={() => setShowExitModal(false)}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="button"
                            onClick={handleInitiateExit}
                            disabled={submitting}
                            className="btn-primary"
                        >
                            {submitting ? 'Submitting…' : 'Confirm exit'}
                        </button>
                    </div>
                </div>
            </Dialog>
        </div>
    );
}
