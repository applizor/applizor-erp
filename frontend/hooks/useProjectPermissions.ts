'use client';

import { useMemo, useCallback } from 'react';
import { useAuth } from '@/lib/auth';
import {
    canProject,
    mergeProjectPermissions,
    normalizeProjectRole,
    type ProjectPermissionAction,
    type ProjectPermissionMatrix,
    type ProjectPermissionModule,
    type ProjectRole,
} from '@/lib/project-permissions';

export type {
    ProjectPermissionAction,
    ProjectPermissionMatrix,
    ProjectPermissionModule,
    ProjectRole,
};

/** Global role names arrive as strings or `{ role: { name } }` objects. */
const roleName = (value: any): string => {
    if (!value) return '';
    if (typeof value === 'string') return value.toLowerCase();
    const name = value?.role?.name ?? value?.name ?? value?.role ?? '';
    return typeof name === 'string' ? name.toLowerCase() : '';
};

/**
 * Project role + permission matrix for a single project.
 *
 * Defaults live in `lib/project-permissions.ts` (the single source shared with
 * the settings matrix editor). Never define a second default matrix here.
 */
export const useProjectPermissions = (project: any) => {
    const { user } = useAuth();

    const { role, permissions, isGlobalAdmin } = useMemo(() => {
        if (!project || !user) {
            return { role: null, permissions: null, isGlobalAdmin: false };
        }

        const admin = !!user.roles?.some((r: any) => roleName(r) === 'admin');

        let effectiveRole: ProjectRole = 'viewer';
        if (admin) {
            effectiveRole = 'manager';
        } else {
            const memberRecord = project.members?.find(
                (m: any) => m.employee?.userId === user.id || m.userId === user.id
            );
            effectiveRole = memberRecord ? normalizeProjectRole(memberRecord.role) : 'viewer';
        }

        return {
            role: effectiveRole,
            // Stored matrix merged over shared defaults (missing modules filled in).
            permissions: mergeProjectPermissions(project.settings?.permissions),
            isGlobalAdmin: admin,
        };
    }, [project, user]);

    const can = useCallback(
        (module: ProjectPermissionModule, action: ProjectPermissionAction): boolean => {
            if (isGlobalAdmin) return true;
            return canProject(permissions, role, module, action);
        },
        [permissions, role, isGlobalAdmin]
    );

    return { role, can, canProject: can, permissions };
};
