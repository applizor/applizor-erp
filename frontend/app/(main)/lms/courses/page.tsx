'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { courseApi, Course, enrollmentApi, CourseEnrollment } from '@/lib/api/lms';
import { employeesApi, Employee } from '@/lib/api/hrms';
import { auth } from '@/lib/auth';
import { PermissionGuard } from '@/components/PermissionGuard';
import { usePermission } from '@/hooks/usePermission';
import { Plus, BookOpen, Search, Filter, Clock, User, PlayCircle, ChevronRight } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import Link from 'next/link';

import dynamic from 'next/dynamic';
import { formatDate } from '@/lib/format';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-xl bg-slate-100" />,
});

const stripHtml = (html: string) => {
    if (!html) return '';
    return html.replace(/<[^>]*>/g, '');
};

// ─── STUDENT VIEW ───────────────────────────────────────────────────────────
function StudentCoursesView() {
    const toast = useToast();
    const [enrollments, setEnrollments] = useState<CourseEnrollment[]>([]);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        loadEnrollments();
    }, []);

    const loadEnrollments = async () => {
        try {
            const res = await enrollmentApi.list();
            setEnrollments(res.data || []);
        } catch {
            toast.error('Failed to load your courses');
        } finally {
            setLoading(false);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[300px]">
                <LoadingSpinner />
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-5 pb-12">
            <PageHeader
                title="My courses"
                subtitle="Your enrolled courses and learning progress"
                icon={BookOpen}
            />

            {enrollments.length === 0 ? (
                <div className="ent-card border-dashed flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                        <BookOpen className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="text-[14px] font-semibold text-[#0f172a]">No courses enrolled</p>
                    <p className="text-[12.5px] text-[#64748b] mt-1">Contact your administrator for course enrollment.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {enrollments.map(enrollment => (
                        <Link
                            key={enrollment.id}
                            href={`/lms/courses/${enrollment.courseId}/classroom`}
                            className="ent-card ent-card-interactive p-5 group flex flex-col justify-between gap-4"
                        >
                            <div>
                                <div className="flex justify-between items-start mb-3">
                                    <div className="w-10 h-10 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center group-hover:bg-[#111827] group-hover:text-white transition-colors">
                                        <PlayCircle size={18} aria-hidden="true" />
                                    </div>
                                    <span className={`ent-badge capitalize ${
                                        enrollment.status === 'completed'
                                            ? 'ent-badge-success'
                                            : enrollment.status === 'active'
                                                ? 'ent-badge-info'
                                                : 'ent-badge-neutral'
                                    }`}>
                                        {enrollment.status}
                                    </span>
                                </div>
                                <h3 className="text-[15.5px] font-semibold text-[#0f172a] leading-snug mb-1">
                                    {enrollment.course?.title || 'Untitled course'}
                                </h3>
                                <p className="text-[12px] text-[#64748b] tabular-nums">
                                    Enrolled {formatDate(enrollment.enrollmentDate)}
                                </p>
                            </div>
                            <div className="space-y-3">
                                <div>
                                    <div className="flex justify-between items-center mb-1.5">
                                        <span className="text-[12px] font-medium text-[#64748b]">Progress</span>
                                        <span className="text-[12px] font-semibold text-[#0f172a] tabular-nums">{enrollment.progress || 0}%</span>
                                    </div>
                                    <div className="w-full h-1.5 bg-slate-900/[0.08] rounded-full overflow-hidden">
                                        <div
                                            className={`h-full rounded-full transition-all duration-500 ${
                                                enrollment.status === 'completed' ? 'bg-[#15803d]' : 'bg-[#111827]'
                                            }`}
                                            style={{ width: `${enrollment.progress || 0}%` }}
                                        />
                                    </div>
                                </div>
                                <div className="flex items-center justify-between pt-2 border-t border-slate-900/[0.06]">
                                    {enrollment.grade ? (
                                        <span className="ent-badge ent-badge-success">
                                            Grade: {enrollment.grade}
                                        </span>
                                    ) : <span />}
                                    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-[#0f172a]">
                                        Open classroom <ChevronRight size={13} aria-hidden="true" />
                                    </span>
                                </div>
                            </div>
                        </Link>
                    ))}
                </div>
            )}
        </div>
    );
}

// ─── ADMIN / INSTRUCTOR VIEW ────────────────────────────────────────────────

export default function CoursesPage() {
    const { user } = usePermission();
    const currentUser = user ?? auth.getUser();
    const isStudent = currentUser?.roles?.some((r: any) => {
        const name = typeof r === 'string' ? r : r?.role?.name ?? r?.name;
        return typeof name === 'string' && name.toLowerCase() === 'student';
    });

    if (isStudent) return <StudentCoursesView />;
    return <AdminCoursesView />;
}

function AdminCoursesView() {
    const toast = useToast();

    const [courses, setCourses] = useState<Course[]>([]);
    const [instructors, setInstructors] = useState<Employee[]>([]);
    const [loading, setLoading] = useState(true);
    const [searchTerm, setSearchTerm] = useState('');
    const [statusFilter, setStatusFilter] = useState('');

    // Modal states
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingCourse, setEditingCourse] = useState<Course | null>(null);
    const [formData, setFormData] = useState({
        code: '',
        title: '',
        description: '',
        duration: '',
        instructorId: '',
        status: 'active' as 'active' | 'inactive'
    });

    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [courseRes, employeeRes] = await Promise.all([
                courseApi.list(),
                employeesApi.getAll()
            ]);
            setCourses(courseRes.data || []);
            setInstructors(employeeRes || []);
        } catch (error) {
            console.error('Failed to load courses data:', error);
            toast.error('Failed to load courses or instructors');
        } finally {
            setLoading(false);
        }
    };

    const handleOpenModal = (course?: Course) => {
        if (course) {
            setEditingCourse(course);
            setFormData({
                code: course.code || '',
                title: course.title || '',
                description: course.description || '',
                duration: course.duration || '',
                instructorId: course.instructorId || '',
                status: course.status || 'active'
            });
        } else {
            setEditingCourse(null);
            setFormData({
                code: `CRSE-${Math.floor(100 + Math.random() * 900)}`,
                title: '',
                description: '',
                duration: '',
                instructorId: '',
                status: 'active'
            });
        }
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        setEditingCourse(null);
    };

    const handleFormSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSubmitting(true);
            if (editingCourse) {
                await courseApi.update(editingCourse.id, formData);
                toast.success('Course updated');
            } else {
                await courseApi.create(formData);
                toast.success('Course created successfully');
            }
            handleCloseModal();
            loadData();
        } catch (error: any) {
            console.error('Failed to submit course form:', error);
            toast.error(error.response?.data?.error || 'Course action failed');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await courseApi.delete(showDeleteConfirm);
            toast.success('Course deleted');
            loadData();
        } catch (error: any) {
            console.error('Delete failed:', error);
            toast.error(error.response?.data?.error || 'Failed to delete course');
        } finally {
            setShowDeleteConfirm(null);
        }
    };

    const filteredCourses = courses.filter(course => {
        const matchesSearch =
            course.title.toLowerCase().includes(searchTerm.toLowerCase()) ||
            course.code.toLowerCase().includes(searchTerm.toLowerCase()) ||
            (course.description && course.description.toLowerCase().includes(searchTerm.toLowerCase()));

        const matchesStatus = statusFilter === '' || course.status === statusFilter;

        return matchesSearch && matchesStatus;
    });

    return (
        <div className="flex flex-col gap-5 pb-12">
            <PageHeader
                title="Courses"
                subtitle="Create and organize curriculum, lectures, and assessments"
                icon={BookOpen}
                actions={
                    <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto">
                        <div className="flex-1 lg:w-64 relative">
                            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#64748b]" aria-hidden="true" />
                            <input
                                type="text"
                                placeholder="Search courses or code..."
                                value={searchTerm}
                                onChange={(e) => setSearchTerm(e.target.value)}
                                className="ent-input w-full pl-9 h-9"
                            />
                        </div>
                        <PermissionGuard module="Course" action="create">
                            <button
                                type="button"
                                onClick={() => handleOpenModal()}
                                className="btn-primary gap-1.5 whitespace-nowrap"
                            >
                                <Plus size={14} aria-hidden="true" /> New course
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
                        {filteredCourses.length} {filteredCourses.length === 1 ? 'course' : 'courses'}
                    </span>
                </div>
            </div>

            {loading ? (
                <div className="ent-card flex items-center justify-center p-20 min-h-[300px]">
                    <LoadingSpinner />
                </div>
            ) : filteredCourses.length === 0 ? (
                <div className="ent-card border-dashed flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                        <BookOpen className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="text-[14px] font-semibold text-[#0f172a]">No courses found</p>
                    <p className="text-[12.5px] text-[#64748b] mt-1">Create a new course or adjust your search criteria.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {filteredCourses.map((course) => (
                        <div key={course.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4">
                            <div>
                                <div className="flex justify-between items-start gap-2 mb-3">
                                    <span className="ent-badge ent-badge-info font-mono">{course.code}</span>
                                    <span className={`ent-badge capitalize ${
                                        course.status === 'active' ? 'ent-badge-success' : 'ent-badge-neutral'
                                    }`}>
                                        {course.status}
                                    </span>
                                </div>
                                <h3 className="text-[15px] font-semibold text-[#0f172a] leading-snug mb-1.5">{course.title}</h3>
                                <p className="text-[12.5px] text-[#64748b] line-clamp-3 leading-relaxed">
                                    {stripHtml(course.description || '') || 'No description provided.'}
                                </p>
                            </div>

                            <div className="space-y-3">
                                <div className="space-y-1.5 bg-[#f8fafc] p-3 rounded-xl border border-slate-900/[0.05] text-[12px]">
                                    <div className="flex items-center gap-2 text-[#64748b]">
                                        <Clock size={13} className="shrink-0" aria-hidden="true" />
                                        <span>Duration</span>
                                        <span className="text-[#0f172a] font-medium ml-auto">{course.duration || 'Flexible'}</span>
                                    </div>
                                    <div className="flex items-center gap-2 text-[#64748b]">
                                        <User size={13} className="shrink-0" aria-hidden="true" />
                                        <span>Instructor</span>
                                        <span className="text-[#0f172a] font-medium ml-auto truncate max-w-[130px]">
                                            {course.instructor ? `${course.instructor.firstName} ${course.instructor.lastName}` : 'Unassigned'}
                                        </span>
                                    </div>
                                </div>

                                <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06] gap-2">
                                    <Link
                                        href={`/lms/courses/${course.id}`}
                                        className="text-[12px] font-medium text-[#1d4ed8] hover:underline"
                                    >
                                        Manage content
                                    </Link>
                                    <div className="flex items-center gap-3">
                                        <PermissionGuard module="Course" action="update">
                                            <button
                                                type="button"
                                                onClick={() => handleOpenModal(course)}
                                                className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a]"
                                            >
                                                Edit
                                            </button>
                                        </PermissionGuard>
                                        <PermissionGuard module="Course" action="delete">
                                            <button
                                                type="button"
                                                onClick={() => setShowDeleteConfirm(course.id)}
                                                className="text-[12px] font-medium text-[#be123c] hover:underline"
                                            >
                                                Delete
                                            </button>
                                        </PermissionGuard>
                                    </div>
                                </div>
                            </div>
                        </div>
                    ))}
                </div>
            )}

            {/* Create/Edit Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={handleCloseModal}
                title={editingCourse ? 'Edit course' : 'New course'}
                subtitle="Configure course details and assigned instructor"
                maxWidth="lg"
            >
                <form onSubmit={handleFormSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="ent-form-group">
                            <label className="ent-label">Course code <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                className="ent-input font-mono"
                                required
                                placeholder="e.g. CS-101"
                                value={formData.code}
                                onChange={(e) => setFormData({ ...formData, code: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Duration</label>
                            <input
                                type="text"
                                className="ent-input"
                                placeholder="e.g. 8 weeks / 40 hours"
                                value={formData.duration}
                                onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Course title <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                className="ent-input"
                                required
                                placeholder="e.g. Introduction to Computer Science"
                                value={formData.title}
                                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Course description</label>
                            <RichTextEditor
                                placeholder="Describe the course syllabus and outcomes..."
                                value={formData.description}
                                onChange={(val) => setFormData({ ...formData, description: val })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <CustomSelect
                                label="Instructor"
                                options={[
                                    { label: 'Unassigned', value: '' },
                                    ...instructors.map(emp => ({
                                        label: `${emp.firstName} ${emp.lastName} (${emp.employeeId || 'No ID'})`,
                                        value: emp.id
                                    }))
                                ]}
                                value={formData.instructorId}
                                onChange={(val) => setFormData({ ...formData, instructorId: val })}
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
                            {submitting ? 'Saving…' : editingCourse ? 'Save changes' : 'Create course'}
                        </button>
                    </div>
                </form>
            </Dialog>

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Delete course"
                message="Are you sure you want to delete this course? All linked classes and enrollments will be removed. This action cannot be undone."
                type="danger"
                confirmText="Delete course"
            />
        </div>
    );
}
