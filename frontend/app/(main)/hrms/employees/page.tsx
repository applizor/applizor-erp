'use client';

import { useToast } from '@/hooks/useToast';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { employeesApi, departmentsApi, Employee, Department } from '@/lib/api/hrms';
import { usePermission } from '@/hooks/usePermission';
import { Plus, Users, Search, Trash2, Shield, Upload, LayoutGrid, List, ArrowUpRight } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { EmptyState } from '@/components/ui/EmptyState';
import { EmployeeListSkeleton } from '@/components/hrms/EmployeeListSkeleton';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { BulkImportModal } from '@/components/hrms/BulkImportModal';
import { MicroBentoCard } from '@/components/ui/DetailBentoPrimitives';

function statusBadgeClass(status: string): string {
    switch (status) {
        case 'active':
            return 'ent-badge-success';
        case 'on-leave':
            return 'ent-badge-warning';
        case 'terminated':
            return 'ent-badge-danger';
        default:
            return 'ent-badge-neutral';
    }
}

function formatStatusLabel(status: string): string {
    if (status === 'on-leave') return 'On leave';
    return status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Active';
}

function formatEmploymentType(raw?: string): string {
    if (!raw) return 'Full-time';
    return raw.replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
}

export default function EmployeesPage() {
    const toast = useToast();
    const router = useRouter();
    const { can, user, getScope } = usePermission();
    const [employees, setEmployees] = useState<Employee[]>([]);
    const [departments, setDepartments] = useState<Department[]>([]);
    const [loading, setLoading] = useState(true);
    const [redirecting, setRedirecting] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    const [showBulkImport, setShowBulkImport] = useState(false);
    const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
    const [filters, setFilters] = useState({
        departmentId: '',
        status: '',
    });
    const [searchQuery, setSearchQuery] = useState('');

    useEffect(() => {
        checkAccessAndRedirect();
    }, [user]);

    useEffect(() => {
        if (!redirecting) {
            const timer = setTimeout(() => {
                loadData();
            }, 300);
            return () => clearTimeout(timer);
        }
    }, [filters, searchQuery, redirecting]);

    const checkAccessAndRedirect = async () => {
        if (!user) return;
        const readScope = getScope('Employee', 'read');
        const hasOwnedAccess = readScope === 'owned';
        const isAdmin = user.roles?.some((r) => r.toLowerCase() === 'admin' || r.toLowerCase() === 'administrator');

        if (!isAdmin && hasOwnedAccess) {
            setRedirecting(true);
            try {
                const emps = await employeesApi.getAll();
                const myEmployee = emps.find((e: Employee) => e.userId === user.id) || emps[0];
                if (myEmployee) {
                    router.push(`/hrms/employees/${myEmployee.id}`);
                } else {
                    setRedirecting(false);
                }
            } catch (error) {
                console.error('Failed to fetch employee for redirect:', error);
                setRedirecting(false);
            }
        }
    };

    const loadData = async () => {
        try {
            setLoading(true);
            const queryParams: any = {};
            if (filters.departmentId) queryParams.departmentId = filters.departmentId;
            if (filters.status) queryParams.status = filters.status;
            if (searchQuery.trim()) queryParams.search = searchQuery.trim();

            const [empData, deptData] = await Promise.all([
                employeesApi.getAll(Object.keys(queryParams).length > 0 ? queryParams : undefined),
                departmentsApi.getAll(),
            ]);
            setEmployees(empData);
            setDepartments(deptData);
        } catch (error) {
            console.error('Failed to load employees:', error);
            toast.error('Failed to load employees');
        } finally {
            setLoading(false);
        }
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await employeesApi.delete(showDeleteConfirm);
            toast.success('Employee removed');
            loadData();
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Failed to delete employee');
        } finally {
            setShowDeleteConfirm(null);
        }
    };

    if (redirecting) {
        return (
            <div className="flex items-center justify-center p-24">
                <div className="text-center space-y-3">
                    <div className="animate-spin rounded-full h-8 w-8 border-2 border-slate-200 border-t-[#111827] mx-auto" />
                    <p className="text-[12.5px] font-medium text-[#64748b]">Opening your profile…</p>
                </div>
            </div>
        );
    }

    const activeCount = employees.filter((e) => e.status === 'active').length;
    const onLeaveOrInactive = employees.filter((e) => e.status === 'on-leave' || e.status === 'inactive').length;
    const portalLinkedCount = employees.filter((e) => Boolean(e.userId)).length;
    const activePct = employees.length > 0 ? Math.round((activeCount / employees.length) * 100) : 0;
    const portalPct = employees.length > 0 ? Math.round((portalLinkedCount / employees.length) * 100) : 0;

    return (
        <div className="space-y-5 animate-fade-in pb-6">
            <PageHeader
                title="Employees"
                subtitle={`${employees.length} team members · ${activeCount} active`}
                icon={Users}
                actions={
                    <div className="flex flex-wrap items-center gap-2 w-full lg:w-auto">
                        <div className="flex-1 lg:w-60 relative">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b] pointer-events-none" />
                            <input
                                type="text"
                                placeholder="Search employees…"
                                value={searchQuery}
                                onChange={(e) => setSearchQuery(e.target.value)}
                                className="ent-input pl-9 h-9 text-[12.5px]"
                            />
                        </div>
                        {can('Employee', 'create') && (
                            <>
                                <button
                                    type="button"
                                    onClick={() => setShowBulkImport(true)}
                                    className="btn-secondary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                                >
                                    <Upload size={14} /> Bulk import
                                </button>
                                <Link
                                    href="/hrms/employees/new"
                                    className="btn-primary h-9 gap-1.5 shrink-0 whitespace-nowrap"
                                >
                                    <Plus size={14} /> Add employee
                                </Link>
                            </>
                        )}
                    </div>
                }
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                <MicroBentoCard
                    label="Total team"
                    value={employees.length}
                    sublabel={`Across ${departments.length} departments`}
                    visual="bars"
                />
                <MicroBentoCard
                    label="Active workforce"
                    value={activeCount}
                    sublabel={`${activePct}% active ratio`}
                    visual="ring"
                    progress={activePct}
                    highlight
                />
                <MicroBentoCard
                    label="On leave / inactive"
                    value={onLeaveOrInactive}
                    sublabel="Away or off-roster"
                    badge={onLeaveOrInactive > 0 ? 'Attention' : undefined}
                    badgeTone="warning"
                />
                <MicroBentoCard
                    label="Portal linked"
                    value={portalLinkedCount}
                    sublabel={`${portalPct}% with login accounts`}
                    visual="progress"
                    progress={portalPct}
                />
            </div>

            {/* Toolbar: Department & Status filters + Table/Cards switcher */}
            <div className="ent-card p-3 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-2.5 flex-1 min-w-0">
                    <CustomSelect
                        options={[
                            { label: 'All departments', value: '' },
                            ...departments.map((dept) => ({ label: dept.name, value: dept.id })),
                        ]}
                        value={filters.departmentId}
                        onChange={(val) => setFilters({ ...filters, departmentId: val })}
                        className="min-w-[170px]"
                    />

                    <CustomSelect
                        options={[
                            { label: 'All statuses', value: '' },
                            { label: 'Active', value: 'active' },
                            { label: 'On leave', value: 'on-leave' },
                            { label: 'Inactive', value: 'inactive' },
                            { label: 'Terminated', value: 'terminated' },
                        ]}
                        value={filters.status}
                        onChange={(val) => setFilters({ ...filters, status: val })}
                        className="min-w-[150px]"
                    />

                    {(filters.departmentId || filters.status || searchQuery) && (
                        <button
                            type="button"
                            onClick={() => {
                                setFilters({ departmentId: '', status: '' });
                                setSearchQuery('');
                            }}
                            className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a] px-2"
                        >
                            Clear filters
                        </button>
                    )}
                </div>

                <div className="flex items-center gap-2.5">
                    <span className="ent-badge ent-badge-success tabular-nums">
                        <span className="w-1.5 h-1.5 rounded-full bg-[#16a34a]" aria-hidden="true" />
                        {activeCount} active
                    </span>

                    <div role="group" aria-label="Layout view" className="ent-seg-tabs">
                        <button
                            type="button"
                            data-active={viewMode === 'table'}
                            aria-pressed={viewMode === 'table'}
                            onClick={() => setViewMode('table')}
                            className="ent-seg-tab inline-flex items-center gap-1"
                        >
                            <List size={12.5} /> Table
                        </button>
                        <button
                            type="button"
                            data-active={viewMode === 'cards'}
                            aria-pressed={viewMode === 'cards'}
                            onClick={() => setViewMode('cards')}
                            className="ent-seg-tab inline-flex items-center gap-1"
                        >
                            <LayoutGrid size={12.5} /> Cards
                        </button>
                    </div>
                </div>
            </div>

            {loading ? (
                <EmployeeListSkeleton />
            ) : employees.length === 0 ? (
                <EmptyState
                    icon={Users}
                    title="No employees found"
                    description="Try clearing your search or filters, or add a new team member."
                />
            ) : viewMode === 'table' ? (
                <div className="ent-card overflow-hidden">
                    <div className="ent-table-container">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Employee</th>
                                    <th className="text-left">Department</th>
                                    <th className="text-left">Role</th>
                                    <th className="text-left">Type</th>
                                    <th className="text-center">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {employees.map((emp) => (
                                    <tr key={emp.id} className="group">
                                        <td>
                                            <Link href={`/hrms/employees/${emp.id}`} className="flex items-center gap-3 min-w-0 group/link">
                                                <div className="w-8 h-8 rounded-full bg-[#111827] text-white flex items-center justify-center text-[11px] font-semibold shrink-0">
                                                    {emp.firstName?.[0]}{emp.lastName?.[0]}
                                                </div>
                                                <div className="min-w-0">
                                                    <div className="flex items-center gap-1.5">
                                                        <span className="text-[13px] font-medium text-[#0f172a] group-hover/link:underline truncate">
                                                            {emp.firstName} {emp.lastName}
                                                        </span>
                                                        {emp.userId && (
                                                            <span title="Linked user account" className="inline-flex shrink-0">
                                                                <Shield size={11.5} className="text-[#1d4ed8]" />
                                                            </span>
                                                        )}
                                                    </div>
                                                    <p className="text-[11.5px] text-[#64748b] truncate">
                                                        {emp.email || emp.employeeId || `#${emp.id.slice(-6)}`}
                                                    </p>
                                                </div>
                                            </Link>
                                        </td>
                                        <td>
                                            <span className="ent-badge ent-badge-neutral">
                                                {emp.department?.name || 'Unassigned'}
                                            </span>
                                        </td>
                                        <td className="text-[12.5px] text-[#334155]">
                                            {emp.position?.title || '—'}
                                        </td>
                                        <td className="text-[12px] text-[#64748b]">
                                            {formatEmploymentType(emp.employmentType)}
                                        </td>
                                        <td className="text-center">
                                            <span className={`ent-badge ${statusBadgeClass(emp.status)}`}>
                                                {formatStatusLabel(emp.status)}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            <div className="inline-flex items-center justify-end gap-1.5">
                                                <Link
                                                    href={`/hrms/employees/${emp.id}`}
                                                    className="btn-secondary h-7 px-3 text-[11.5px] gap-1"
                                                >
                                                    View <ArrowUpRight size={12} />
                                                </Link>
                                                {can('Employee', 'delete') && emp.userId !== user?.id && (
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowDeleteConfirm(emp.id)}
                                                        className="w-7 h-7 rounded-lg inline-flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                                        title="Delete employee"
                                                        aria-label={`Delete ${emp.firstName} ${emp.lastName}`}
                                                    >
                                                        <Trash2 size={13} />
                                                    </button>
                                                )}
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {employees.map((emp) => (
                        <div key={emp.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4 group">
                            <div className="space-y-3">
                                <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-3 min-w-0">
                                        <div className="h-10 w-10 rounded-full bg-[#111827] flex items-center justify-center text-[12px] font-semibold text-white shrink-0">
                                            {emp.firstName?.[0]}{emp.lastName?.[0]}
                                        </div>
                                        <div className="min-w-0">
                                            <h3 className="text-[14px] font-semibold text-[#0f172a] truncate">
                                                {emp.firstName} {emp.lastName}
                                            </h3>
                                            <p className="text-[11.5px] text-[#64748b] truncate">
                                                {emp.position?.title || 'No role assigned'}
                                            </p>
                                        </div>
                                    </div>
                                    <span className={`ent-badge shrink-0 ${statusBadgeClass(emp.status)}`}>
                                        {formatStatusLabel(emp.status)}
                                    </span>
                                </div>

                                <div className="flex flex-wrap items-center gap-1.5">
                                    <span className="ent-badge ent-badge-info">
                                        {emp.department?.name || 'Unassigned'}
                                    </span>
                                    <span className="ent-badge ent-badge-neutral">
                                        {formatEmploymentType(emp.employmentType)}
                                    </span>
                                </div>
                            </div>

                            <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06]">
                                <Link
                                    href={`/hrms/employees/${emp.id}`}
                                    className="btn-secondary h-8 px-3 text-[12px] gap-1"
                                >
                                    View profile <ArrowUpRight size={12} />
                                </Link>

                                <div className="flex items-center gap-1">
                                    {emp.userId && (
                                        <span className="w-7 h-7 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center" title="System user linked">
                                            <Shield size={12} />
                                        </span>
                                    )}
                                    {can('Employee', 'delete') && emp.userId !== user?.id && (
                                        <button
                                            type="button"
                                            onClick={() => setShowDeleteConfirm(emp.id)}
                                            className="w-7 h-7 rounded-full flex items-center justify-center text-[#94a3b8] hover:text-[#be123c] hover:bg-[#fdecec] transition-colors"
                                            title="Delete employee"
                                        >
                                            <Trash2 size={13} />
                                        </button>
                                    )}
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Remove employee"
                message="This will remove the employee record from the directory. This action cannot be undone."
                type="danger"
                confirmText="Remove employee"
            />

            <BulkImportModal
                isOpen={showBulkImport}
                onClose={() => setShowBulkImport(false)}
                onSuccess={loadData}
            />
        </div>
    );
}
