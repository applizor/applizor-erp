'use client';

import { useMemo, useCallback } from 'react';
import { useAuth } from '@/lib/auth';

export type ProjectRole = 'manager' | 'lead' | 'member' | 'viewer';

export type ProjectPermissionModule = 'tasks' | 'milestones' | 'financials' | 'settings' | 'team';
export type ProjectPermissionAction = 'view' | 'create' | 'edit' | 'delete';

/**
 * Normalise a role value to a lowercase name.
 *
 * Roles arrive in several shapes across the app:
 *   - plain string:            'Manager'
 *   - user role object:        { role: { name: 'Manager' } }
 *   - membership object:       { name: 'Manager' } / { role: 'Manager' }
 */
const normalizeRoleName = (value: any): string => {
    if (!value) return '';
    if (typeof value === 'string') return value.toLowerCase();
    const name = value?.role?.name ?? value?.name ?? value?.role ?? '';
    return typeof name === 'string' ? name.toLowerCase() : '';
};

export const useProjectPermissions = (project: any) => {
    const { user } = useAuth();

    const { role, permissions } = useMemo(() => {
        if (!project || !user) return { role: null, permissions: null };

        // 1. Determine Role
        let effectiveRole: ProjectRole = 'viewer'; // Default

        // Check if Global Admin
        if (user.roles?.some((r: any) => normalizeRoleName(r) === 'admin')) {
            effectiveRole = 'manager';
        } else {
            // Check Project Member List
            const memberRecord = project.members?.find(
                (m: any) => m.employee?.userId === user.id || m.userId === user.id
            );

            if (memberRecord) {
                effectiveRole = (normalizeRoleName(memberRecord.role) as ProjectRole) || 'member';
            } else {
                effectiveRole = 'viewer';
            }
        }

        // 2. Get Permissions Matrix
        const matrix = project.settings?.permissions || {
            manager: {
                tasks: { view: true, create: true, edit: true, delete: true },
                milestones: { view: true, create: true, edit: true, delete: true },
                financials: { view: true, create: true, edit: true, delete: true },
                settings: { view: true, edit: true },
                team: { view: true, edit: true }
            },
            lead: {
                tasks: { view: true, create: true, edit: true, delete: true },
                milestones: { view: true, create: true, edit: true, delete: true },
                financials: { view: false, create: false, edit: false, delete: false },
                settings: { view: false, edit: false },
                team: { view: true, edit: true }
            },
            member: {
                tasks: { view: true, create: true, edit: true, delete: false },
                milestones: { view: true, create: false, edit: false, delete: false },
                financials: { view: false, create: false, edit: false, delete: false },
                settings: { view: false, edit: false },
                team: { view: true, edit: false }
            },
            viewer: {
                tasks: { view: true, create: false, edit: false, delete: false },
                milestones: { view: true, create: false, edit: false, delete: false },
                financials: { view: false, create: false, edit: false, delete: false },
                settings: { view: false, edit: false },
                team: { view: true, edit: false }
            }
        };

        return { role: effectiveRole, permissions: matrix };
    }, [project, user]);

    const can = useCallback((module: ProjectPermissionModule, action: ProjectPermissionAction): boolean => {
        if (!role || !permissions) return false;

        // Global Admins always have full access
        if (user?.roles?.some((r: any) => normalizeRoleName(r) === 'admin')) {
            return true;
        }

        // Check specific permission
        const rolePermissions = (permissions as any)[role];
        if (!rolePermissions) return false;

        const modulePermissions = (rolePermissions as any)[module];
        if (!modulePermissions) return false;

        return !!(modulePermissions as any)[action];
    }, [role, permissions, user]);

    return { role, can };
};
