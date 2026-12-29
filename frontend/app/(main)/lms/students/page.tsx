'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { studentApi, Student } from '@/lib/api/lms';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Plus, Users, Search, Filter, Trash2, Edit2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import api from '@/lib/api';
import { formatDate } from '@/lib/format';

export default function StudentsPage() {
    const toast = useToast();
    const [students, setStudents] = useState<Student[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('');
    const [employees, setEmployees] = useState<any[]>([]);
    const [onboardType, setOnboardType] = useState<'new' | 'employee'>('new');
    const [selectedEmployeeId, setSelectedEmployeeId] = useState('');

    // Modal states
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingStudent, setEditingStudent] = useState<Student | null>(null);
    const [formData, setFormData] = useState({
        studentId: '',
        firstName: '',
        lastName: '',
        email: '',
        phone: '',
        dateOfBirth: '',
        status: 'active' as 'active' | 'inactive',
        createAccount: false,
        password: ''
    });

    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        loadStudents();
        loadEmployees();
    }, []);

    const loadEmployees = async () => {
        try {
            const res = await api.get('/employees');
            setEmployees(res.data || []);
        } catch (error) {
            console.error('Failed to load employees:', error);
        }
    };

    const loadStudents = async () => {
        try {
            setLoading(true);
            const res = await studentApi.list();
            setStudents(res.data || []);
        } catch (error) {
            console.error('Failed to load students:', error);
            toast.error('Failed to load students');
        } finally {
            setLoading(false);
        }
    };

    const handleOpenModal = (student?: Student) => {
        if (student) {
            setEditingStudent(student);
            setOnboardType('new');
            setSelectedEmployeeId('');
            setFormData({
                studentId: student.studentId || '',
                firstName: student.firstName || '',
                lastName: student.lastName || '',
                email: student.email || '',
                phone: student.phone || '',
                dateOfBirth: student.dateOfBirth ? new Date(student.dateOfBirth).toISOString().split('T')[0] : '',
                status: student.status || 'active',
                createAccount: false,
                password: ''
            });
        } else {
            setEditingStudent(null);
            setOnboardType('new');
            setSelectedEmployeeId('');
            setFormData({
                studentId: `STUD-${Math.floor(1000 + Math.random() * 9000)}`,
                firstName: '',
                lastName: '',
                email: '',
                phone: '',
                dateOfBirth: '',
                status: 'active',
                createAccount: true,
                password: 'password123'
            });
        }
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        setEditingStudent(null);
    };

    const handleFormSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSubmitting(true);
            if (editingStudent) {
                await studentApi.update(editingStudent.id, {
                    studentId: formData.studentId,
                    firstName: formData.firstName,
                    lastName: formData.lastName,
                    email: formData.email,
                    phone: formData.phone || undefined,
                    dateOfBirth: formData.dateOfBirth || undefined,
                    status: formData.status,
                    createAccount: formData.createAccount,
                    password: formData.password || undefined
                });
                toast.success('Student profile updated');
            } else {
                await studentApi.create({
                    studentId: formData.studentId,
                    firstName: formData.firstName,
                    lastName: formData.lastName,
                    email: formData.email,
                    phone: formData.phone || undefined,
                    dateOfBirth: formData.dateOfBirth || undefined,
                    status: formData.status,
                    password: formData.createAccount ? formData.password : undefined,
                    employeeId: onboardType === 'employee' ? selectedEmployeeId : undefined
                });
                toast.success('Student added successfully');
            }
            handleCloseModal();
            loadStudents();
        } catch (error: any) {
            console.error('Failed to submit student form:', error);
            toast.error(error.response?.data?.error || 'Student registration failed');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await studentApi.delete(showDeleteConfirm);
            toast.success('Student deleted');
            loadStudents();
        } catch (error: any) {
            console.error('Delete failed:', error);
            toast.error(error.response?.data?.error || 'Failed to delete student');
        } finally {
            setShowDeleteConfirm(null);
        }
    };

    const filteredStudents = students.filter(student => {
        const matchesSearch =
            student.firstName.toLowerCase().includes(searchTerm.toLowerCase()) ||
            student.lastName.toLowerCase().includes(searchTerm.toLowerCase()) ||
            student.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
            (student.studentId && student.studentId.toLowerCase().includes(searchTerm.toLowerCase()));

        const matchesStatus = statusFilter === '' || student.status === statusFilter;

        return matchesSearch && matchesStatus;
    });

    return (
        <div className="flex flex-col gap-5 pb-12">
            <PageHeader
                title="Students"
                subtitle="Manage learners, profiles, and learning portal access"
                icon={Users}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                        <div className="flex-1 lg:w-64 relative">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            <input
                                type="text"
                                placeholder="Search student or ID..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="ent-input w-full pl-9 h-9"
                            />
                        </div>
                        <PermissionGuard module="Student" action="create">
                            <button
                                type="button"
                                onClick={() => handleOpenModal()}
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={14} aria-hidden="true" /> Add student
                            </button>
                        </PermissionGuard>
                    </div>
                }
            />

            {/* Filter Bar */}
            <div className="ent-card p-3 flex flex-wrap items-center gap-3">
                <div className="flex items-center gap-1.5 px-1 text-[12px] font-medium text-[#64748b]">
                    <Filter size={13} aria-hidden="true" />
                    <span>Filters</span>
                </div>
                <CustomSelect
                    options={[
                        { label: 'All statuses', value: '' },
                        { label: 'Active', value: 'active' },
                        { label: 'Inactive', value: 'inactive' }
                    ]}
                    value={statusFilter}
                    onChange={(val) => setStatusFilter(val)}
                    className="min-w-[160px]"
                    searchable={false}
                    ariaLabel="Filter by status"
                />

                <div className="ml-auto">
                    <span className="ent-badge ent-badge-info tabular-nums">
                        {filteredStudents.length} {filteredStudents.length === 1 ? 'student' : 'students'}
                    </span>
                </div>
            </div>

            {loading ? (
                <div className="ent-card flex items-center justify-center p-20 min-h-[300px]">
                    <LoadingSpinner />
                </div>
            ) : filteredStudents.length === 0 ? (
                <div className="ent-card border-dashed flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                        <Users className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="text-[14px] font-semibold text-[#0f172a]">No students found</p>
                    <p className="text-[12.5px] text-[#64748b] mt-1">Add a student or adjust your search criteria.</p>
                </div>
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Student ID</th>
                                    <th className="text-left">Name</th>
                                    <th className="text-left">Email</th>
                                    <th className="text-left">Phone</th>
                                    <th className="text-left">Date of birth</th>
                                    <th className="text-center">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredStudents.map((student) => {
                                    const initials = `${student.firstName?.[0] || ''}${student.lastName?.[0] || ''}`.toUpperCase() || '?';
                                    return (
                                        <tr key={student.id} className="group">
                                            <td className="font-mono text-[12px] font-semibold text-[#0f172a]">{student.studentId}</td>
                                            <td>
                                                <div className="flex items-center gap-2.5">
                                                    <div className="w-8 h-8 rounded-full bg-[#111827] text-white flex items-center justify-center text-[11px] font-medium shrink-0">
                                                        {initials}
                                                    </div>
                                                    <span className="font-semibold text-[#0f172a]">
                                                        {student.firstName} {student.lastName}
                                                    </span>
                                                </div>
                                            </td>
                                            <td className="text-[#475569]">{student.email}</td>
                                            <td className="text-[#475569] font-mono text-[12px] tabular-nums">{student.phone || '—'}</td>
                                            <td className="text-[#475569] tabular-nums">{student.dateOfBirth ? formatDate(student.dateOfBirth) : '—'}</td>
                                            <td className="text-center">
                                                <span className={`ent-badge capitalize ${
                                                    student.status === 'active' ? 'ent-badge-success' : 'ent-badge-neutral'
                                                }`}>
                                                    {student.status}
                                                </span>
                                            </td>
                                            <td className="text-right">
                                                <div className="flex items-center justify-end gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
                                                    <PermissionGuard module="Student" action="update">
                                                        <button
                                                            type="button"
                                                            onClick={() => handleOpenModal(student)}
                                                            className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center transition-colors"
                                                            title="Edit student"
                                                            aria-label={`Edit ${student.firstName} ${student.lastName}`}
                                                        >
                                                            <Edit2 size={13.5} aria-hidden="true" />
                                                        </button>
                                                    </PermissionGuard>
                                                    <PermissionGuard module="Student" action="delete">
                                                        <button
                                                            type="button"
                                                            onClick={() => setShowDeleteConfirm(student.id)}
                                                            className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                                            title="Delete student"
                                                            aria-label={`Delete ${student.firstName} ${student.lastName}`}
                                                        >
                                                            <Trash2 size={13.5} aria-hidden="true" />
                                                        </button>
                                                    </PermissionGuard>
                                                </div>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Create/Edit Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={handleCloseModal}
                title={editingStudent ? 'Edit student' : 'Add student'}
                subtitle="Configure learner profile and portal credentials"
                maxWidth="lg"
            >
                <form onSubmit={handleFormSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {!editingStudent && (
                            <div className="ent-form-group sm:col-span-2">
                                <CustomSelect
                                    label="Registration type"
                                    options={[
                                        { label: 'Register new external learner', value: 'new' },
                                        { label: 'Link existing company employee', value: 'employee' }
                                    ]}
                                    value={onboardType}
                                    onChange={(val) => {
                                        setOnboardType(val as 'new' | 'employee');
                                        setSelectedEmployeeId('');
                                        if (val === 'employee') {
                                            setFormData(prev => ({
                                                ...prev,
                                                firstName: '',
                                                lastName: '',
                                                email: '',
                                                phone: '',
                                                dateOfBirth: '',
                                                createAccount: false
                                            }));
                                        } else {
                                            setFormData(prev => ({
                                                ...prev,
                                                createAccount: true,
                                                password: 'password123'
                                            }));
                                        }
                                    }}
                                    searchable={false}
                                />
                            </div>
                        )}

                        {!editingStudent && onboardType === 'employee' && (
                            <div className="ent-form-group sm:col-span-2">
                                <CustomSelect
                                    label="Select employee *"
                                    options={employees.map(emp => ({
                                        label: `${emp.firstName} ${emp.lastName} (${emp.email})`,
                                        value: emp.id
                                    }))}
                                    value={selectedEmployeeId}
                                    onChange={(val) => {
                                        setSelectedEmployeeId(val);
                                        const emp = employees.find(e => e.id === val);
                                        if (emp) {
                                            setFormData(prev => ({
                                                ...prev,
                                                firstName: emp.firstName,
                                                lastName: emp.lastName,
                                                email: emp.email,
                                                phone: emp.phone || '',
                                                dateOfBirth: emp.dateOfBirth ? new Date(emp.dateOfBirth).toISOString().split('T')[0] : '',
                                            }));
                                        }
                                    }}
                                />
                            </div>
                        )}

                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Student ID <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                className="ent-input font-mono"
                                required
                                placeholder="e.g. STUD-001"
                                value={formData.studentId}
                                onChange={(e) => setFormData({ ...formData, studentId: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">First name <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                className="ent-input"
                                required
                                placeholder="Enter first name"
                                value={formData.firstName}
                                disabled={!editingStudent && onboardType === 'employee'}
                                onChange={(e) => setFormData({ ...formData, firstName: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Last name <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                className="ent-input"
                                required
                                placeholder="Enter last name"
                                value={formData.lastName}
                                disabled={!editingStudent && onboardType === 'employee'}
                                onChange={(e) => setFormData({ ...formData, lastName: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Email address <span className="text-[#be123c]">*</span></label>
                            <input
                                type="email"
                                className="ent-input"
                                required
                                placeholder="Enter email address"
                                value={formData.email}
                                disabled={!editingStudent && onboardType === 'employee'}
                                onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Phone number</label>
                            <input
                                type="text"
                                className="ent-input"
                                placeholder="Enter phone number"
                                value={formData.phone}
                                disabled={!editingStudent && onboardType === 'employee'}
                                onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Date of birth</label>
                            <input
                                type="date"
                                className="ent-input tabular-nums"
                                value={formData.dateOfBirth}
                                disabled={!editingStudent && onboardType === 'employee'}
                                onChange={(e) => setFormData({ ...formData, dateOfBirth: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <CustomSelect
                                label="Status"
                                options={[
                                    { label: 'Active', value: 'active' },
                                    { label: 'Inactive', value: 'inactive' }
                                ]}
                                value={formData.status}
                                onChange={(val) => setFormData({ ...formData, status: val as any })}
                                searchable={false}
                            />
                        </div>

                        {!editingStudent && onboardType === 'new' && (
                            <div className="sm:col-span-2 border-t border-slate-900/[0.06] pt-3.5 space-y-3">
                                <label className="flex items-center gap-2 cursor-pointer">
                                    <input
                                        type="checkbox"
                                        id="createAccount"
                                        checked={formData.createAccount}
                                        onChange={(e) => setFormData({ ...formData, createAccount: e.target.checked })}
                                        className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                    />
                                    <span className="text-[12.5px] font-medium text-[#0f172a]">Create portal login account</span>
                                </label>

                                {formData.createAccount && (
                                    <div className="ent-form-group">
                                        <label className="ent-label">Portal password <span className="text-[#be123c]">*</span></label>
                                        <input
                                            type="password"
                                            className="ent-input"
                                            required={formData.createAccount}
                                            placeholder="Enter login password"
                                            value={formData.password}
                                            onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                                        />
                                    </div>
                                )}
                            </div>
                        )}
                    </div>

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button
                            type="button"
                            onClick={handleCloseModal}
                            className="btn-secondary"
                        >
                            Cancel
                        </button>
                        <button
                            type="submit"
                            disabled={submitting}
                            className="btn-primary"
                        >
                            {submitting ? 'Saving…' : editingStudent ? 'Save changes' : 'Add student'}
                        </button>
                    </div>
                </form>
            </Dialog>

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Delete student"
                message="Are you sure you want to delete this student and all linked enrollments? This action cannot be undone."
                type="danger"
                confirmText="Delete student"
            />
        </div>
    );
}
