'use client';

import { useState, useEffect } from 'react';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import api from '@/lib/api';
import { departmentsApi, employeesApi } from '@/lib/api/hrms';
import { Search, CheckSquare, Square, Save, Users, Layers } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';

export default function BulkAssignPage() {
    const toast = useToast();
    const [loading, setLoading] = useState(true);
    const [employees, setEmployees] = useState<any[]>([]);
    const [departments, setDepartments] = useState<any[]>([]);
    const [templates, setTemplates] = useState<any[]>([]);

    // Filters
    const [deptFilter, setDeptFilter] = useState('');
    const [searchQuery, setSearchQuery] = useState('');

    // Selection
    const [selectedEmpIds, setSelectedEmpIds] = useState<Set<string>>(new Set());

    // Modal
    const [showModal, setShowModal] = useState(false);
    const [selectedTemplate, setSelectedTemplate] = useState('');
    const [assigning, setAssigning] = useState(false);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [empsRes, deptsRes, templatesRes] = await Promise.all([
                api.get('/employees?status=active'), // Only active employees
                departmentsApi.getAll(),
                api.get('/payroll/templates')
            ]);
            setEmployees(empsRes.data);
            setDepartments(deptsRes);
            setTemplates(templatesRes.data);
        } catch (error) {
            console.error(error);
            toast.error('Failed to load data');
        } finally {
            setLoading(false);
        }
    };

    // Filter Logic
    const filteredEmployees = employees.filter(emp => {
        const matchDept = deptFilter ? emp.departmentId === deptFilter : true;
        const matchSearch = searchQuery ? (
            emp.firstName.toLowerCase().includes(searchQuery.toLowerCase()) ||
            emp.lastName.toLowerCase().includes(searchQuery.toLowerCase()) ||
            emp.employeeId.toLowerCase().includes(searchQuery.toLowerCase())
        ) : true;
        return matchDept && matchSearch;
    });

    const toggleSelection = (id: string) => {
        const newSet = new Set(selectedEmpIds);
        if (newSet.has(id)) {
            newSet.delete(id);
        } else {
            newSet.add(id);
        }
        setSelectedEmpIds(newSet);
    };

    const toggleAll = () => {
        if (selectedEmpIds.size === filteredEmployees.length) {
            setSelectedEmpIds(new Set());
        } else {
            const newSet = new Set(filteredEmployees.map(e => e.id));
            setSelectedEmpIds(newSet);
        }
    };

    const handleAssign = async () => {
        if (!selectedTemplate) {
            toast.warning('Please select a template');
            return;
        }

        try {
            setAssigning(true);
            await api.post('/payroll/structure/bulk-assign', {
                templateId: selectedTemplate,
                employeeIds: Array.from(selectedEmpIds)
            });
            toast.success(`Template assigned to ${selectedEmpIds.size} employees`);
            setShowModal(false);
            setSelectedEmpIds(new Set());
            setSelectedTemplate('');
        } catch (error: any) {
            toast.error(error.response?.data?.error || 'Assignment failed');
        } finally {
            setAssigning(false);
        }
    };

    if (loading) return <LoadingSpinner />;

    return (
        <div className="space-y-5 pb-12">
            <PageHeader
                title="Bulk structure assignment"
                subtitle="Apply salary templates to multiple employees at once"
                icon={Layers}
                actions={
                    <button
                        type="button"
                        onClick={() => setShowModal(true)}
                        disabled={selectedEmpIds.size === 0}
                        className="btn-primary gap-1.5 whitespace-nowrap"
                    >
                        <Layers size={14} aria-hidden="true" />
                        Assign template ({selectedEmpIds.size})
                    </button>
                }
            />

            {/* Filters */}
            <div className="ent-card p-3 flex flex-col md:flex-row gap-3 items-center">
                <div className="relative flex-1 w-full">
                    <Search size={14} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-[#64748b]" aria-hidden="true" />
                    <input
                        type="text"
                        placeholder="Search by employee ID or name…"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        className="ent-input w-full pl-9 h-9"
                    />
                </div>
                <div className="w-full md:w-64">
                    <CustomSelect
                        options={[{ label: 'All departments', value: '' }, ...departments.map(d => ({ label: d.name, value: d.id }))]}
                        value={deptFilter}
                        onChange={setDeptFilter}
                        placeholder="Filter by department"
                        ariaLabel="Filter by department"
                    />
                </div>
            </div>

            {/* Table */}
            <div className="ent-card overflow-hidden">
                <div className="ent-table-container">
                    <table className="ent-table w-full text-left">
                        <thead>
                            <tr>
                                <th className="w-10">
                                    <button type="button" onClick={toggleAll} aria-label="Select all employees" className="text-[#64748b] hover:text-[#0f172a]">
                                        {selectedEmpIds.size > 0 && selectedEmpIds.size === filteredEmployees.length ? <CheckSquare size={16} /> : <Square size={16} />}
                                    </button>
                                </th>
                                <th>Employee</th>
                                <th>Department</th>
                                <th>Designation</th>
                                <th>Status</th>
                            </tr>
                        </thead>
                        <tbody>
                            {filteredEmployees.length === 0 ? (
                                <tr>
                                    <td colSpan={5} className="py-12 text-center text-[12.5px] text-[#64748b]">No employees found</td>
                                </tr>
                            ) : (
                                filteredEmployees.map(emp => (
                                    <tr key={emp.id} className={selectedEmpIds.has(emp.id) ? 'bg-[#e8f2ff]/40' : ''}>
                                        <td>
                                            <button
                                                type="button"
                                                onClick={() => toggleSelection(emp.id)}
                                                aria-label={`Select ${emp.firstName} ${emp.lastName}`}
                                                className={selectedEmpIds.has(emp.id) ? 'text-[#1d4ed8]' : 'text-[#94a3b8] hover:text-[#0f172a]'}
                                            >
                                                {selectedEmpIds.has(emp.id) ? <CheckSquare size={16} /> : <Square size={16} />}
                                            </button>
                                        </td>
                                        <td>
                                            <div>
                                                <p className="text-[13px] font-medium text-[#0f172a]">{emp.firstName} {emp.lastName}</p>
                                                <p className="text-[11.5px] text-[#64748b] font-mono">{emp.employeeId}</p>
                                            </div>
                                        </td>
                                        <td>
                                            <span className="text-[12.5px] text-[#334155]">{emp.department?.name || '—'}</span>
                                        </td>
                                        <td>
                                            <span className="text-[12.5px] text-[#475569]">{emp.position?.title || '—'}</span>
                                        </td>
                                        <td>
                                            <span className={`ent-badge capitalize ${emp.status === 'active' ? 'ent-badge-success' : 'ent-badge-neutral'}`}>
                                                {emp.status}
                                            </span>
                                        </td>
                                    </tr>
                                ))
                            )}
                        </tbody>
                    </table>
                </div>
            </div>

            {/* Assignment Modal */}
            <Dialog
                isOpen={showModal}
                onClose={() => setShowModal(false)}
                title="Assign salary template"
                maxWidth="md"
            >
                <div className="space-y-4">
                    <div className="ent-hero-tint rounded-xl p-4 flex items-start gap-3">
                        <div className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0" aria-hidden="true">
                            <Users size={15} />
                        </div>
                        <div>
                            <p className="text-[13px] font-semibold text-[#0f172a]">Selected employees: {selectedEmpIds.size}</p>
                            <p className="text-[12px] text-[#64748b] mt-0.5">Existing salary structures for these employees will be replaced.</p>
                        </div>
                    </div>

                    <div className="ent-form-group">
                        <CustomSelect
                            label="Salary template"
                            options={[{ label: 'Select template', value: '' }, ...templates.map(t => ({ label: t.name, value: t.id }))]}
                            value={selectedTemplate}
                            onChange={setSelectedTemplate}
                            className="w-full"
                        />
                    </div>
                </div>
                <div className="mt-6 pt-4 border-t border-slate-900/[0.06] flex justify-end gap-2.5">
                    <button type="button" onClick={() => setShowModal(false)} className="btn-secondary whitespace-nowrap">Cancel</button>
                    <button type="button" onClick={handleAssign} disabled={assigning} className="btn-primary gap-1.5 whitespace-nowrap">
                        {assigning ? <LoadingSpinner size="sm" /> : <Save size={14} aria-hidden="true" />}
                        Assign template
                    </button>
                </div>
            </Dialog>
        </div>
    );
}
