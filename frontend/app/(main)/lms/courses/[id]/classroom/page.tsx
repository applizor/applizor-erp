'use client';

import { useEffect, useState, useMemo } from 'react';
import { useParams, useRouter } from 'next/navigation';
import Link from 'next/link';
import { useToast } from '@/hooks/useToast';
import { usePermission } from '@/hooks/usePermission';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { courseApi, lectureApi, examApi, Course, Lecture, Exam, ExamQuestion } from '@/lib/api/lms';
import {
    BookOpen, ChevronLeft, PlayCircle, CheckCircle, Circle, Lock,
    ClipboardList, Award, ChevronRight, Video, FileText, Trophy,
    ArrowRight, RotateCcw, X
} from 'lucide-react';

type View = 'syllabus' | 'lecture' | 'exam' | 'result';

export default function ClassroomPage() {
    const { id } = useParams<{ id: string }>();
    const router = useRouter();
    const toast = useToast();
    const { user } = usePermission();

    const [course, setCourse] = useState<Course | null>(null);
    const [lectures, setLectures] = useState<Lecture[]>([]);
    const [exams, setExams] = useState<Exam[]>([]);
    const [loading, setLoading] = useState(true);

    // View state
    const [view, setView] = useState<View>('syllabus');
    const [selectedLecture, setSelectedLecture] = useState<Lecture | null>(null);
    const [selectedExam, setSelectedExam] = useState<Exam | null>(null);
    const [examQuestions, setExamQuestions] = useState<ExamQuestion[]>([]);
    const [examLoading, setExamLoading] = useState(false);

    // Exam taking state
    const [answers, setAnswers] = useState<Record<string, number>>({});
    const [submitting, setSubmitting] = useState(false);
    const [result, setResult] = useState<any>(null);

    // Marking lecture complete
    const [markingComplete, setMarkingComplete] = useState(false);

    useEffect(() => {
        if (id) loadAll();
    }, [id]);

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
            toast.error('Failed to load classroom data');
            console.error(err);
        } finally {
            setLoading(false);
        }
    };

    // Progress calculation
    const completedCount = useMemo(() => lectures.filter(l => l.completed).length, [lectures]);
    const totalLectures = lectures.length;
    const progressPercent = totalLectures > 0 ? Math.round((completedCount / totalLectures) * 100) : 0;

    // ─── Lecture Actions ─────────────────────────────────────────────
    const openLecture = (lecture: Lecture) => {
        setSelectedLecture(lecture);
        setView('lecture');
    };

    const markComplete = async () => {
        if (!selectedLecture) return;
        try {
            setMarkingComplete(true);
            await lectureApi.complete(selectedLecture.id, true);
            toast.success('Lecture marked as completed!');
            // Reload lectures to update progress
            const res = await lectureApi.listByCourse(id);
            setLectures(res.data || []);
            // Update the selected lecture
            const updated = (res.data || []).find((l: Lecture) => l.id === selectedLecture.id);
            if (updated) setSelectedLecture(updated);
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Failed to mark lecture');
        } finally {
            setMarkingComplete(false);
        }
    };

    // ─── Exam Actions ────────────────────────────────────────────────
    const startExam = async (exam: Exam) => {
        try {
            setExamLoading(true);
            const res = await examApi.get(exam.id);
            const full = res.data;
            setSelectedExam(full);
            setExamQuestions(full.questions || []);
            setAnswers({});
            setResult(null);

            // Check if already passed
            if (full.submissions?.some((s: any) => s.passed)) {
                setResult({
                    alreadyPassed: true,
                    submission: full.submissions.find((s: any) => s.passed)
                });
                setView('result');
            } else {
                setView('exam');
            }
        } catch (err: any) {
            toast.error('Failed to load exam');
        } finally {
            setExamLoading(false);
        }
    };

    const selectAnswer = (questionId: string, optionIndex: number) => {
        setAnswers(prev => ({ ...prev, [questionId]: optionIndex }));
    };

    const submitExam = async () => {
        if (!selectedExam) return;

        // Check all questions answered
        const unanswered = examQuestions.filter(q => answers[q.id!] === undefined);
        if (unanswered.length > 0) {
            toast.error(`Please answer all questions. ${unanswered.length} remaining.`);
            return;
        }

        try {
            setSubmitting(true);
            const res = await examApi.submit(selectedExam.id, answers);
            setResult(res.data);
            setView('result');
            // Reload to update progress
            loadAll();
        } catch (err: any) {
            toast.error(err.response?.data?.error || 'Failed to submit exam');
        } finally {
            setSubmitting(false);
        }
    };

    // ─── Video Embed Helper ──────────────────────────────────────────
    const getEmbedUrl = (url: string): string | null => {
        if (!url) return null;
        // YouTube
        const ytMatch = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/)|youtu\.be\/)([a-zA-Z0-9_-]{11})/);
        if (ytMatch) return `https://www.youtube.com/embed/${ytMatch[1]}?rel=0`;
        // Vimeo
        const vimeoMatch = url.match(/vimeo\.com\/(\d+)/);
        if (vimeoMatch) return `https://player.vimeo.com/video/${vimeoMatch[1]}`;
        // Direct video (mp4, webm)
        if (url.match(/\.(mp4|webm|ogg)(\?.*)?$/i)) return url;
        // Default: try iframe embed
        return url;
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
            {/* Top Bar */}
            <div className="ent-card px-4 lg:px-5 py-3 flex items-center justify-between sticky top-2 z-30">
                <div className="flex items-center gap-3 min-w-0">
                    <button
                        type="button"
                        onClick={() => router.push('/lms/courses')}
                        className="w-9 h-9 rounded-full bg-[#eef2f6] text-[#0f172a] hover:bg-slate-200 flex items-center justify-center transition-colors shrink-0"
                        aria-label="Back to courses"
                    >
                        <ChevronLeft size={17} aria-hidden="true" />
                    </button>
                    <div className="min-w-0">
                        <h1 className="text-[14.5px] font-semibold text-[#0f172a] truncate">{course.title}</h1>
                        <p className="text-[11.5px] font-mono text-[#64748b]">{course.code}</p>
                    </div>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                    <div className="hidden md:flex items-center gap-2.5 bg-[#f8fafc] border border-slate-900/[0.06] px-3 py-1.5 rounded-lg">
                        <span className="text-[11.5px] font-medium text-[#64748b]">Progress</span>
                        <div className="w-20 h-1.5 bg-slate-900/[0.08] rounded-full overflow-hidden">
                            <div className="h-full bg-[#15803d] rounded-full transition-all duration-500" style={{ width: `${progressPercent}%` }} />
                        </div>
                        <span className="text-[11.5px] font-semibold text-[#15803d] tabular-nums">{progressPercent}%</span>
                    </div>
                    <button
                        type="button"
                        onClick={() => setView('syllabus')}
                        className={view === 'syllabus' ? 'btn-primary py-1.5 px-3.5 text-[12px]' : 'btn-secondary py-1.5 px-3.5 text-[12px]'}
                    >
                        Syllabus
                    </button>
                </div>
            </div>

            {/* ─── SYLLABUS VIEW ──────────────────────────────────────── */}
            {view === 'syllabus' && (
                <div className="space-y-6">
                    {/* Course Info Banner */}
                    <div className="ent-card ent-hero-tint p-6">
                        <div className="flex flex-col gap-3">
                            <div>
                                <span className="ent-badge ent-badge-info font-mono mb-2">{course.code}</span>
                                <h2 className="text-[20px] font-semibold text-[#0f172a] tracking-[-0.02em]">{course.title}</h2>
                            </div>
                            <div
                                className="text-[13px] text-[#475569] prose prose-slate max-w-none prose-sm leading-relaxed"
                                dangerouslySetInnerHTML={{ __html: course.description || 'No description provided.' }}
                            />
                            <div className="flex flex-wrap gap-2 pt-1">
                                <span className="ent-badge ent-badge-neutral">Duration: {course.duration || 'Flexible'}</span>
                                <span className="ent-badge ent-badge-info tabular-nums">Lectures: {totalLectures}</span>
                                <span className="ent-badge ent-badge-warning tabular-nums">Exams: {exams.length}</span>
                                <span className="ent-badge ent-badge-success tabular-nums">Completed: {completedCount}/{totalLectures}</span>
                            </div>
                        </div>
                    </div>

                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
                        {/* Lectures List */}
                        <div className="lg:col-span-8 space-y-3">
                            <h3 className="text-[14.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <Video size={15} className="text-[#1d4ed8]" aria-hidden="true" />
                                Course lectures
                            </h3>
                            {lectures.length === 0 ? (
                                <div className="ent-card border-dashed p-12 text-center">
                                    <Video className="w-8 h-8 text-[#94a3b8] mx-auto mb-2" aria-hidden="true" />
                                    <p className="text-[12.5px] text-[#64748b]">No lectures available yet.</p>
                                </div>
                            ) : (
                                <div className="space-y-2.5">
                                    {lectures.map((lec, idx) => (
                                        <button
                                            key={lec.id}
                                            type="button"
                                            onClick={() => openLecture(lec)}
                                            className={`w-full text-left ent-card ent-card-interactive p-4 flex items-center gap-3.5 group ${
                                                lec.completed ? 'bg-[#e6f7ee]/45' : ''
                                            }`}
                                        >
                                            <div className={`w-9 h-9 rounded-full flex items-center justify-center shrink-0 ${
                                                lec.completed ? 'bg-[#e6f7ee] text-[#15803d]' : 'bg-[#e8f2ff] text-[#1d4ed8]'
                                            }`}>
                                                {lec.completed ? (
                                                    <CheckCircle size={16} aria-hidden="true" />
                                                ) : (
                                                    <span className="text-[12.5px] font-semibold tabular-nums">{lec.order || idx + 1}</span>
                                                )}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                                <h4 className="text-[13.5px] font-semibold text-[#0f172a] truncate">
                                                    {lec.title}
                                                </h4>
                                                {lec.description && (
                                                    <p className="text-[12px] text-[#64748b] truncate mt-0.5">{lec.description.replace(/<[^>]*>/g, '')}</p>
                                                )}
                                            </div>
                                            <div className="flex items-center gap-2 shrink-0">
                                                {lec.videoUrl && <Video size={14} className="text-[#1d4ed8]" aria-hidden="true" />}
                                                {lec.completed && (
                                                    <span className="ent-badge ent-badge-success">Done</span>
                                                )}
                                                <ChevronRight size={15} className="text-[#94a3b8] group-hover:text-[#0f172a] transition-colors" aria-hidden="true" />
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>

                        {/* Exams Sidebar */}
                        <div className="lg:col-span-4 space-y-3">
                            <h3 className="text-[14.5px] font-semibold text-[#0f172a] flex items-center gap-2">
                                <ClipboardList size={15} className="text-[#c2410c]" aria-hidden="true" />
                                Assessments
                            </h3>
                            {exams.length === 0 ? (
                                <div className="ent-card border-dashed p-8 text-center">
                                    <ClipboardList className="w-8 h-8 text-[#94a3b8] mx-auto mb-2" aria-hidden="true" />
                                    <p className="text-[12.5px] text-[#64748b]">No exams available.</p>
                                </div>
                            ) : (
                                <div className="space-y-3">
                                    {exams.map(exam => (
                                        <button
                                            key={exam.id}
                                            type="button"
                                            onClick={() => startExam(exam)}
                                            disabled={examLoading}
                                            className="w-full text-left ent-card ent-card-interactive p-4 group"
                                        >
                                            <div className="flex items-start gap-3">
                                                <div className="w-9 h-9 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                                    <ClipboardList size={16} aria-hidden="true" />
                                                </div>
                                                <div className="flex-1 min-w-0">
                                                    <h4 className="text-[13.5px] font-semibold text-[#0f172a] mb-0.5">{exam.title}</h4>
                                                    <div className="flex gap-2 text-[11.5px] text-[#64748b] tabular-nums">
                                                        <span>{exam._count?.questions || 0} questions</span>
                                                        <span>·</span>
                                                        <span>Pass: {exam.passingScore}%</span>
                                                    </div>
                                                </div>
                                                <ArrowRight size={15} className="text-[#94a3b8] group-hover:text-[#0f172a] transition-colors mt-1 shrink-0" aria-hidden="true" />
                                            </div>
                                        </button>
                                    ))}
                                </div>
                            )}
                        </div>
                    </div>
                </div>
            )}

            {/* ─── LECTURE VIEW ───────────────────────────────────────── */}
            {view === 'lecture' && selectedLecture && (
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                    {/* Video / Content Area */}
                    <div className="lg:col-span-8 space-y-4">
                        {selectedLecture.videoUrl ? (
                            <div className="rounded-xl overflow-hidden bg-[#111827] shadow-[var(--shadow-md)]">
                                {(() => {
                                    const embedUrl = getEmbedUrl(selectedLecture.videoUrl);
                                    if (selectedLecture.videoUrl.match(/\.(mp4|webm|ogg)(\?.*)?$/i)) {
                                        return (
                                            <video
                                                controls
                                                className="w-full aspect-video"
                                                src={selectedLecture.videoUrl}
                                            >
                                                Your browser does not support the video tag.
                                            </video>
                                        );
                                    }
                                    return (
                                        <iframe
                                            src={embedUrl || selectedLecture.videoUrl}
                                            className="w-full aspect-video"
                                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                                            allowFullScreen
                                        />
                                    );
                                })()}
                            </div>
                        ) : (
                            <div className="ent-card ent-hero-tint p-10 text-center">
                                <div className="w-12 h-12 rounded-full bg-white/90 text-[#1d4ed8] flex items-center justify-center mx-auto mb-3 shadow-sm">
                                    <FileText size={22} aria-hidden="true" />
                                </div>
                                <p className="text-[13.5px] font-medium text-[#334155]">This lecture contains reading material below.</p>
                            </div>
                        )}

                        {/* Below Video: Content & Actions */}
                        <div className="ent-card p-6 space-y-5">
                            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
                                <div>
                                    <h2 className="text-[19px] font-semibold text-[#0f172a] tracking-[-0.02em]">{selectedLecture.title}</h2>
                                    {selectedLecture.description && (
                                        <div
                                            className="text-[13px] text-[#475569] mt-1.5 prose prose-slate max-w-none prose-sm"
                                            dangerouslySetInnerHTML={{ __html: selectedLecture.description }}
                                        />
                                    )}
                                </div>
                                {!selectedLecture.completed ? (
                                    <button
                                        type="button"
                                        onClick={markComplete}
                                        disabled={markingComplete}
                                        className="btn-primary gap-1.5 shrink-0"
                                    >
                                        {markingComplete ? 'Saving…' : (
                                            <><CheckCircle size={14} aria-hidden="true" /> Mark complete</>
                                        )}
                                    </button>
                                ) : (
                                    <span className="ent-badge ent-badge-success !py-1.5 !px-3.5 text-[12px] shrink-0">
                                        <CheckCircle size={13.5} aria-hidden="true" /> Completed
                                    </span>
                                )}
                            </div>

                            {/* Reading material */}
                            {selectedLecture.content && (
                                <div className="p-4 bg-[#f8fafc] rounded-xl border border-slate-900/[0.06]">
                                    <h4 className="text-[12px] font-semibold text-[#64748b] mb-2">Reading material</h4>
                                    <div
                                        className="prose prose-sm max-w-none text-[#334155] leading-relaxed"
                                        dangerouslySetInnerHTML={{ __html: selectedLecture.content }}
                                    />
                                </div>
                            )}

                            {/* Navigation */}
                            <div className="flex justify-between items-center pt-4 border-t border-slate-900/[0.06]">
                                {(() => {
                                    const currentIdx = lectures.findIndex(l => l.id === selectedLecture.id);
                                    const prevLecture = currentIdx > 0 ? lectures[currentIdx - 1] : null;
                                    const nextLecture = currentIdx < lectures.length - 1 ? lectures[currentIdx + 1] : null;
                                    return (
                                        <>
                                            {prevLecture ? (
                                                <button
                                                    type="button"
                                                    onClick={() => openLecture(prevLecture)}
                                                    className="btn-secondary py-1.5 px-3.5 text-[12px] gap-1"
                                                >
                                                    <ChevronLeft size={14} aria-hidden="true" /> Previous lecture
                                                </button>
                                            ) : <div />}
                                            {nextLecture ? (
                                                <button
                                                    type="button"
                                                    onClick={() => openLecture(nextLecture)}
                                                    className="btn-primary py-1.5 px-3.5 text-[12px] gap-1"
                                                >
                                                    Next lecture <ChevronRight size={14} aria-hidden="true" />
                                                </button>
                                            ) : <div />}
                                        </>
                                    );
                                })()}
                            </div>
                        </div>
                    </div>

                    {/* Side: Lecture List */}
                    <div className="lg:col-span-4 ent-card overflow-hidden">
                        <div className="px-4 py-3.5 border-b border-slate-900/[0.06] flex items-center justify-between">
                            <h4 className="text-[13.5px] font-semibold text-[#0f172a]">Course content</h4>
                            <span className="text-[11.5px] font-medium text-[#64748b] tabular-nums">{completedCount}/{totalLectures} completed</span>
                        </div>
                        <div className="divide-y divide-slate-900/[0.05] max-h-[65vh] overflow-y-auto">
                            {lectures.map((lec, idx) => (
                                <button
                                    key={lec.id}
                                    type="button"
                                    onClick={() => openLecture(lec)}
                                    className={`w-full text-left px-4 py-3 flex items-center gap-3 hover:bg-white/70 transition-colors ${
                                        lec.id === selectedLecture.id ? 'bg-[#e8f2ff]/60' : ''
                                    }`}
                                >
                                    <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 ${
                                        lec.completed
                                            ? 'bg-[#e6f7ee] text-[#15803d]'
                                            : lec.id === selectedLecture.id
                                                ? 'bg-[#111827] text-white'
                                                : 'bg-[#eef2f6] text-[#64748b]'
                                    }`}>
                                        {lec.completed ? (
                                            <CheckCircle size={12.5} aria-hidden="true" />
                                        ) : (
                                            <span className="text-[11px] font-semibold tabular-nums">{lec.order || idx + 1}</span>
                                        )}
                                    </div>
                                    <span className={`text-[12.5px] truncate ${
                                        lec.id === selectedLecture.id
                                            ? 'font-semibold text-[#0f172a]'
                                            : lec.completed
                                                ? 'font-medium text-[#64748b]'
                                                : 'font-medium text-[#334155]'
                                    }`}>
                                        {lec.title}
                                    </span>
                                </button>
                            ))}
                        </div>
                    </div>
                </div>
            )}

            {/* ─── EXAM VIEW ─────────────────────────────────────────── */}
            {view === 'exam' && selectedExam && (
                <div className="max-w-3xl mx-auto w-full space-y-5">
                    <div>
                        <button
                            type="button"
                            onClick={() => setView('syllabus')}
                            className="btn-secondary py-1.5 px-3 text-[12px] gap-1 mb-3"
                        >
                            <ChevronLeft size={13} aria-hidden="true" /> Back to syllabus
                        </button>
                        <div className="ent-card ent-hero-tint p-5">
                            <div className="flex items-start gap-3 mb-3">
                                <div className="w-10 h-10 rounded-full bg-[#fff2e5] text-[#c2410c] flex items-center justify-center shrink-0">
                                    <ClipboardList size={18} aria-hidden="true" />
                                </div>
                                <div>
                                    <h2 className="text-[18px] font-semibold text-[#0f172a]">{selectedExam.title}</h2>
                                    {selectedExam.description && (
                                        <div
                                            className="text-[12.5px] text-[#475569] mt-0.5 prose prose-slate max-w-none prose-sm"
                                            dangerouslySetInnerHTML={{ __html: selectedExam.description }}
                                        />
                                    )}
                                </div>
                            </div>
                            <div className="flex flex-wrap gap-2">
                                <span className="ent-badge ent-badge-info tabular-nums">{examQuestions.length} questions</span>
                                <span className="ent-badge ent-badge-warning tabular-nums">Passing score: {selectedExam.passingScore}%</span>
                            </div>
                        </div>
                    </div>

                    {/* Questions */}
                    <div className="space-y-4">
                        {examQuestions.map((q, qIdx) => (
                            <div key={q.id} className="ent-card p-5 space-y-4">
                                <div className="flex items-start gap-3">
                                    <span className="text-[12px] font-semibold text-white bg-[#111827] w-7 h-7 rounded-full flex items-center justify-center shrink-0 tabular-nums">
                                        {qIdx + 1}
                                    </span>
                                    <h4 className="text-[14px] font-semibold text-[#0f172a] leading-snug pt-0.5">{q.questionText}</h4>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 sm:pl-10">
                                    {q.options.map((opt, oIdx) => {
                                        const isSelected = answers[q.id!] === oIdx;
                                        return (
                                            <button
                                                key={oIdx}
                                                type="button"
                                                onClick={() => selectAnswer(q.id!, oIdx)}
                                                className={`text-left p-3.5 rounded-xl border transition-all text-[12.5px] font-medium flex items-center gap-2.5 ${
                                                    isSelected
                                                        ? 'border-[#111827] bg-[#111827] text-white shadow-[0_6px_14px_-4px_rgba(17,24,39,0.35)]'
                                                        : 'border-slate-900/[0.08] bg-white/80 hover:bg-white text-[#334155]'
                                                }`}
                                            >
                                                <span className={`inline-flex items-center justify-center w-6 h-6 rounded-full text-[11px] font-semibold shrink-0 ${
                                                    isSelected ? 'bg-white/20 text-white' : 'bg-[#eef2f6] text-[#64748b]'
                                                }`}>
                                                    {String.fromCharCode(65 + oIdx)}
                                                </span>
                                                <span>{opt}</span>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        ))}
                    </div>

                    {/* Submit */}
                    <div className="flex justify-between items-center pt-2">
                        <p className="text-[12.5px] text-[#64748b] tabular-nums">
                            {Object.keys(answers).length} of {examQuestions.length} answered
                        </p>
                        <button
                            type="button"
                            onClick={submitExam}
                            disabled={submitting}
                            className="btn-primary px-6 py-2.5"
                        >
                            {submitting ? 'Grading…' : 'Submit exam'}
                        </button>
                    </div>
                </div>
            )}

            {/* ─── RESULT VIEW ───────────────────────────────────────── */}
            {view === 'result' && result && (
                <div className="py-6 flex items-center justify-center min-h-[55vh]">
                    <div className="max-w-md w-full text-center">
                        {result.alreadyPassed ? (
                            <div className="ent-card ent-hero-tint p-8 space-y-4">
                                <div className="w-16 h-16 bg-[#e6f7ee] text-[#15803d] rounded-full flex items-center justify-center mx-auto">
                                    <Trophy size={30} aria-hidden="true" />
                                </div>
                                <h2 className="text-[20px] font-semibold text-[#0f172a]">Already passed</h2>
                                <p className="text-[13px] text-[#475569]">
                                    You have already passed this exam with a score of <strong className="text-[#0f172a] tabular-nums">{result.submission?.score}%</strong>.
                                </p>
                                <button type="button" onClick={() => setView('syllabus')} className="btn-primary">
                                    Back to syllabus
                                </button>
                            </div>
                        ) : result.passed ? (
                            <div className="ent-card ent-hero-tint p-8 space-y-5">
                                <div className="w-16 h-16 bg-[#e6f7ee] text-[#15803d] rounded-full flex items-center justify-center mx-auto">
                                    <Trophy size={32} aria-hidden="true" />
                                </div>
                                <div>
                                    <h2 className="text-[22px] font-semibold text-[#15803d]">Congratulations!</h2>
                                    <p className="text-[13px] text-[#475569] mt-1">You passed the exam.</p>
                                </div>

                                <div className="bg-white/85 rounded-xl p-4 border border-white shadow-sm">
                                    <div className="grid grid-cols-3 gap-4 text-center">
                                        <div>
                                            <p className="text-[11.5px] font-medium text-[#64748b]">Score</p>
                                            <p className="text-[22px] font-semibold text-[#15803d] tabular-nums mt-0.5">{result.scorePercentage}%</p>
                                        </div>
                                        <div>
                                            <p className="text-[11.5px] font-medium text-[#64748b]">Correct</p>
                                            <p className="text-[22px] font-semibold text-[#0f172a] tabular-nums mt-0.5">{result.correctCount}/{result.totalQuestions}</p>
                                        </div>
                                        <div>
                                            <p className="text-[11.5px] font-medium text-[#64748b]">Status</p>
                                            <span className="ent-badge ent-badge-success mt-2">Passed</span>
                                        </div>
                                    </div>
                                </div>

                                {result.certificateCreated && (
                                    <div className="bg-[#fff2e5]/80 border border-white rounded-xl p-4">
                                        <Award size={22} className="text-[#c2410c] mx-auto mb-1.5" aria-hidden="true" />
                                        <p className="text-[13px] font-semibold text-[#c2410c]">Certificate issued</p>
                                        <p className="text-[12px] text-[#475569] mt-0.5">A completion certificate has been generated.</p>
                                        <Link href="/hrms/certificates" className="text-[12px] font-semibold text-[#0f172a] mt-2 inline-block hover:underline">
                                            View certificates →
                                        </Link>
                                    </div>
                                )}

                                <button type="button" onClick={() => setView('syllabus')} className="btn-primary">
                                    Back to syllabus
                                </button>
                            </div>
                        ) : (
                            <div className="ent-card p-8 space-y-5">
                                <div className="w-16 h-16 bg-[#fdecec] text-[#be123c] rounded-full flex items-center justify-center mx-auto">
                                    <X size={30} aria-hidden="true" />
                                </div>
                                <div>
                                    <h2 className="text-[20px] font-semibold text-[#be123c]">Not quite there</h2>
                                    <p className="text-[13px] text-[#475569] mt-1">You didn&apos;t meet the passing score this time.</p>
                                </div>

                                <div className="bg-[#f8fafc] rounded-xl p-4 border border-slate-900/[0.06]">
                                    <div className="grid grid-cols-3 gap-4 text-center">
                                        <div>
                                            <p className="text-[11.5px] font-medium text-[#64748b]">Score</p>
                                            <p className="text-[22px] font-semibold text-[#be123c] tabular-nums mt-0.5">{result.scorePercentage}%</p>
                                        </div>
                                        <div>
                                            <p className="text-[11.5px] font-medium text-[#64748b]">Correct</p>
                                            <p className="text-[22px] font-semibold text-[#0f172a] tabular-nums mt-0.5">{result.correctCount}/{result.totalQuestions}</p>
                                        </div>
                                        <div>
                                            <p className="text-[11.5px] font-medium text-[#64748b]">Required</p>
                                            <p className="text-[22px] font-semibold text-[#c2410c] tabular-nums mt-0.5">{selectedExam?.passingScore}%</p>
                                        </div>
                                    </div>
                                </div>

                                <div className="flex gap-2.5 justify-center">
                                    <button type="button" onClick={() => setView('syllabus')} className="btn-secondary">
                                        Back to syllabus
                                    </button>
                                    <button type="button" onClick={() => { if (selectedExam) startExam(selectedExam); }} className="btn-primary gap-1.5">
                                        <RotateCcw size={14} aria-hidden="true" /> Retry exam
                                    </button>
                                </div>
                            </div>
                        )}
                    </div>
                </div>
            )}
        </div>
    );
}
