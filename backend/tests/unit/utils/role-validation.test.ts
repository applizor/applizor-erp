import { isPlatformRole, isAssignableRole, userIsPlatformAdmin, isReservedPlatformRoleName } from '@/utils/role-validation';

// T1 (Phase A): role-name trust khatm karne ke helpers.
// Platform role = naam + isSystem flag dono chahiye; tenant user sirf apni company ki non-system roles assign kar sakta hai.
describe('role-validation helpers', () => {
    const sysSuper = { id: '1', name: 'Super Admin', companyId: null, isSystem: true };
    const fakeSuper = { id: '2', name: 'Super Admin', companyId: 'comp-1', isSystem: false };
    const tenantRole = { id: '3', name: 'Team Lead', companyId: 'comp-1', isSystem: false };
    const foreignRole = { id: '4', name: 'Manager', companyId: 'comp-2', isSystem: false };

    it('isPlatformRole: naam + isSystem dono zaroori', () => {
        expect(isPlatformRole(sysSuper)).toBe(true);
        expect(isPlatformRole(fakeSuper)).toBe(false);
        expect(isPlatformRole({ name: 'Super Admin', companyId: null, isSystem: false })).toBe(false);
        expect(isPlatformRole(null)).toBe(false);
        expect(isPlatformRole(undefined)).toBe(false);
    });

    it('isAssignableRole: tenant user sirf apni company ki non-system role de sakta hai', () => {
        expect(isAssignableRole(tenantRole, 'comp-1', false)).toBe(true);
        expect(isAssignableRole(sysSuper, 'comp-1', false)).toBe(false);
        expect(isAssignableRole(fakeSuper, 'comp-1', false)).toBe(false);
        expect(isAssignableRole(foreignRole, 'comp-1', false)).toBe(false);
        expect(isAssignableRole(null, 'comp-1', false)).toBe(false);
    });

    it('isAssignableRole: platform admin sab kuch assign kar sakta hai', () => {
        expect(isAssignableRole(sysSuper, 'comp-1', true)).toBe(true);
        expect(isAssignableRole(tenantRole, 'comp-1', true)).toBe(true);
    });

    it('userIsPlatformAdmin: roles array ke andar system Super Admin hi maanta hai', () => {
        expect(userIsPlatformAdmin({ roles: [{ role: sysSuper }] })).toBe(true);
        expect(userIsPlatformAdmin({ roles: [{ role: fakeSuper }] })).toBe(false);
        expect(userIsPlatformAdmin({ roles: [] })).toBe(false);
        expect(userIsPlatformAdmin(null)).toBe(false);
        expect(userIsPlatformAdmin(undefined)).toBe(false);
    });

    it('isReservedPlatformRoleName: case/space-insensitive rok', () => {
        expect(isReservedPlatformRoleName('Super Admin')).toBe(true);
        expect(isReservedPlatformRoleName('  platform admin ')).toBe(true);
        expect(isReservedPlatformRoleName('Team Lead')).toBe(false);
        expect(isReservedPlatformRoleName('Administrator')).toBe(false);
    });
});
