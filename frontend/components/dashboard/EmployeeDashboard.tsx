'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  Users,
  Clock,
  ChevronRight,
  Activity,
  Zap,
  Calendar,
  Briefcase,
} from 'lucide-react';
import api from '@/lib/api';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import dynamic from 'next/dynamic';
import { usePermission } from '@/hooks/usePermission';
import { useToast } from '@/hooks/useToast';
import { formatDate, formatTime } from '@/lib/format';
import { fallbackStatusLabel } from '@/lib/api/project-statuses';

const chartLoading = () => (
  <div className="h-full w-full animate-pulse rounded-xl bg-slate-900/[0.04]" aria-hidden="true" />
);
const ProjectDistributionChart = dynamic(
  () => import('./EmployeeCharts').then((m) => m.ProjectDistributionChart),
  { ssr: false, loading: chartLoading },
);
const TaskStatusPie = dynamic(
  () => import('./EmployeeCharts').then((m) => m.TaskStatusPie),
  { ssr: false, loading: chartLoading },
);

export default function EmployeeDashboard() {
  const { user } = usePermission();
  const toast = useToast();
  const [attendance, setAttendance] = useState<any>(null);
  const [leaves, setLeaves] = useState<any[]>([]);
  const [taskAnalysis, setTaskAnalysis] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const router = useRouter();

  useEffect(() => {
    loadMyData();
  }, []);

  const loadMyData = async () => {
    try {
      const [attRes, leaveRes, taskRes] = await Promise.all([
        api.get('/attendance-leave/today-status').catch(() => ({ data: {} })),
        api.get('/attendance-leave/my-balances').catch(() => ({ data: [] })),
        api.get('/tasks/analysis/me').catch(() => ({ data: null })),
      ]);

      setAttendance(attRes.data);
      setLeaves(leaveRes.data || []);
      setTaskAnalysis(taskRes.data);
    } catch (error) {
      console.error('Failed to load employee data', error);
    } finally {
      setLoading(false);
    }
  };

  const checkIn = async () => {
    try {
      await api.post('/attendance-leave/check-in', { latitude: null, longitude: null });
      toast.success('Checked in successfully!');
      loadMyData();
    } catch (err: any) {
      console.error(err);
      toast.error(err?.response?.data?.error || err?.message || 'Failed to check in');
    }
  };

  const checkOut = async () => {
    try {
      await api.post('/attendance-leave/check-out');
      toast.success('Checked out successfully!');
      loadMyData();
    } catch (err: any) {
      toast.error(err.response?.data?.error || 'Failed to check out');
    }
  };

  if (loading) return <LoadingSpinner />;

  const statusTone =
    attendance?.checkedIn && !attendance?.checkedOut
      ? 'ent-badge-success'
      : attendance?.checkedOut
        ? 'ent-badge-info'
        : 'ent-badge-neutral';

  const statusText =
    attendance?.checkedIn && !attendance?.checkedOut
      ? 'Checked in'
      : attendance?.checkedOut
        ? 'Completed'
        : 'Not started';

  return (
    <div className="space-y-5 animate-fade-in pb-6">
      <div className="pt-1">
        <h1 className="text-[24px] font-semibold tracking-[-0.03em] text-[#0f172a] leading-tight">
          My workspace
        </h1>
        <p className="mt-0.5 text-[13px] text-[#64748b]">
          Welcome back, {user?.firstName}. Here is your daily briefing.
        </p>
      </div>

      {/* Top Row: Attendance + Leaves + Quick Actions */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* 1. Attendance Hero */}
        <section className="ent-card ent-hero-tint p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Attendance</h2>
              <p className="text-[12px] text-[#64748b] mt-0.5">Today&apos;s shift log</p>
            </div>
            <span className={`ent-badge ${statusTone}`}>{statusText}</span>
          </div>

          <div className="grid grid-cols-2 gap-3 py-3 border-y border-slate-900/[0.06]">
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">Check in</p>
              <p className="text-[17px] font-semibold text-[#0f172a] tabular-nums mt-0.5">
                {attendance?.checkInTime
                  ? formatTime(attendance.checkInTime, { hour: '2-digit', minute: '2-digit' })
                  : '--:--'}
              </p>
            </div>
            <div>
              <p className="text-[11px] font-medium text-[#64748b]">Check out</p>
              <p className="text-[17px] font-semibold text-[#0f172a] tabular-nums mt-0.5">
                {attendance?.checkOutTime
                  ? formatTime(attendance.checkOutTime, { hour: '2-digit', minute: '2-digit' })
                  : '--:--'}
              </p>
            </div>
          </div>

          <div>
            {!attendance?.hasRecord && (
              <button onClick={checkIn} className="w-full btn-primary h-9">
                Check in now
              </button>
            )}
            {attendance?.checkedIn && !attendance?.checkedOut && (
              <button
                onClick={checkOut}
                className="w-full h-9 rounded-full bg-[#fff2e5] text-[#c2410c] font-medium text-[12.5px] hover:bg-[#ffe5cc] transition-colors"
              >
                Check out
              </button>
            )}
            {attendance?.checkedOut && (
              <div className="w-full h-9 rounded-full bg-white/70 text-[#64748b] font-medium text-[12.5px] flex items-center justify-center">
                Shift completed
              </div>
            )}
          </div>
        </section>

        {/* 2. Leave Balances */}
        <section className="ent-card p-5 flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Leave balance</h2>
              <p className="text-[12px] text-[#64748b] mt-0.5">Available days</p>
            </div>
            <span className="w-8 h-8 rounded-full bg-[#e6f7ee] text-[#15803d] flex items-center justify-center shrink-0">
              <Calendar size={15} />
            </span>
          </div>

          <div className="space-y-2 flex-1">
            {leaves.length > 0 ? (
              leaves.map((leave: any, i: number) => (
                <div
                  key={i}
                  className="flex justify-between items-center px-3 py-2 bg-white/60 border border-white rounded-xl"
                >
                  <span className="text-[12.5px] font-medium text-[#334155]">
                    {leave.leaveType.name}
                  </span>
                  <span className="text-[15px] font-semibold text-[#0f172a] tabular-nums">
                    {leave.balance}
                  </span>
                </div>
              ))
            ) : (
              <p className="text-center py-6 text-[12.5px] text-[#64748b]">No leave balances found.</p>
            )}
          </div>

          <Link href="/hrms/leaves" className="btn-secondary w-full h-9">
            Apply for leave
          </Link>
        </section>

        {/* 3. Quick Links */}
        <section className="ent-card p-5 flex flex-col gap-3">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="text-[14.5px] font-semibold text-[#0f172a]">Quick actions</h2>
              <p className="text-[12px] text-[#64748b] mt-0.5">Jump to daily tools</p>
            </div>
            <span className="w-8 h-8 rounded-full bg-[#e8f2ff] text-[#1d4ed8] flex items-center justify-center shrink-0">
              <Briefcase size={15} />
            </span>
          </div>

          <div className="space-y-1.5">
            {[
              { href: '/hrms/leaves', title: 'My leaves', desc: 'View history & status', icon: Calendar, tone: 'bg-[#e8f2ff] text-[#1d4ed8]' },
              { href: '/hrms/my-attendance', title: 'Attendance log', desc: 'Review your timesheets', icon: Clock, tone: 'bg-[#e6f7ee] text-[#15803d]' },
              { href: '/hrms/employees', title: 'Directory', desc: 'Find colleagues', icon: Users, tone: 'bg-[#f1ebff] text-[#6d28d9]' },
            ].map((item) => (
              <Link
                key={item.href}
                href={item.href}
                className="flex items-center gap-3 p-2.5 rounded-xl bg-white/50 hover:bg-white/90 border border-white/80 transition-colors group"
              >
                <span className={`w-8 h-8 rounded-xl flex items-center justify-center shrink-0 ${item.tone}`}>
                  <item.icon size={15} />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-[12.5px] font-medium text-[#0f172a] truncate">{item.title}</p>
                  <p className="text-[11px] text-[#64748b] truncate">{item.desc}</p>
                </div>
                <ChevronRight size={14} className="text-[#94a3b8] group-hover:text-[#0f172a] transition-colors" />
              </Link>
            ))}
          </div>
        </section>
      </div>

      {/* Task Analysis Bento */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        <div className="lg:col-span-8 space-y-4">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
            {[
              { label: 'Total tasks', value: taskAnalysis?.stats?.total || 0, pill: 'ent-badge-neutral' },
              { label: 'Completed', value: taskAnalysis?.stats?.completed || 0, pill: 'ent-badge-success' },
              { label: 'In progress', value: taskAnalysis?.stats?.inProgress || 0, pill: 'ent-badge-warning' },
              { label: 'Overdue', value: taskAnalysis?.stats?.overdue || 0, pill: 'ent-badge-danger' },
            ].map((k) => (
              <div key={k.label} className="ent-card p-4">
                <p className="text-[11.5px] font-medium text-[#64748b]">{k.label}</p>
                <div className="flex items-baseline justify-between gap-2 mt-1.5">
                  <span className="text-[22px] font-semibold text-[#0f172a] tabular-nums">{k.value}</span>
                </div>
              </div>
            ))}
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <section className="ent-card p-5">
              <div className="flex justify-between items-center mb-4">
                <h3 className="text-[14px] font-semibold text-[#0f172a]">Project distribution</h3>
                <Activity size={15} className="text-[#64748b]" />
              </div>
              <div className="h-48 w-full">
                {(taskAnalysis?.projectData || []).length === 0 ? (
                  <div className="h-full flex items-center justify-center text-[12px] text-[#64748b] rounded-xl border border-dashed border-slate-900/[0.1]">
                    No project data yet
                  </div>
                ) : (
                  <ProjectDistributionChart data={taskAnalysis?.projectData || []} />
                )}
              </div>
              {(taskAnalysis?.projectData || []).length > 0 && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {taskAnalysis.projectData.map((p: any, i: number) => (
                    <span key={i} className="ent-badge ent-badge-neutral">
                      {p.name} ({p.count})
                    </span>
                  ))}
                </div>
              )}
            </section>

            <section className="ent-card p-5">
              <h3 className="text-[14px] font-semibold text-[#0f172a] mb-4">Task status mix</h3>
              <div className="h-48 w-full">
                <TaskStatusPie stats={taskAnalysis?.stats} />
              </div>
            </section>
          </div>
        </div>

        {/* Recent Activity (Soft Lavender-Sky Tip Card) */}
        <section className="lg:col-span-4 ent-tip-card p-5 flex flex-col justify-between gap-4">
          <div>
            <h3 className="text-[14.5px] font-semibold text-[#0f172a] flex items-center gap-2 mb-4">
              <Zap size={14} className="text-[#6d28d9]" />
              Recent activity
            </h3>
            <div className="space-y-2.5">
              {taskAnalysis?.recentTasks?.length > 0 ? (
                taskAnalysis.recentTasks.map((task: any, i: number) => (
                  <button
                    key={i}
                    type="button"
                    onClick={() => router.push(`/projects/${task.projectId}/tasks?taskId=${task.id}`)}
                    className="w-full text-left p-3 rounded-xl bg-white/75 hover:bg-white border border-white transition-colors"
                  >
                    <p className="text-[11px] font-medium text-[#64748b] truncate">
                      {task.projectName || 'Internal'}
                    </p>
                    <p className="text-[12.5px] font-medium text-[#0f172a] mt-0.5 truncate">
                      {task.title}
                    </p>
                    <div className="flex items-center gap-2 mt-1.5">
                      <span
                        className={`ent-badge ${
                          task.status === 'completed' || task.status === 'done'
                            ? 'ent-badge-success'
                            : task.status === 'todo'
                              ? 'ent-badge-neutral'
                              : 'ent-badge-warning'
                        }`}
                      >
                        {fallbackStatusLabel(task.status)}
                      </span>
                      <span className="text-[11px] text-[#64748b]">{formatDate(task.updatedAt)}</span>
                    </div>
                  </button>
                ))
              ) : (
                <p className="text-center py-8 text-[12.5px] text-[#64748b]">No recent activity</p>
              )}
            </div>
          </div>

          <Link href="/projects" className="btn-primary w-full h-9">
            Open projects
          </Link>
        </section>
      </div>
    </div>
  );
}
