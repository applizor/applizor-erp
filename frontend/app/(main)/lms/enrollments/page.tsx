'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { enrollmentApi, studentApi, courseApi, CourseEnrollment, Student, Course } from '@/lib/api/lms';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Plus, BookOpen, Filter, Trash2, Edit2 } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { formatDate } from '@/lib/format';

export default function EnrollmentsPage() {
    const toast = useToast();

    const [enrollments, setEnrollments] = useState<CourseEnrollment[]>([]);
    const [students, setStudents] = useState<Student[]>([]);
    const [courses, setCourses] = useState<Course[]>([]);

    const [loading, setLoading] = useState(true);
    const [studentFilter, setStudentFilter] = useState('');
    const [courseFilter, setCourseFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');

    // Modal states
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingEnrollment, setEditingEnrollment] = useState<CourseEnrollment | null>(null);
    const [formData, setFormData] = useState({
        studentId: '',
        courseId: '',
        enrollmentDate: '',
        status: 'active' as 'active' | 'completed' | 'dropped',
        progress: 0,
        grade: '',
        score: ''
    });

    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [enrollRes, studentRes, courseRes] = await Promise.all([
                enrollmentApi.list(),
                studentApi.list(),
                courseApi.list()
            ]);
            setEnrollments(enrollRes.data || []);
            setStudents(studentRes.data || []);
            setCourses(courseRes.data || []);
        } catch (error) {
            console.error('Failed to load enrollments data:', error);
            toast.error('Failed to load enrollments');
        } finally {
            setLoading(false);
        }
    };

    const handleOpenModal = (enrollment?: CourseEnrollment) => {
        if (enrollment) {
            setEditingEnrollment(enrollment);
            setFormData({
                studentId: enrollment.studentId || '',
                courseId: enrollment.courseId || '',
                enrollmentDate: enrollment.enrollmentDate ? new Date(enrollment.enrollmentDate).toISOString().split('T')[0] : '',
                status: enrollment.status || 'active',
                progress: enrollment.progress || 0,
                grade: enrollment.grade || '',
                score: enrollment.score || ''
            });
        } else {
            setEditingEnrollment(null);
            setFormData({
                studentId: '',
                courseId: '',
                enrollmentDate: new Date().toISOString().split('T')[0],
                status: 'active',
                progress: 0,
                grade: '',
                score: ''
            });
        }
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        setEditingEnrollment(null);
    };

    const handleFormSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSubmitting(true);
            if (editingEnrollment) {
                await enrollmentApi.update(editingEnrollment.id, {
                    ...formData,
                    progress: Number(formData.progress)
                });
                toast.success('Enrollment updated');
            } else {
                await enrollmentApi.create({
                    ...formData,
                    progress: Number(formData.progress)
                });
                toast.success('Student enrolled successfully');
            }
            handleCloseModal();
            loadData();
        } catch (error: any) {
            console.error('Failed to submit enrollment:', error);
            toast.error(error.response?.data?.error || 'Failed to save enrollment');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await enrollmentApi.delete(showDeleteConfirm);
            toast.success('Enrollment removed');
            loadData();
        } catch (error: any) {
            console.error('Delete failed:', error);
            toast.error(error.response?.data?.error || 'Failed to remove enrollment');
        } finally {
            setShowDeleteConfirm(null);
        }
    };

    const filteredEnrollments = enrollments.filter(item => {
        const matchesStudent = studentFilter === '' || item.studentId === studentFilter;
        const matchesCourse = courseFilter === '' || item.courseId === courseFilter;
        const matchesStatus = statusFilter === '' || item.status === statusFilter;

        return matchesStudent && matchesCourse && matchesStatus;
    });

    return (
        <div className="flex flex-col gap-5 pb-12">
            <PageHeader
                title="Enrollments"
                subtitle="Assign students to courses and track completion progress"
                icon={BookOpen}
                actions={
                    <PermissionGuard module="CourseEnrollment" action="create">
                        <button
                            type="button"
                            onClick={() => handleOpenModal()}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Enroll student
                        </button>
                    </PermissionGuard>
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
                        { label: 'All students', value: '' },
                        ...students.map(s => ({ label: `${s.firstName} ${s.lastName}`, value: s.id }))
                    ]}
                    value={studentFilter}
                    onChange={(val) => setStudentFilter(val)}
                    className="min-w-[180px]"
                    ariaLabel="Filter by student"
                />

                <CustomSelect
                    options={[
                        { label: 'All courses', value: '' },
                        ...courses.map(c => ({ label: c.title, value: c.id }))
                    ]}
                    value={courseFilter}
                    onChange={(val) => setCourseFilter(val)}
                    className="min-w-[180px]"
                    ariaLabel="Filter by course"
                />

                <CustomSelect
                    options={[
                        { label: 'All statuses', value: '' },
                        { label: 'Active', value: 'active' },
                        { label: 'Completed', value: 'completed' },
                        { label: 'Dropped', value: 'dropped' }
                    ]}
                    value={statusFilter}
                    onChange={(val) => setStatusFilter(val)}
                    className="min-w-[150px]"
                    searchable={false}
                    ariaLabel="Filter by status"
                />

                <div className="ml-auto">
                    <span className="ent-badge ent-badge-info tabular-nums">
                        {filteredEnrollments.filter(e => e.status === 'active').length} active
                    </span>
                </div>
            </div>

            {loading ? (
                <div className="ent-card flex items-center justify-center p-20 min-h-[300px]">
                    <LoadingSpinner />
                </div>
            ) : filteredEnrollments.length === 0 ? (
                <div className="ent-card border-dashed flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                        <BookOpen className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="text-[14px] font-semibold text-[#0f172a]">No enrollments found</p>
                    <p className="text-[12.5px] text-[#64748b] mt-1">Enroll a student in a course or adjust your filters.</p>
                </div>
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="overflow-x-auto">
                        <table className="ent-table">
                            <thead>
                                <tr>
                                    <th className="text-left">Student</th>
                                    <th className="text-left">Course</th>
                                    <th className="text-left">Enrolled on</th>
                                    <th className="text-center">Progress</th>
                                    <th className="text-center">Grade / score</th>
                                    <th className="text-center">Status</th>
                                    <th className="text-right">Actions</th>
                                </tr>
                            </thead>
                            <tbody>
                                {filteredEnrollments.map((item) => (
                                    <tr key={item.id} className="group">
                                        <td>
                                            <div className="font-semibold text-[#0f172a]">
                                                {item.student ? `${item.student.firstName} ${item.student.lastName}` : 'Unknown student'}
                                            </div>
                                            {item.student?.studentId && (
                                                <div className="text-[11.5px] font-mono text-[#64748b]">{item.student.studentId}</div>
                                            )}
                                        </td>
                                        <td>
                                            <div className="font-medium text-[#0f172a]">{item.course?.title || 'Unknown course'}</div>
                                            {item.course?.code && (
                                                <div className="text-[11.5px] text-[#64748b] font-mono">{item.course.code}</div>
                                            )}
                                        </td>
                                        <td className="text-[#475569] tabular-nums">
                                            {item.enrollmentDate ? formatDate(item.enrollmentDate) : '—'}
                                        </td>
                                        <td>
                                            <div className="flex flex-col items-center justify-center gap-1">
                                                <span className="text-[12px] font-semibold text-[#0f172a] tabular-nums">{item.progress || 0}%</span>
                                                <div className="w-20 h-1.5 bg-slate-900/[0.08] rounded-full overflow-hidden">
                                                    <div
                                                        className="bg-[#111827] h-full rounded-full transition-all"
                                                        style={{ width: `${item.progress || 0}%` }}
                                                    />
                                                </div>
                                            </div>
                                        </td>
                                        <td className="text-center">
                                            {item.grade || item.score ? (
                                                <div className="inline-flex items-center gap-1.5">
                                                    <span className="font-semibold text-[#0f172a]">{item.grade || '—'}</span>
                                                    {item.score && <span className="text-[11.5px] text-[#64748b] tabular-nums">({item.score}%)</span>}
                                                </div>
                                            ) : (
                                                <span className="text-[#94a3b8]">—</span>
                                            )}
                                        </td>
                                        <td className="text-center">
                                            <span className={`ent-badge capitalize ${
                                                item.status === 'completed'
                                                    ? 'ent-badge-success'
                                                    : item.status === 'dropped'
                                                        ? 'ent-badge-danger'
                                                        : 'ent-badge-info'
                                            }`}>
                                                {item.status}
                                            </span>
                                        </td>
                                        <td className="text-right">
                                            <div className="flex items-center justify-end gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity">
                                                <PermissionGuard module="CourseEnrollment" action="update">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleOpenModal(item)}
                                                        className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center transition-colors"
                                                        title="Update progress"
                                                        aria-label="Edit enrollment"
                                                    >
                                                        <Edit2 size={13.5} aria-hidden="true" />
                                                    </button>
                                                </PermissionGuard>
                                                <PermissionGuard module="CourseEnrollment" action="delete">
                                                    <button
                                                        type="button"
                                                        onClick={() => setShowDeleteConfirm(item.id)}
                                                        className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                                        title="Remove enrollment"
                                                        aria-label="Remove enrollment"
                                                    >
                                                        <Trash2 size={13.5} aria-hidden="true" />
                                                    </button>
                                                </PermissionGuard>
                                            </div>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Create/Edit Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={handleCloseModal}
                title={editingEnrollment ? 'Update enrollment' : 'Enroll student'}
                subtitle="Assign a student to a course or update their progress"
                maxWidth="lg"
            >
                <form onSubmit={handleFormSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        {!editingEnrollment ? (
                            <>
                                <div className="ent-form-group sm:col-span-2">
                                    <CustomSelect
                                        label="Student"
                                        options={[
                                            { label: 'Select student', value: '' },
                                            ...students.map(s => ({
                                                label: `${s.firstName} ${s.lastName} (${s.studentId})`,
                                                value: s.id
                                            }))
                                        ]}
                                        value={formData.studentId}
                                        onChange={(val) => setFormData({ ...formData, studentId: val })}
                                    />
                                </div>
                                <div className="ent-form-group sm:col-span-2">
                                    <CustomSelect
                                        label="Course"
                                        options={[
                                            { label: 'Select course', value: '' },
                                            ...courses.map(c => ({
                                                label: `${c.title} (${c.code})`,
                                                value: c.id
                                            }))
                                        ]}
                                        value={formData.courseId}
                                        onChange={(val) => setFormData({ ...formData, courseId: val })}
                                    />
                                </div>
                            </>
                        ) : (
                            <div className="sm:col-span-2 bg-[#f8fafc] p-3.5 rounded-xl border border-slate-900/[0.06] space-y-0.5">
                                <div className="text-[11.5px] font-medium text-[#64748b]">Enrollment</div>
                                <div className="text-[14px] font-semibold text-[#0f172a]">
                                    {editingEnrollment.student ? `${editingEnrollment.student.firstName} ${editingEnrollment.student.lastName}` : 'Student'}
                                </div>
                                <div className="text-[12.5px] font-medium text-[#1d4ed8]">
                                    {editingEnrollment.course ? editingEnrollment.course.title : 'Course'}
                                </div>
                            </div>
                        )}

                        <div className="ent-form-group">
                            <label className="ent-label">Enrollment date <span className="text-[#be123c]">*</span></label>
                            <input
                                type="date"
                                className="ent-input tabular-nums"
                                required
                                value={formData.enrollmentDate}
                                onChange={(e) => setFormData({ ...formData, enrollmentDate: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <CustomSelect
                                label="Status"
                                options={[
                                    { label: 'Active', value: 'active' },
                                    { label: 'Completed', value: 'completed' },
                                    { label: 'Dropped', value: 'dropped' }
                                ]}
                                value={formData.status}
                                onChange={(val) => setFormData({ ...formData, status: val as any })}
                                searchable={false}
                            />
                        </div>

                        {editingEnrollment && (
                            <>
                                <div className="ent-form-group">
                                    <label className="ent-label">Progress (%)</label>
                                    <input
                                        type="number"
                                        min="0"
                                        max="100"
                                        className="ent-input tabular-nums"
                                        value={formData.progress}
                                        onChange={(e) => setFormData({ ...formData, progress: Number(e.target.value) })}
                                    />
                                </div>
                                <div className="grid grid-cols-2 gap-3">
                                    <div className="ent-form-group">
                                        <label className="ent-label">Grade</label>
                                        <input
                                            type="text"
                                            className="ent-input"
                                            placeholder="e.g. A+"
                                            value={formData.grade}
                                            onChange={(e) => setFormData({ ...formData, grade: e.target.value })}
                                        />
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Score (%)</label>
                                        <input
                                            type="text"
                                            className="ent-input tabular-nums"
                                            placeholder="e.g. 95"
                                            value={formData.score}
                                            onChange={(e) => setFormData({ ...formData, score: e.target.value })}
                                        />
                                    </div>
                                </div>
                            </>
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
                            {submitting ? 'Saving…' : editingEnrollment ? 'Save changes' : 'Enroll student'}
                        </button>
                    </div>
                </form>
            </Dialog>

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Remove enrollment"
                message="Are you sure you want to remove this student from the course? Their progress will be permanently deleted."
                type="danger"
                confirmText="Remove enrollment"
            />
        </div>
    );
}
