'use client';

import { useAuth, User } from '@/lib/auth';
import { useCallback } from 'react';

export type PermissionAction = 'create' | 'read' | 'update' | 'delete';
// Keep in sync with backend SYSTEM_MODULES (backend/src/controllers/role.controller.ts).
export type PermissionModule =
    | 'Dashboard'
    | 'Company'
    | 'User'
    | 'Role'
    | 'Client'
    | 'Lead'
    | 'LeadActivity'
    | 'Deal'
    | 'DealActivity'
    | 'Quotation'
    | 'QuotationTemplate'
    | 'Invoice'
    | 'Payment'
    | 'Subscription'
    | 'Service'
    | 'Department'
    | 'Position'
    | 'Employee'
    | 'EmployeeTeam'
    | 'Attendance'
    | 'Leave'
    | 'LeaveType'
    | 'LeaveBalance'
    | 'Shift'
    | 'ShiftRoster'
    | 'Payroll'
    | 'Asset'
    | 'SalaryComponent'
    | 'SalaryStructure'
    | 'Loan'
    | 'FnF'
    | 'Recruitment'
    | 'RecruitmentBoard'
    | 'Performance'
    | 'OKR'
    | 'Document'
    | 'DocumentTemplate'
    | 'Project'
    | 'ProjectTask'
    | 'Timesheet'
    | 'Holiday'
    | 'Contract'
    | 'Accounting'
    | 'NewsCMS'
    | 'Policy'
    | 'Certificate'
    | 'CertificateTemplate'
    | 'Student'
    | 'Course'
    | 'CourseEnrollment'
    | 'OnlineClass'
    | 'Lecture'
    | 'Exam'
    | 'Ticket'
    | 'KnowledgeBase';

export const usePermission = () => {
    const { user } = useAuth();

    const can = useCallback((module: PermissionModule | string, action: PermissionAction): boolean => {
        if (!user) return false;

        // Admin override
        if (user.roles?.some(r => r.toLowerCase() === 'admin' || r.toLowerCase() === 'administrator')) {
            return true;
        }

        // If no permissions object, deny (unless admin)
        if (!user.permissions) return false;

        const perm = user.permissions[module];
        if (!perm) return false;

        // Map action to level field
        let level = 'none';
        switch (action) {
            case 'create': level = perm.createLevel; break;
            case 'read': level = perm.readLevel; break;
            case 'update': level = perm.updateLevel; break;
            case 'delete': level = perm.deleteLevel; break;
        }

        // 'none' means strictly no access
        return level !== 'none' && level !== undefined;
    }, [user]);

    // Helper for specific scopes if needed in UI (e.g. show "My" vs "All")
    const getScope = useCallback((module: PermissionModule | string, action: PermissionAction): 'all' | 'added' | 'owned' | 'none' => {
        if (!user || !user.permissions || !user.permissions[module]) return 'none';

        // Admin override - implicitly 'all'
        if (user.roles?.some(r => r.toLowerCase() === 'admin')) {
            return 'all';
        }

        const perm = user.permissions[module];
        let level = 'none';
        switch (action) {
            case 'create': level = perm.createLevel; break;
            case 'read': level = perm.readLevel; break;
            case 'update': level = perm.updateLevel; break;
            case 'delete': level = perm.deleteLevel; break;
        }
        return level as any;
    }, [user]);

    return { can, getScope, user };
};
