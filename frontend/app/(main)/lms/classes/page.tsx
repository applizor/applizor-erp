'use client';

import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { useEffect, useState } from 'react';
import { onlineClassApi, courseApi, OnlineClass, Course } from '@/lib/api/lms';
import { PermissionGuard } from '@/components/PermissionGuard';
import { Plus, Video, Calendar, Clock, Filter, ExternalLink } from 'lucide-react';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { CustomSelect } from '@/components/ui/CustomSelect';
import { formatDate, formatTime } from '@/lib/format';

export default function OnlineClassesPage() {
    const toast = useToast();

    const [classes, setClasses] = useState<OnlineClass[]>([]);
    const [courses, setCourses] = useState<Course[]>([]);
    const [loading, setLoading] = useState(true);

    const [courseFilter, setCourseFilter] = useState('');
    const [statusFilter, setStatusFilter] = useState('');

    // Modal states
    const [isModalOpen, setIsModalOpen] = useState(false);
    const [editingClass, setEditingClass] = useState<OnlineClass | null>(null);
    const [formData, setFormData] = useState({
        courseId: '',
        title: '',
        description: '',
        meetingLink: '',
        startTime: '',
        endTime: '',
        status: 'scheduled' as 'scheduled' | 'live' | 'completed' | 'cancelled'
    });

    const [showDeleteConfirm, setShowDeleteConfirm] = useState<string | null>(null);
    const [submitting, setSubmitting] = useState(false);

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        try {
            setLoading(true);
            const [classRes, courseRes] = await Promise.all([
                onlineClassApi.list(),
                courseApi.list()
            ]);
            setClasses(classRes.data || []);
            setCourses(courseRes.data || []);
        } catch (error) {
            console.error('Failed to load classes data:', error);
            toast.error('Failed to load online classes');
        } finally {
            setLoading(false);
        }
    };

    const handleOpenModal = (onlineClass?: OnlineClass) => {
        if (onlineClass) {
            setEditingClass(onlineClass);
            setFormData({
                courseId: onlineClass.courseId || '',
                title: onlineClass.title || '',
                description: onlineClass.description || '',
                meetingLink: onlineClass.meetingLink || '',
                startTime: onlineClass.startTime ? new Date(onlineClass.startTime).toISOString().slice(0, 16) : '',
                endTime: onlineClass.endTime ? new Date(onlineClass.endTime).toISOString().slice(0, 16) : '',
                status: onlineClass.status || 'scheduled'
            });
        } else {
            setEditingClass(null);
            setFormData({
                courseId: '',
                title: '',
                description: '',
                meetingLink: '',
                startTime: new Date(Date.now() + 3600000).toISOString().slice(0, 16),
                endTime: new Date(Date.now() + 7200000).toISOString().slice(0, 16),
                status: 'scheduled'
            });
        }
        setIsModalOpen(true);
    };

    const handleCloseModal = () => {
        setIsModalOpen(false);
        setEditingClass(null);
    };

    const handleFormSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setSubmitting(true);
            const dataToSubmit = {
                ...formData,
                startTime: new Date(formData.startTime).toISOString(),
                endTime: new Date(formData.endTime).toISOString()
            };

            if (editingClass) {
                await onlineClassApi.update(editingClass.id, dataToSubmit);
                toast.success('Class session updated');
            } else {
                await onlineClassApi.create(dataToSubmit);
                toast.success('Online class scheduled');
            }
            handleCloseModal();
            loadData();
        } catch (error: any) {
            console.error('Failed to submit class session:', error);
            toast.error(error.response?.data?.error || 'Failed to save class session');
        } finally {
            setSubmitting(false);
        }
    };

    const handleDelete = async () => {
        if (!showDeleteConfirm) return;
        try {
            await onlineClassApi.delete(showDeleteConfirm);
            toast.success('Class session deleted');
            loadData();
        } catch (error: any) {
            console.error('Delete failed:', error);
            toast.error(error.response?.data?.error || 'Failed to delete session');
        } finally {
            setShowDeleteConfirm(null);
        }
    };

    const filteredClasses = classes.filter(item => {
        const matchesCourse = courseFilter === '' || item.courseId === courseFilter;
        const matchesStatus = statusFilter === '' || item.status === statusFilter;

        return matchesCourse && matchesStatus;
    });

    const liveCount = classes.filter(e => e.status === 'live').length;

    return (
        <div className="flex flex-col gap-5 pb-12">
            <PageHeader
                title="Online classes"
                subtitle="Schedule and manage live virtual learning sessions"
                icon={Video}
                actions={
                    <PermissionGuard module="OnlineClass" action="create">
                        <button
                            type="button"
                            onClick={() => handleOpenModal()}
                            className="btn-primary gap-1.5 whitespace-nowrap"
                        >
                            <Plus size={14} aria-hidden="true" /> Schedule session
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
                        { label: 'All courses', value: '' },
                        ...courses.map(c => ({ label: c.title, value: c.id }))
                    ]}
                    value={courseFilter}
                    onChange={(val) => setCourseFilter(val)}
                    className="min-w-[190px]"
                    ariaLabel="Filter by course"
                />

                <CustomSelect
                    options={[
                        { label: 'All statuses', value: '' },
                        { label: 'Scheduled', value: 'scheduled' },
                        { label: 'Live now', value: 'live' },
                        { label: 'Completed', value: 'completed' },
                        { label: 'Cancelled', value: 'cancelled' }
                    ]}
                    value={statusFilter}
                    onChange={(val) => setStatusFilter(val)}
                    className="min-w-[160px]"
                    searchable={false}
                    ariaLabel="Filter by status"
                />

                <div className="ml-auto flex items-center gap-2">
                    <span className={`ent-badge tabular-nums ${liveCount > 0 ? 'ent-badge-danger' : 'ent-badge-neutral'}`}>
                        {liveCount} live now
                    </span>
                </div>
            </div>

            {loading ? (
                <div className="ent-card flex items-center justify-center p-20 min-h-[300px]">
                    <LoadingSpinner />
                </div>
            ) : filteredClasses.length === 0 ? (
                <div className="ent-card border-dashed flex flex-col items-center justify-center py-20 text-center">
                    <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mb-3">
                        <Video className="w-5 h-5" aria-hidden="true" />
                    </div>
                    <p className="text-[14px] font-semibold text-[#0f172a]">No scheduled classes found</p>
                    <p className="text-[12.5px] text-[#64748b] mt-1">Schedule a live session or clear your active filters.</p>
                </div>
            ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                    {filteredClasses.map((item) => {
                        const start = new Date(item.startTime);
                        const end = new Date(item.endTime);
                        const badgeClass =
                            item.status === 'live'
                                ? 'ent-badge-danger'
                                : item.status === 'completed'
                                    ? 'ent-badge-success'
                                    : item.status === 'cancelled'
                                        ? 'ent-badge-neutral line-through'
                                        : 'ent-badge-info';

                        return (
                            <div key={item.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4">
                                <div>
                                    <div className="flex justify-between items-start gap-2 mb-3">
                                        <span className={`ent-badge capitalize ${badgeClass}`}>
                                            {item.status === 'live' ? 'Live now' : item.status}
                                        </span>
                                        {item.course?.code && (
                                            <span className="text-[11.5px] font-mono font-medium text-[#64748b]">{item.course.code}</span>
                                        )}
                                    </div>
                                    <h3 className="text-[15px] font-semibold text-[#0f172a] leading-snug mb-1.5">{item.title}</h3>
                                    <p className="text-[12.5px] text-[#64748b] line-clamp-2 leading-relaxed">{item.description || 'No agenda provided.'}</p>
                                </div>

                                <div className="space-y-3">
                                    <div className="space-y-1.5 bg-[#f8fafc] p-3 rounded-xl border border-slate-900/[0.05] text-[12px]">
                                        <div className="flex items-center gap-2 text-[#64748b]">
                                            <Calendar size={13} className="shrink-0" aria-hidden="true" />
                                            <span>Date</span>
                                            <span className="text-[#0f172a] font-medium ml-auto tabular-nums">{formatDate(start)}</span>
                                        </div>
                                        <div className="flex items-center gap-2 text-[#64748b]">
                                            <Clock size={13} className="shrink-0" aria-hidden="true" />
                                            <span>Time</span>
                                            <span className="text-[#0f172a] font-medium ml-auto font-mono text-[11.5px] tabular-nums">
                                                {formatTime(start, { hour: '2-digit', minute: '2-digit' })} – {formatTime(end, { hour: '2-digit', minute: '2-digit' })}
                                            </span>
                                        </div>
                                    </div>

                                    {item.meetingLink && item.status !== 'cancelled' && (
                                        <a
                                            href={item.meetingLink.startsWith('http') ? item.meetingLink : `https://${item.meetingLink}`}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="btn-secondary w-full gap-1.5 text-[12px]"
                                        >
                                            <ExternalLink size={13} aria-hidden="true" /> Join meeting
                                        </a>
                                    )}

                                    <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06]">
                                        <PermissionGuard module="OnlineClass" action="update">
                                            <button
                                                type="button"
                                                onClick={() => handleOpenModal(item)}
                                                className="text-[12px] font-medium text-[#1d4ed8] hover:underline"
                                            >
                                                Reschedule
                                            </button>
                                        </PermissionGuard>
                                        <PermissionGuard module="OnlineClass" action="delete">
                                            <button
                                                type="button"
                                                onClick={() => setShowDeleteConfirm(item.id)}
                                                className="text-[12px] font-medium text-[#be123c] hover:underline"
                                            >
                                                Delete
                                            </button>
                                        </PermissionGuard>
                                    </div>
                                </div>
                            </div>
                        );
                    })}
                </div>
            )}

            {/* Create/Edit Modal */}
            <Dialog
                isOpen={isModalOpen}
                onClose={handleCloseModal}
                title={editingClass ? 'Reschedule session' : 'Schedule online class'}
                subtitle="Configure virtual class timing and meeting link"
                maxWidth="lg"
            >
                <form onSubmit={handleFormSubmit} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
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
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Session title <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                className="ent-input"
                                required
                                placeholder="e.g. Live Q&A and Interactive Session 1"
                                value={formData.title}
                                onChange={(e) => setFormData({ ...formData, title: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Agenda / description</label>
                            <textarea
                                className="ent-textarea min-h-[72px]"
                                placeholder="Outline the session topics..."
                                value={formData.description}
                                onChange={(e) => setFormData({ ...formData, description: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Meeting link <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                className="ent-input"
                                required
                                placeholder="https://meet.google.com/abc-defg-hij"
                                value={formData.meetingLink}
                                onChange={(e) => setFormData({ ...formData, meetingLink: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Start time <span className="text-[#be123c]">*</span></label>
                            <input
                                type="datetime-local"
                                className="ent-input tabular-nums"
                                required
                                value={formData.startTime}
                                onChange={(e) => setFormData({ ...formData, startTime: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">End time <span className="text-[#be123c]">*</span></label>
                            <input
                                type="datetime-local"
                                className="ent-input tabular-nums"
                                required
                                value={formData.endTime}
                                onChange={(e) => setFormData({ ...formData, endTime: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <CustomSelect
                                label="Status"
                                options={[
                                    { label: 'Scheduled', value: 'scheduled' },
                                    { label: 'Live now', value: 'live' },
                                    { label: 'Completed', value: 'completed' },
                                    { label: 'Cancelled', value: 'cancelled' }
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
                            {submitting ? 'Saving…' : editingClass ? 'Save changes' : 'Schedule session'}
                        </button>
                    </div>
                </form>
            </Dialog>

            <ConfirmDialog
                isOpen={!!showDeleteConfirm}
                onClose={() => setShowDeleteConfirm(null)}
                onConfirm={handleDelete}
                title="Delete scheduled session"
                message="Are you sure you want to delete this scheduled session? Enrolled students will no longer see it."
                type="danger"
                confirmText="Delete session"
            />
        </div>
    );
}
