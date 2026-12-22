import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { isPlatformRole, isReservedPlatformRoleName, userIsPlatformAdmin } from '../utils/role-validation';

export const SYSTEM_MODULES = [
    'Dashboard', 'Company', 'User', 'Role',
    'Client', 'Lead', 'LeadActivity', 'Deal', 'DealActivity', 'Quotation', 'QuotationTemplate', 'Invoice', 'Payment', 'Subscription', 'Service',
    'Department', 'Position', 'Employee', 'EmployeeTeam', 'Attendance', 'Leave', 'LeaveType', 'LeaveBalance', 'Shift', 'ShiftRoster', 'Payroll', 'Asset',
    'SalaryComponent', 'SalaryStructure', // New Payroll Modules
    'Loan', 'FnF', // D7 HRMS/Payroll Depth
    'Recruitment', 'RecruitmentBoard',
    'Performance', 'OKR', // Phase B & C
    'Document', 'DocumentTemplate',
    'Project', 'ProjectTask', // Added Project modules
    'Timesheet', // Phase 9
    'Holiday', 'Contract', 'Accounting', 'NewsCMS', 'Policy',
    'Certificate', 'CertificateTemplate', // Certificate System
    'Student', 'Course', 'CourseEnrollment', 'OnlineClass', 'Lecture', 'Exam', 'Assignment', // LMS Modules
    'Ticket', 'KnowledgeBase', // Helpdesk & Knowledge Base (D6)
];

const ACCESS_LEVELS = ['none', 'all', 'added', 'owned', 'added_owned']; // "added_owned" matches "Added & Owned"

const PERMISSION_LEVEL_FIELDS = ['createLevel', 'readLevel', 'updateLevel', 'deleteLevel'] as const;

/** Module SYSTEM_MODULES se aur har level ACCESS_LEVELS se hona chahiye. */
function validatePermissionInput(permissions: unknown): string | null {
    if (permissions === undefined || permissions === null) return null;
    if (!Array.isArray(permissions)) return 'permissions must be an array';
    for (const p of permissions) {
        if (!p || typeof p !== 'object') return 'Invalid permission entry';
        if (!SYSTEM_MODULES.includes(p.module)) return `Invalid module: ${p.module}`;
        for (const field of PERMISSION_LEVEL_FIELDS) {
            if (p[field] !== undefined && !ACCESS_LEVELS.includes(p[field])) {
                return `Invalid access level for ${p.module}.${field}`;
            }
        }
    }
    return null;
}

// Sync System: Ensure every Role of THIS company has every Module entry.
export const syncPermissions = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Role', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Role' });
        }

        const companyId = req.user!.companyId;

        const roles = await prisma.role.findMany({
            where: {
                OR: [
                    { companyId },
                    { isSystem: true, companyId: null }
                ]
            }
        });

        // System roles (global/platform) sirf platform admin sync karta hai.
        const syncableRoles = userIsPlatformAdmin(req.user)
            ? roles
            : roles.filter((role: any) => !role.isSystem && role.companyId === companyId);
        let count = 0;

        for (const role of syncableRoles) {
            for (const module of SYSTEM_MODULES) {
                const existing = await prisma.rolePermission.findUnique({
                    where: { roleId_module: { roleId: role.id, module } }
                });

                if (!existing) {
                    await prisma.rolePermission.create({
                        data: {
                            roleId: role.id,
                            module,
                            createLevel: 'none',
                            readLevel: 'none',
                            updateLevel: 'none',
                            deleteLevel: 'none'
                        }
                    });
                    count++;
                }
            }
        }
        res.json({ message: 'Permissions synced successfully', count });
    } catch (error: any) {
        console.error('Sync Error:', error);
        res.status(500).json({ error: 'Failed to sync permissions', details: error.message });
    }
};

// Return Metadata for Frontend Matrix
export const getPermissions = async (req: AuthRequest, res: Response) => {
    try {
        // Authenticated users should be able to get metadata for UI rendering?
        // Or restrict to those who can Read Roles?
        if (!PermissionService.hasBasicPermission(req.user, 'Role', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Instead of DB permissions, we return the Schema Definition
        res.json({
            modules: SYSTEM_MODULES,
            levels: ACCESS_LEVELS
        });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to fetch permission metadata' });
    }
};

export const getRoles = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Role', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Role' });
        }

        const companyId = req.user!.companyId;

        // Return this company's custom roles + global system roles
        const roles = await prisma.role.findMany({
            where: {
                OR: [
                    { companyId },
                    { isSystem: true, companyId: null }
                ]
            },
            include: {
                _count: {
                    select: { userRoles: true }
                }
            },
            orderBy: { name: 'asc' }
        });
        // Platform (system) roles ke ids tenant users ko mat dikhao — wahi ids
        // utha kar assign karne se platform takeover hota tha (roleId checks bhi ab hain).
        const visibleRoles = userIsPlatformAdmin(req.user) ? roles : roles.filter((r: any) => !isPlatformRole(r));
        res.json(visibleRoles);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to fetch roles' });
    }
};

