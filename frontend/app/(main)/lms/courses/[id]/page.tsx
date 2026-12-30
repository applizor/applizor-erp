'use client';

import { useEffect, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { PermissionGuard } from '@/components/PermissionGuard';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { Dialog } from '@/components/ui/Dialog';
import PageHeader from '@/components/ui/PageHeader';
import { courseApi, lectureApi, examApi, Course, Lecture, Exam, ExamQuestion } from '@/lib/api/lms';
import api from '@/lib/api';
import {
    BookOpen, Plus, Trash2, Edit2, GripVertical, Video, FileText,
    ChevronLeft, CheckCircle, XCircle, ClipboardList, Save, X, ArrowUp, ArrowDown,
    Upload, Loader2
} from 'lucide-react';

import dynamic from 'next/dynamic';

// Heavy component — lazy-loaded client-side (bundle + first paint).
const RichTextEditor = dynamic(() => import('@/components/ui/RichTextEditor'), {
  ssr: false,
  loading: () => <div className="h-48 w-full animate-pulse rounded-md bg-slate-100" />,
});

const stripHtml = (html: string) => {
    if (!html) return '';
    return html.replace(/<[^>]*>/g, '');
};

export default function CourseDetailPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const toast = useToast();
    const { can, user } = usePermission();

    const [course, setCourse] = useState<Course | null>(null);
    const [lectures, setLectures] = useState<Lecture[]>([]);
    const [exams, setExams] = useState<Exam[]>([]);
    const [loading, setLoading] = useState(true);
    const [activeTab, setActiveTab] = useState<'lectures' | 'exams'>('lectures');

    // Lecture modal
    const [lectureModal, setLectureModal] = useState(false);
    const [editingLecture, setEditingLecture] = useState<Lecture | null>(null);
    const [lectureForm, setLectureForm] = useState({ title: '', description: '', videoUrl: '', content: '', order: 0, isActive: true });
    const [lectureSubmitting, setLectureSubmitting] = useState(false);
    const [deleteLectureId, setDeleteLectureId] = useState<string | null>(null);

    // Exam modal
    const [examModal, setExamModal] = useState(false);
    const [editingExam, setEditingExam] = useState<Exam | null>(null);
    const [examForm, setExamForm] = useState({ title: '', description: '', passingScore: 60, isActive: true });
    const [questions, setQuestions] = useState<ExamQuestion[]>([]);
    const [examSubmitting, setExamSubmitting] = useState(false);
    const [deleteExamId, setDeleteExamId] = useState<string | null>(null);

    const [uploadingVideo, setUploadingVideo] = useState(false);

    const handleVideoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;

        if (file.size > 10 * 1024 * 1024) {
            toast.error("Video file size cannot exceed 10MB due to server limit.");
            return;
        }

        setUploadingVideo(true);
        const formData = new FormData();
        formData.append('file', file);

        try {
            const response = await api.post('/upload/editor-asset', formData, {
                headers: {
                    'Content-Type': 'multipart/form-data'
                }
            });
            if (response.data && response.data.url) {
                setLectureForm(prev => ({ ...prev, videoUrl: response.data.url }));
                toast.success("Video uploaded to S3 successfully!");
            } else {
                toast.error("Upload failed: Invalid response from server");
            }
        } catch (err: any) {
            console.error(err);
            toast.error(err.response?.data?.error || "Failed to upload video to S3");
        } finally {
            setUploadingVideo(false);
        }
    };

    // Student check
    const isStudent = user?.roles?.some((r: string) => r.toLowerCase() === 'student');

    useEffect(() => {
        if (id) loadAll();
    }, [id]);

    useEffect(() => {
        // If student lands here, redirect to classroom
        if (!loading && isStudent) {
            router.replace(`/lms/courses/${id}/classroom`);
        }
    }, [loading, isStudent]);

    const loadAll = async () => {
        try {
            setLoading(true);
            const [courseRes, lectureRes, examRes] = await Promise.all([
                courseApi.get(id),
                lectureApi.listByCourse(id),
                examApi.listByCourse(id),
            ]);
            setCourse(courseRes.data);
            setLectures(lectureRes.data || []);
            setExams(examRes.data || []);
        } catch (err: any) {
            toast.error('Failed to load course details');
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    // ─── Lecture Handlers ────────────────────────────────────────────────
    const openLectureModal = (lecture?: Lecture) => {
        if (lecture) {
            setEditingLecture(lecture);
            setLectureForm({
                title: lecture.title,
                description: lecture.description || '',
                videoUrl: lecture.videoUrl || '',
                content: lecture.content || '',
                order: lecture.order,
                isActive: lecture.isActive,
            });
        } else {
            setEditingLecture(null);
            setLectureForm({ title: '', description: '', videoUrl: '', content: '', order: lectures.length + 1, isActive: true });
        }
        setLectureModal(true);
    };

    const saveLecture = async (e: React.FormEvent) => {
        e.preventDefault();
        try {
            setLectureSubmitting(true);
            if (editingLecture) {
                await lectureApi.update(editingLecture.id, lectureForm);
                toast.success('Lecture updated');
            } else {
                await lectureApi.create({ ...lectureForm, courseId: id });
                toast.success('Lecture created');
            }
            setLectureModal(false);
            loadAll();
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Failed to save lecture');
        } finally {
            setLectureSubmitting(false);
        }
    };

    const confirmDeleteLecture = async () => {
        if (!deleteLectureId) return;
        try {
            await lectureApi.delete(deleteLectureId);
            toast.success('Lecture deleted');
            loadAll();
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Delete failed');
        } finally {
            setDeleteLectureId(null);
        }
    };

    // ─── Exam Handlers ──────────────────────────────────────────────────
    const openExamModal = async (exam?: Exam) => {
        if (exam) {
            try {
                const res = await examApi.get(exam.id);
                const full = res.data;
                setEditingExam(full);
                setExamForm({
                    title: full.title,
                    description: full.description || '',
                    passingScore: full.passingScore,
                    isActive: full.isActive,
                });
                setQuestions(full.questions || []);
            } catch {
                toast.error('Failed to load exam details');
                return;
            }
        } else {
            setEditingExam(null);
            setExamForm({ title: '', description: '', passingScore: 60, isActive: true });
            setQuestions([]);
        }
        setExamModal(true);
    };

    const addQuestion = () => {
        setQuestions([...questions, { questionText: '', options: ['', '', '', ''], correctOption: 0 }]);
    };

    const updateQuestion = (idx: number, field: string, value: any) => {
        const updated = [...questions];
        (updated[idx] as any)[field] = value;
        setQuestions(updated);
    };

    const updateOption = (qIdx: number, oIdx: number, value: string) => {
        const updated = [...questions];
        updated[qIdx].options[oIdx] = value;
        setQuestions(updated);
    };

    const removeQuestion = (idx: number) => {
        setQuestions(questions.filter((_, i) => i !== idx));
    };

    const saveExam = async (e: React.FormEvent) => {
        e.preventDefault();
        if (questions.length === 0) {
            toast.error('Add at least one question');
            return;
        }
        for (const q of questions) {
            if (!q.questionText.trim()) {
                toast.error('All questions must have text');
                return;
            }
            if (q.options.some(o => !o.trim())) {
                toast.error('All options must be filled');
                return;
            }
        }
        try {
            setExamSubmitting(true);
            if (editingExam) {
                await examApi.update(editingExam.id, { ...examForm, questions });
                toast.success('Exam updated');
            } else {
                await examApi.create({ ...examForm, courseId: id, questions });
                toast.success('Exam created');
            }
            setExamModal(false);
            loadAll();
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Failed to save exam');
        } finally {
            setExamSubmitting(false);
        }
    };

    const confirmDeleteExam = async () => {
        if (!deleteExamId) return;
        try {
            await examApi.delete(deleteExamId);
            toast.success('Exam deleted');
            loadAll();
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Delete failed');
        } finally {
            setDeleteExamId(null);
        }
    };

    if (loading) {
        return (
            <div className="flex items-center justify-center min-h-[400px]">
                <LoadingSpinner />
            </div>
        );
    }

    if (!course) {
        return (
            <div className="text-center py-20">
                <p className="text-sm text-slate-500">Course not found.</p>
                <Link href="/lms/courses" className="text-primary-600 text-xs mt-2 inline-block">← Back to Courses</Link>
            </div>
        );
    }

    return (
        <div className="flex flex-col gap-5 pb-12">
            {/* Header */}
            <PageHeader
                title={course.title}
                subtitle={`${course.code} • ${course.duration || 'Flexible duration'}`}
                icon={BookOpen}
                actions={
                    <Link href="/lms/courses" className="btn-secondary gap-1.5 whitespace-nowrap">
                        <ChevronLeft size={14} aria-hidden="true" /> Back to courses
                    </Link>
                }
            />

            {/* Tab Switcher */}
            <div className="ent-seg-tabs w-fit">
                <button
                    type="button"
                    data-active={activeTab === 'lectures'}
                    onClick={() => setActiveTab('lectures')}
                    className="ent-seg-tab inline-flex items-center gap-1.5 px-4"
                >
                    <Video size={13} aria-hidden="true" /> Lectures ({lectures.length})
                </button>
                <button
                    type="button"
                    data-active={activeTab === 'exams'}
                    onClick={() => setActiveTab('exams')}
                    className="ent-seg-tab inline-flex items-center gap-1.5 px-4"
                >
                    <ClipboardList size={13} aria-hidden="true" /> Exams ({exams.length})
                </button>
            </div>

            {/* ─── LECTURES TAB ─────────────────────────────────────────── */}
            {activeTab === 'lectures' && (
                <div className="space-y-4">
                    <div className="flex justify-between items-center">
                        <h2 className="text-[15px] font-semibold text-[#0f172a]">Course lectures</h2>
                        <PermissionGuard module="Lecture" action="create">
                            <button type="button" onClick={() => openLectureModal()} className="btn-primary gap-1.5 whitespace-nowrap">
                                <Plus size={14} aria-hidden="true" /> Add lecture
                            </button>
                        </PermissionGuard>
                    </div>

                    {lectures.length === 0 ? (
                        <div className="ent-card border-dashed p-12 text-center">
                            <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mx-auto mb-3">
                                <Video className="w-5 h-5" aria-hidden="true" />
                            </div>
                            <p className="text-[14px] font-semibold text-[#0f172a]">No lectures added yet</p>
                            <p className="text-[12.5px] text-[#64748b] mt-1">Add video lectures and reading material for students.</p>
                        </div>
                    ) : (
                        <div className="space-y-2.5">
                            {lectures.map((lec, idx) => (
                                <div
                                    key={lec.id}
                                    className="ent-card p-4 flex items-center gap-3.5 group"
                                >
                                    <div className="text-[#94a3b8] shrink-0">
                                        <GripVertical size={16} aria-hidden="true" />
                                    </div>
                                    <div className="w-9 h-9 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center font-semibold text-[12.5px] shrink-0 tabular-nums">
                                        {lec.order || idx + 1}
                                    </div>
                                    <div className="flex-1 min-w-0">
                                        <div className="flex items-center gap-2">
                                            <h4 className="text-[13.5px] font-semibold text-[#0f172a] truncate">{lec.title}</h4>
                                            {lec.videoUrl && <Video size={13} className="text-[#1d4ed8] shrink-0" aria-hidden="true" />}
                                        </div>
                                        {lec.description && (
                                            <p className="text-[12px] text-[#64748b] truncate mt-0.5">{stripHtml(lec.description)}</p>
                                        )}
                                    </div>
                                    <span className={`ent-badge shrink-0 ${
                                        lec.isActive ? 'ent-badge-success' : 'ent-badge-neutral'
                                    }`}>
                                        {lec.isActive ? 'Active' : 'Inactive'}
                                    </span>
                                    <div className="flex items-center gap-1.5 opacity-80 group-hover:opacity-100 transition-opacity shrink-0">
                                        <PermissionGuard module="Lecture" action="update">
                                            <button
                                                type="button"
                                                onClick={() => openLectureModal(lec)}
                                                className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#475569] hover:text-[#0f172a] hover:bg-white inline-flex items-center justify-center transition-colors"
                                                aria-label={`Edit ${lec.title}`}
                                            >
                                                <Edit2 size={13.5} aria-hidden="true" />
                                            </button>
                                        </PermissionGuard>
                                        <PermissionGuard module="Lecture" action="delete">
                                            <button
                                                type="button"
                                                onClick={() => setDeleteLectureId(lec.id)}
                                                className="w-8 h-8 rounded-full bg-white/90 border border-slate-900/[0.08] text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                                aria-label={`Delete ${lec.title}`}
                                            >
                                                <Trash2 size={13.5} aria-hidden="true" />
                                            </button>
                                        </PermissionGuard>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* ─── EXAMS TAB ───────────────────────────────────────────── */}
            {activeTab === 'exams' && (
                <div className="space-y-4">
                    <div className="flex justify-between items-center">
                        <h2 className="text-[15px] font-semibold text-[#0f172a]">Course exams</h2>
                        <PermissionGuard module="Exam" action="create">
                            <button type="button" onClick={() => openExamModal()} className="btn-primary gap-1.5 whitespace-nowrap">
                                <Plus size={14} aria-hidden="true" /> Add exam
                            </button>
                        </PermissionGuard>
                    </div>

                    {exams.length === 0 ? (
                        <div className="ent-card border-dashed p-12 text-center">
                            <div className="w-12 h-12 rounded-full bg-[#eef2f6] text-[#64748b] flex items-center justify-center mx-auto mb-3">
                                <ClipboardList className="w-5 h-5" aria-hidden="true" />
                            </div>
                            <p className="text-[14px] font-semibold text-[#0f172a]">No exams created</p>
                            <p className="text-[12.5px] text-[#64748b] mt-1">Create multiple-choice assessments for this course.</p>
                        </div>
                    ) : (
                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                            {exams.map(exam => (
                                <div key={exam.id} className="ent-card ent-card-interactive p-5 flex flex-col justify-between gap-4">
                                    <div>
                                        <div className="flex justify-between items-start mb-3">
                                            <div className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center">
                                                <ClipboardList size={16} aria-hidden="true" />
                                            </div>
                                            <span className={`ent-badge ${
                                                exam.isActive ? 'ent-badge-success' : 'ent-badge-neutral'
                                            }`}>
                                                {exam.isActive ? 'Active' : 'Inactive'}
                                            </span>
                                        </div>
                                        <h4 className="text-[15px] font-semibold text-[#0f172a] mb-1">{exam.title}</h4>
                                        {exam.description && (
                                            <p className="text-[12.5px] text-[#64748b] line-clamp-2">{stripHtml(exam.description)}</p>
                                        )}
                                    </div>
                                    <div className="space-y-3">
                                        <div className="flex items-center justify-between text-[12px] text-[#64748b] bg-[#f8fafc] p-3 rounded-xl border border-slate-900/[0.05] tabular-nums">
                                            <span>Questions: <strong className="text-[#0f172a] font-semibold">{exam._count?.questions || 0}</strong></span>
                                            <span>Pass score: <strong className="text-[#0f172a] font-semibold">{exam.passingScore}%</strong></span>
                                        </div>
                                        <div className="flex items-center justify-between pt-3 border-t border-slate-900/[0.06]">
                                            <PermissionGuard module="Exam" action="update">
                                                <button
                                                    type="button"
                                                    onClick={() => openExamModal(exam)}
                                                    className="text-[12px] font-medium text-[#1d4ed8] hover:underline"
                                                >
                                                    Edit exam
                                                </button>
                                            </PermissionGuard>
                                            <PermissionGuard module="Exam" action="delete">
                                                <button
                                                    type="button"
                                                    onClick={() => setDeleteExamId(exam.id)}
                                                    className="text-[12px] font-medium text-[#be123c] hover:underline"
                                                >
                                                    Delete
                                                </button>
                                            </PermissionGuard>
                                        </div>
                                    </div>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            )}

            {/* ─── LECTURE MODAL ────────────────────────────────────────── */}
            <Dialog
                isOpen={lectureModal}
                onClose={() => setLectureModal(false)}
                title={editingLecture ? 'Edit lecture' : 'Add lecture'}
                subtitle="Configure lecture video and reading material"
                maxWidth="4xl"
            >
                <form onSubmit={saveLecture} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-4">
                        <div className="ent-form-group sm:col-span-6">
                            <label className="ent-label">Title <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                required
                                className="ent-input"
                                placeholder="e.g. Introduction to Variables"
                                value={lectureForm.title}
                                onChange={e => setLectureForm({ ...lectureForm, title: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Order</label>
                            <input
                                type="number"
                                className="ent-input tabular-nums"
                                min={1}
                                value={lectureForm.order}
                                onChange={e => setLectureForm({ ...lectureForm, order: parseInt(e.target.value) || 0 })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-4 flex items-end pb-2">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={lectureForm.isActive}
                                    onChange={e => setLectureForm({ ...lectureForm, isActive: e.target.checked })}
                                    className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                />
                                <span className="text-[12.5px] font-medium text-[#334155]">Active &amp; visible to students</span>
                            </label>
                        </div>
                        <div className="ent-form-group sm:col-span-12">
                            <label className="ent-label">Video URL (YouTube / Vimeo / S3)</label>
                            <div className="flex gap-2">
                                <input
                                    type="text"
                                    className="ent-input flex-1"
                                    placeholder="https://youtube.com/watch?v=... or S3 URL"
                                    value={lectureForm.videoUrl}
                                    onChange={e => setLectureForm({ ...lectureForm, videoUrl: e.target.value })}
                                />
                                <div className="relative">
                                    <input
                                        type="file"
                                        accept="video/*"
                                        id="lecture-video-upload"
                                        className="hidden"
                                        onChange={handleVideoUpload}
                                        disabled={uploadingVideo}
                                    />
                                    <label
                                        htmlFor="lecture-video-upload"
                                        className={`btn-secondary h-full gap-1.5 px-3 cursor-pointer ${uploadingVideo ? 'opacity-50 cursor-not-allowed' : ''}`}
                                    >
                                        {uploadingVideo ? (
                                            <>
                                                <Loader2 size={13} className="animate-spin" aria-hidden="true" />
                                                Uploading…
                                            </>
                                        ) : (
                                            <>
                                                <Upload size={13} aria-hidden="true" />
                                                Upload
                                            </>
                                        )}
                                    </label>
                                </div>
                            </div>
                            <p className="text-[11.5px] text-[#64748b] mt-1">
                                Paste a video link or upload directly (max 10 MB).
                            </p>
                        </div>
                        <div className="ent-form-group sm:col-span-12 lg:col-span-6">
                            <label className="ent-label">Description</label>
                            <RichTextEditor
                                placeholder="Lecture overview and key topics..."
                                value={lectureForm.description}
                                onChange={val => setLectureForm({ ...lectureForm, description: val })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-12 lg:col-span-6">
                            <label className="ent-label">Reading material</label>
                            <RichTextEditor
                                placeholder="Additional text content, code snippets, or links..."
                                value={lectureForm.content}
                                onChange={val => setLectureForm({ ...lectureForm, content: val })}
                            />
                        </div>
                    </div>
                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button type="button" onClick={() => setLectureModal(false)} className="btn-secondary">Cancel</button>
                        <button type="submit" disabled={lectureSubmitting} className="btn-primary">
                            {lectureSubmitting ? 'Saving…' : editingLecture ? 'Save changes' : 'Add lecture'}
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* ─── EXAM MODAL ──────────────────────────────────────────── */}
            <Dialog
                isOpen={examModal}
                onClose={() => setExamModal(false)}
                title={editingExam ? 'Edit exam' : 'Create exam'}
                subtitle="Multiple-choice assessment with auto-grading"
                maxWidth="4xl"
            >
                <form onSubmit={saveExam} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Exam title <span className="text-[#be123c]">*</span></label>
                            <input
                                type="text"
                                required
                                className="ent-input"
                                placeholder="e.g. Module 1 Final Quiz"
                                value={examForm.title}
                                onChange={e => setExamForm({ ...examForm, title: e.target.value })}
                            />
                        </div>
                        <div className="ent-form-group sm:col-span-2">
                            <label className="ent-label">Instructions</label>
                            <RichTextEditor
                                placeholder="Exam instructions..."
                                value={examForm.description}
                                onChange={val => setExamForm({ ...examForm, description: val })}
                            />
                        </div>
                        <div className="ent-form-group">
                            <label className="ent-label">Passing score (%)</label>
                            <input
                                type="number"
                                className="ent-input tabular-nums"
                                min={1}
                                max={100}
                                value={examForm.passingScore}
                                onChange={e => setExamForm({ ...examForm, passingScore: parseInt(e.target.value) || 60 })}
                            />
                        </div>
                        <div className="ent-form-group flex items-end pb-1.5">
                            <label className="flex items-center gap-2 cursor-pointer">
                                <input
                                    type="checkbox"
                                    checked={examForm.isActive}
                                    onChange={e => setExamForm({ ...examForm, isActive: e.target.checked })}
                                    className="rounded border-slate-300 text-[#111827] focus:ring-slate-900/20"
                                />
                                <span className="text-[12.5px] font-medium text-[#334155]">Active</span>
                            </label>
                        </div>
                    </div>

                    {/* Questions Builder */}
                    <div className="border-t border-slate-900/[0.06] pt-4">
                        <div className="flex justify-between items-center mb-3">
                            <h4 className="text-[13.5px] font-semibold text-[#0f172a]">
                                Questions ({questions.length})
                            </h4>
                            <button type="button" onClick={addQuestion} className="btn-secondary py-1.5 px-3 text-[12px] gap-1">
                                <Plus size={13} aria-hidden="true" /> Add question
                            </button>
                        </div>

                        {questions.length === 0 && (
                            <div className="text-center py-6 bg-white/50 rounded-xl border border-dashed border-slate-900/[0.12]">
                                <p className="text-[12.5px] text-[#64748b]">No questions added yet. Click &ldquo;Add question&rdquo; above.</p>
                            </div>
                        )}

                        <div className="space-y-3">
                            {questions.map((q, qIdx) => (
                                <div key={qIdx} className="bg-white/75 rounded-xl border border-slate-900/[0.08] p-4 space-y-3">
                                    <div className="flex justify-between items-center">
                                        <span className="ent-badge ent-badge-info">Q{qIdx + 1}</span>
                                        <button
                                            type="button"
                                            onClick={() => removeQuestion(qIdx)}
                                            className="w-7 h-7 rounded-lg text-[#be123c] hover:bg-[#fdecec] inline-flex items-center justify-center transition-colors"
                                            aria-label={`Remove question ${qIdx + 1}`}
                                        >
                                            <Trash2 size={13.5} aria-hidden="true" />
                                        </button>
                                    </div>
                                    <div className="ent-form-group">
                                        <label className="ent-label">Question text</label>
                                        <input
                                            type="text"
                                            className="ent-input"
                                            placeholder="Enter question..."
                                            value={q.questionText}
                                            onChange={e => updateQuestion(qIdx, 'questionText', e.target.value)}
                                        />
                                    </div>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                                        {q.options.map((opt, oIdx) => (
                                            <div key={oIdx} className="flex items-center gap-2">
                                                <input
                                                    type="radio"
                                                    name={`correct-${qIdx}`}
                                                    checked={q.correctOption === oIdx}
                                                    onChange={() => updateQuestion(qIdx, 'correctOption', oIdx)}
                                                    className="accent-[#15803d] cursor-pointer"
                                                    title="Mark as correct answer"
                                                />
                                                <input
                                                    type="text"
                                                    className="ent-input flex-1"
                                                    placeholder={`Option ${oIdx + 1}`}
                                                    value={opt}
                                                    onChange={e => updateOption(qIdx, oIdx, e.target.value)}
                                                />
                                            </div>
                                        ))}
                                    </div>
                                    <p className="text-[11.5px] text-[#64748b]">
                                        Select the radio button next to the correct answer.
                                    </p>
                                </div>
                            ))}
                        </div>
                    </div>

                    <div className="flex justify-end gap-2 pt-4 border-t border-slate-900/[0.06]">
                        <button type="button" onClick={() => setExamModal(false)} className="btn-secondary">Cancel</button>
                        <button type="submit" disabled={examSubmitting} className="btn-primary">
                            {examSubmitting ? 'Saving…' : editingExam ? 'Save changes' : 'Create exam'}
                        </button>
                    </div>
                </form>
            </Dialog>

            {/* Confirm Dialogs */}
            <ConfirmDialog
                isOpen={!!deleteLectureId}
                onClose={() => setDeleteLectureId(null)}
                onConfirm={confirmDeleteLecture}
                title="Delete lecture"
                message="Are you sure you want to delete this lecture and all associated student progress? This action cannot be undone."
                type="danger"
                confirmText="Delete lecture"
            />
            <ConfirmDialog
                isOpen={!!deleteExamId}
                onClose={() => setDeleteExamId(null)}
                onConfirm={confirmDeleteExam}
                title="Delete exam"
                message="Are you sure you want to delete this exam and all submissions? This action cannot be undone."
                type="danger"
                confirmText="Delete exam"
            />
        </div>
    );
}
