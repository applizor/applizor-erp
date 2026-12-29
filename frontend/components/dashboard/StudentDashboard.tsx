'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import {
  BookOpen,
  Award,
  CalendarDays,
  ChevronRight,
  GraduationCap,
  PlayCircle,
  Clock,
  CheckCircle,
} from 'lucide-react';
import api from '@/lib/api';
import { usePermission } from '@/hooks/usePermission';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { formatDateTime } from '@/lib/format';

interface EnrolledCourse {
  id: string;
  courseId: string;
  enrollmentDate: string;
  status: string;
  progress: number;
  grade?: string;
  course: {
    id: string;
    title: string;
    courseCode: string;
    description?: string;
    duration?: string;
    instructor?: {
      firstName: string;
      lastName: string;
    };
  };
}

interface UpcomingClass {
  id: string;
  title: string;
  meetingUrl: string;
  schedule: string;
  course?: {
    title: string;
  };
}

export default function StudentDashboard() {
  const { user } = usePermission();
  const [enrollments, setEnrollments] = useState<EnrolledCourse[]>([]);
  const [upcomingClasses, setUpcomingClasses] = useState<UpcomingClass[]>([]);
  const [certificates, setCertificates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    loadStudentData();
  }, []);

  const loadStudentData = async () => {
    try {
      const [enrollRes, classRes, certRes] = await Promise.all([
        api.get('/lms/enrollments').catch(() => ({ data: [] })),
        api.get('/lms/classes').catch(() => ({ data: [] })),
        api.get('/certificates').catch(() => ({ data: { certificates: [] } })),
      ]);

      setEnrollments(enrollRes.data || []);

      const now = new Date();
      const upcoming = (classRes.data || [])
        .filter((c: UpcomingClass) => new Date(c.schedule) > now)
        .sort((a: UpcomingClass, b: UpcomingClass) => new Date(a.schedule).getTime() - new Date(b.schedule).getTime())
        .slice(0, 5);
      setUpcomingClasses(upcoming);

      setCertificates(certRes.data?.certificates || certRes.data || []);
    } catch (error) {
      console.error('Failed to load student data', error);
    } finally {
      setLoading(false);
    }
  };

  if (loading) return <LoadingSpinner />;

  const activeCourses = enrollments.filter((e) => e.status === 'active');
  const completedCourses = enrollments.filter((e) => e.status === 'completed');
  const avgProgress =
    activeCourses.length > 0
      ? Math.round(activeCourses.reduce((sum, e) => sum + (e.progress || 0), 0) / activeCourses.length)
      : 0;

  return (
    <div className="space-y-5 animate-fade-in pb-6">
      <div className="flex items-center gap-3 pt-1">
        <div className="w-10 h-10 bg-[#111827] rounded-xl flex items-center justify-center shadow-[0_6px_14px_-4px_rgba(17,24,39,0.42)]">
          <GraduationCap className="w-5 h-5 text-white" />
        </div>
        <div>
          <h1 className="text-[22px] font-semibold tracking-[-0.03em] text-[#0f172a] leading-tight">
            Welcome, {user?.firstName}
          </h1>
          <p className="text-[13px] text-[#64748b]">Your learning journey at a glance.</p>
        </div>
      </div>

      {/* Stats Row */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        {[
          { label: 'Active courses', value: activeCourses.length, tone: 'ent-badge-info', tag: 'Enrolled' },
          { label: 'Completed', value: completedCourses.length, tone: 'ent-badge-success', tag: 'Finished' },
          { label: 'Avg progress', value: `${avgProgress}%`, tone: 'ent-badge-warning', tag: 'Pace' },
          { label: 'Certificates', value: certificates.length, tone: 'ent-badge-lavender', tag: 'Earned' },
        ].map((item) => (
          <div key={item.label} className="ent-card p-4">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[12px] font-medium text-[#64748b]">{item.label}</p>
              <span className={`ent-badge ${item.tone}`}>{item.tag}</span>
            </div>
            <p className="text-[24px] font-semibold text-[#0f172a] tabular-nums mt-1.5">{item.value}</p>
          </div>
        ))}
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Active Courses */}
        <div className="lg:col-span-8 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-[14.5px] font-semibold text-[#0f172a] flex items-center gap-2">
              <BookOpen size={15} className="text-[#111827]" />
              My active courses
            </h2>
            <Link href="/lms/courses" className="text-[12px] font-medium text-[#475569] hover:text-[#0f172a]">
              View all →
            </Link>
          </div>

          {activeCourses.length === 0 ? (
            <div className="ent-card p-10 text-center">
              <BookOpen className="w-8 h-8 text-[#94a3b8] mx-auto mb-2.5" />
              <p className="text-[13.5px] font-medium text-[#0f172a]">No active courses</p>
              <p className="text-[12px] text-[#64748b] mt-1">Contact your administrator for enrollment.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {activeCourses.map((enrollment) => (
                <Link
                  key={enrollment.id}
                  href={`/lms/courses/${enrollment.courseId}/classroom`}
                  className="ent-card ent-card-interactive p-4 block group"
                >
                  <div className="flex items-center gap-4">
                    <div className="w-10 h-10 bg-[#eef2f6] rounded-xl flex items-center justify-center shrink-0">
                      <PlayCircle size={18} className="text-[#111827]" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <span className="font-mono text-[10.5px] font-medium text-[#475569] bg-[#f1f5f9] px-2 py-0.5 rounded-md">
                        {enrollment.course?.courseCode}
                      </span>
                      <h3 className="text-[14px] font-semibold text-[#0f172a] truncate mt-1">
                        {enrollment.course?.title}
                      </h3>
                      {enrollment.course?.instructor && (
                        <p className="text-[12px] text-[#64748b] mt-0.5">
                          Instructor: {enrollment.course.instructor.firstName} {enrollment.course.instructor.lastName}
                        </p>
                      )}
                    </div>
                    <div className="shrink-0 text-right">
                      <div className="text-[15px] font-semibold text-[#0f172a] tabular-nums mb-1">
                        {enrollment.progress || 0}%
                      </div>
                      <div className="w-24 h-1.5 bg-slate-900/[0.08] rounded-full overflow-hidden">
                        <div
                          className="h-full bg-[#111827] rounded-full transition-all duration-300"
                          style={{ width: `${enrollment.progress || 0}%` }}
                        />
                      </div>
                    </div>
                    <ChevronRight size={15} className="text-[#94a3b8] group-hover:text-[#0f172a] shrink-0" />
                  </div>
                </Link>
              ))}
            </div>
          )}

          {completedCourses.length > 0 && (
            <div className="pt-2 space-y-2.5">
              <h2 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2">
                <CheckCircle size={15} className="text-[#15803d]" />
                Completed courses
              </h2>
              <div className="space-y-2">
                {completedCourses.map((enrollment) => (
                  <div key={enrollment.id} className="ent-card p-3.5 flex items-center gap-3">
                    <CheckCircle size={16} className="text-[#15803d] shrink-0" />
                    <span className="text-[13px] font-medium text-[#0f172a] flex-1 truncate">
                      {enrollment.course?.title}
                    </span>
                    {enrollment.grade && (
                      <span className="ent-badge ent-badge-success">Grade: {enrollment.grade}</span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>

        {/* Right Sidebar */}
        <div className="lg:col-span-4 space-y-4">
          <section className="ent-card p-5 space-y-3">
            <h3 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2">
              <CalendarDays size={15} className="text-[#1d4ed8]" />
              Upcoming classes
            </h3>
            {upcomingClasses.length === 0 ? (
              <p className="text-center py-6 text-[12px] text-[#64748b]">No upcoming classes scheduled.</p>
            ) : (
              <div className="space-y-2">
                {upcomingClasses.map((cls) => (
                  <a
                    key={cls.id}
                    href={cls.meetingUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block p-3 bg-[#e8f2ff]/60 hover:bg-[#e8f2ff] rounded-xl border border-white transition-colors"
                  >
                    <h4 className="text-[12.5px] font-medium text-[#0f172a]">{cls.title}</h4>
                    <div className="flex items-center gap-1.5 text-[11px] text-[#475569] mt-1">
                      <Clock size={11} />
                      <span>{formatDateTime(cls.schedule, { dateStyle: 'medium', timeStyle: 'short' })}</span>
                    </div>
                  </a>
                ))}
              </div>
            )}
            <Link href="/lms/classes" className="btn-secondary w-full h-9">
              View all classes
            </Link>
          </section>

          <section className="ent-tip-card p-5 space-y-3">
            <h3 className="text-[14px] font-semibold text-[#0f172a] flex items-center gap-2">
              <Award size={15} className="text-[#6d28d9]" />
              My certificates
            </h3>
            {certificates.length === 0 ? (
              <p className="text-center py-5 text-[12px] text-[#475569]">Complete courses to earn certificates.</p>
            ) : (
              <div className="space-y-2">
                {certificates.slice(0, 3).map((cert: any) => (
                  <div key={cert.id} className="p-3 bg-white/75 rounded-xl border border-white">
                    <h4 className="text-[12.5px] font-medium text-[#0f172a] truncate">
                      {cert.title || cert.courseName}
                    </h4>
                    <div className="flex items-center gap-2 mt-1">
                      <span className="ent-badge ent-badge-success">{cert.status}</span>
                      {cert.grade && <span className="text-[11px] text-[#475569]">Grade: {cert.grade}</span>}
                    </div>
                  </div>
                ))}
              </div>
            )}
            <Link href="/hrms/certificates" className="btn-primary w-full h-9">
              View certificates
            </Link>
          </section>
        </div>
      </div>
    </div>
  );
}
