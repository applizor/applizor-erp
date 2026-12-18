'use client';

import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { DashboardSkeleton } from '@/components/skeletons/DashboardSkeleton';
import { GettingStartedChecklist } from '@/components/dashboard/GettingStartedChecklist';
import { usePermission } from '@/hooks/usePermission';

// Each role view is its own chunk: Recharts (admin/employee) and the LMS widgets
// (student) only download for the view the user actually sees.
const AdminEnterpriseDashboard = dynamic(
  () => import('@/components/dashboard/AdminEnterpriseDashboard'),
  { ssr: false, loading: () => <DashboardSkeleton /> }
);

const StudentDashboard = dynamic(
  () => import('@/components/dashboard/StudentDashboard'),
  { ssr: false, loading: () => <DashboardSkeleton /> }
);

const EmployeeDashboard = dynamic(
  () => import('@/components/dashboard/EmployeeDashboard'),
  { ssr: false, loading: () => <DashboardSkeleton /> }
);

export default function DashboardPage() {
  const { can, user } = usePermission();
  const [loading, setLoading] = useState(true);

  const isStudent = user?.roles?.some((r: string) => r.toLowerCase() === 'student');
  // Admin view requires ability to read accounting data
  const isAdminView = can('Accounting', 'read');

  useEffect(() => {
    if (user) {
      setLoading(false);
    }
  }, [user]);

  if (loading) {
    return <DashboardSkeleton />;
  }

  return (
    <div className="animate-fade-in pb-20 px-2 lg:px-4 space-y-6">
      {!isStudent && <GettingStartedChecklist />}
      {isStudent ? <StudentDashboard /> : isAdminView ? <AdminEnterpriseDashboard /> : <EmployeeDashboard />}
    </div>
  );
}
