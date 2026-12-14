'use client';

import { useAuth, auth } from '@/lib/auth';

/**
 * Client-side gate for the Platform Admin (superadmin) surface.
 *
 * Mirrors the Sidebar's `isSuperAdmin` check: a user is allowed only when one of
 * their roles is "Super Admin" or "Platform Admin" (case-insensitive).
 *
 * Roles may arrive either as plain strings (`'Super Admin'`) or as objects
 * (`{ role: { name } }` / `{ name }`); both shapes are normalised here.
 *
 * We fall back to the synchronously-available localStorage user so the very
 * first render already knows the answer (no AccessDenied flash / no premature
 * data fetch while `useAuth` is still resolving).
 */
export const useSuperAdminAccess = (): boolean => {
    const { user } = useAuth();
    const currentUser = user ?? auth.getUser();

    return !!currentUser?.roles?.some((r: any) => {
        const name = typeof r === 'string' ? r : r?.role?.name ?? r?.name;
        if (typeof name !== 'string') return false;
        const normalized = name.toLowerCase();
        return normalized === 'super admin' || normalized === 'platform admin';
    });
};