export const createRole = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Role', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Role' });
        }

        const { name, description, permissions } = req.body;
        const companyId = req.user!.companyId;

        if (!name) return res.status(400).json({ error: 'Role name is required' });
        if (!companyId) return res.status(400).json({ error: 'Company ID missing' });
        if (isReservedPlatformRoleName(String(name)) && !userIsPlatformAdmin(req.user)) {
            return res.status(400).json({ error: 'Reserved role name' });
        }
        const permissionError = validatePermissionInput(permissions);
        if (permissionError) return res.status(400).json({ error: permissionError });

        // Create role scoped to this company
        const role = await prisma.role.create({
            data: {
                name,
                description,
                isSystem: false,
                companyId   // ← tenant-scoped
            }
        });

        // Seed provided permission levels
        if (permissions && Array.isArray(permissions)) {
            for (const p of permissions) {
                if (SYSTEM_MODULES.includes(p.module)) {
                    await prisma.rolePermission.create({
                        data: {
                            roleId: role.id,
                            module: p.module,
                            createLevel: p.createLevel || 'none',
                            readLevel: p.readLevel || 'none',
                            updateLevel: p.updateLevel || 'none',
                            deleteLevel: p.deleteLevel || 'none'
                        }
                    });
                }
            }
        }

        // Auto-fill all remaining modules with 'none'
        for (const module of SYSTEM_MODULES) {
            const exists = await prisma.rolePermission.findUnique({
                where: { roleId_module: { roleId: role.id, module } }
            });
            if (!exists) {
                await prisma.rolePermission.create({
                    data: { roleId: role.id, module, createLevel: 'none', readLevel: 'none', updateLevel: 'none', deleteLevel: 'none' }
                });
            }
        }

        res.json(role);
    } catch (error: any) {
        if (error.code === 'P2002') {
            return res.status(400).json({ error: 'A role with this name already exists in your company' });
        }
        res.status(500).json({ error: 'Failed to create role', details: error.message });
    }
};

export const updateRole = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Role', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Role' });
        }

        const { id } = req.params;
        const { name, description, permissions } = req.body;
        const companyId = req.user!.companyId;

        const permissionError = validatePermissionInput(permissions);
        if (permissionError) return res.status(400).json({ error: permissionError });

        // Guard: role must belong to this company OR be a system role
        const existingRole = await prisma.role.findFirst({
            where: { id, OR: [{ companyId }, { isSystem: true, companyId: null }] }
        });
        if (!existingRole) return res.status(404).json({ error: 'Role not found' });
        if (name && isReservedPlatformRoleName(String(name)) && !userIsPlatformAdmin(req.user)) {
            return res.status(400).json({ error: 'Reserved role name' });
        }

        // System roles sirf platform admin edit kar sakta hai (tenant Admin nahi).
        if (existingRole.isSystem && !userIsPlatformAdmin(req.user)) {
            return res.status(403).json({ error: 'System roles can only be modified by platform administrators' });
        }

        const role = await prisma.role.update({
            where: { id },
            data: { name, description }
        });

        if (permissions && Array.isArray(permissions)) {
            for (const p of permissions) {
                await prisma.rolePermission.upsert({
                    where: { roleId_module: { roleId: id, module: p.module } },
                    update: {
                        createLevel: p.createLevel,
                        readLevel: p.readLevel,
                        updateLevel: p.updateLevel,
                        deleteLevel: p.deleteLevel
                    },
                    create: {
                        roleId: id,
                        module: p.module,
                        createLevel: p.createLevel || 'none',
                        readLevel: p.readLevel || 'none',
                        updateLevel: p.updateLevel || 'none',
                        deleteLevel: p.deleteLevel || 'none'
                    }
                });
            }
        }

        res.json(role);
    } catch (error: any) {
        if (error.code === 'P2002') {
            return res.status(400).json({ error: 'A role with this name already exists in your company' });
        }
        res.status(500).json({ error: 'Failed to update role' });
    }
};

export const getRoleDetails = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Role', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Role' });
        }

        const { id } = req.params;
        const companyId = req.user!.companyId;

        // Guard: role must belong to this company OR be a system role
        const role = await prisma.role.findFirst({
            where: {
                id,
                OR: [{ companyId }, { isSystem: true, companyId: null }]
            },
            include: { permissions: true }
        });
        if (!role) return res.status(404).json({ error: 'Role not found' });
        res.json(role);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch role' });
    }
};

export const deleteRole = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(req.user, 'Role', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights for Role' });
        }

        const { id } = req.params;
        const companyId = req.user!.companyId;

        // Guard: must belong to THIS company AND not be a system role
        const existingRole = await prisma.role.findFirst({
            where: { id, companyId }
        });
        if (!existingRole) return res.status(404).json({ error: 'Role not found or access denied' });
        if (existingRole.isSystem) {
            return res.status(400).json({ error: 'System roles cannot be deleted' });
        }

        await prisma.role.delete({ where: { id } });

        res.json({ message: 'Role deleted successfully' });
    } catch (error: any) {
        console.error('Delete role error:', error);
        res.status(500).json({ error: 'Failed to delete role', details: error.message });
    }
};
