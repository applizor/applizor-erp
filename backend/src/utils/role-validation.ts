/**
 * Role trust helpers (Phase A security fixes).
 *
 * Platform-admin aur role assignment ke decisions naam par nahi, DB flags par hote hain:
 * - Platform role = naam ('Super Admin' | 'Platform Admin') AND isSystem === true.
 *   Sirf naam milne se tenant ke dwara banaya gaya role platform nahi banta.
 * - Tenant caller sirf apni company ki non-system roles assign kar sakta hai.
 * - Platform admin caller (upar wali paribhasha) koi bhi role assign kar sakta hai.
 */

export const PLATFORM_ROLE_NAMES = ['Super Admin', 'Platform Admin'];

export interface RoleLike {
    name?: string | null;
    companyId?: string | null;
    isSystem?: boolean | null;
}

export function isPlatformRole(role: RoleLike | null | undefined): boolean {
    return !!role && role.isSystem === true && PLATFORM_ROLE_NAMES.includes(role.name || '');
}

export function userIsPlatformAdmin(user: any): boolean {
    return !!user?.roles?.some((ur: any) => isPlatformRole(ur?.role ?? ur));
}

export function isAssignableRole(
    role: RoleLike | null | undefined,
    callerCompanyId: string | null | undefined,
    callerIsPlatformAdmin: boolean,
): boolean {
    if (!role) return false;
    if (callerIsPlatformAdmin) return true;
    if (role.isSystem) return false;
    // Reserved platform naam wali tenant role bhi assignable nahi hai
    // (PermissionService jaise naam-based bypasses ko rokne ke liye).
    if (role.name && isReservedPlatformRoleName(role.name)) return false;
    return !!callerCompanyId && role.companyId === callerCompanyId;
}

export function isReservedPlatformRoleName(name: string): boolean {
    const normalized = (name || '').trim().toLowerCase();
    return normalized === 'super admin' || normalized === 'platform admin';
}
