import { Response } from 'express';
import jwt from 'jsonwebtoken';
import { Prisma } from '@prisma/client';
import { StorageService } from '../services/storage.service';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { isAssignableRole, userIsPlatformAdmin } from '../utils/role-validation';
import { validatePasswordPolicy } from '../utils/password-policy';
import { encryptPII, decryptPII } from '../utils/crypto.util';
import { seedLeaveBalance, reconcileLeaveBalancesForEmployee } from '../services/leave-balance.service';

const JWT_SECRET = process.env.JWT_SECRET || 'fallback_secret';

const RESIDENCY_STATUSES = ['citizen', 'pr', 'temporary', 'foreign'];

/** Prisma JsonValue -> plain object record (array/scalar/null reject). */
function isJsonRecord(value: unknown): value is Record<string, unknown> {
    return !!value && typeof value === 'object' && !Array.isArray(value);
}

type StatutoryIdentityFields = {
    nationality?: string | null;
    residencyStatus?: string | null;
    residencyStartDate?: Date | null;
    statutoryIdentifiers?: Prisma.InputJsonValue | typeof Prisma.DbNull;
};

/**
 * Masked placeholder (frontend response se wapas aaya `••••1234` / `****1234` /
 * `************`) ya empty value = "koi change nahi". Aisa value kabhi store nahi hota.
 */
function isMaskedOrEmptyIdentifierValue(value: string): boolean {
    const trimmed = value.trim();
    if (!trimmed) return true;
    // Masking chars (bullet/asterisk) ke baad sirf last-4 hint ho sakta hai.
    return /^[•*]+\S{0,4}$/.test(trimmed);
}

/**
 * MC-HYBRID-B: Employee statutory profile fields validate + normalize karta hai.
 * statutoryIdentifiers ki har value encryptPII se encrypt hoti hai (identifiers
 * sab sensitive hain). Invalid input par { error } return hota hai - controller 400.
 *
 * `options.mergeIdentifiersWith` dene par (update path) identifiers wholesale
 * replace nahi hote: existing keys preserve rehte hain, masked/empty incoming
 * values purani stored (encrypted) value chhod dete hain.
 */
function buildStatutoryIdentityFields(
    body: any,
    options?: { mergeIdentifiersWith?: Record<string, unknown> | null }
): { fields?: StatutoryIdentityFields; error?: string } {
    const { nationality, residencyStatus, residencyStartDate, statutoryIdentifiers } = body || {};
    const fields: StatutoryIdentityFields = {};

    if (nationality !== undefined) {
        if (nationality === null || nationality === '') {
            fields.nationality = null;
        } else if (typeof nationality !== 'string' || !/^[A-Za-z]{2}$/.test(nationality.trim())) {
            return { error: 'nationality must be a 2-letter country code' };
        } else {
            fields.nationality = nationality.trim().toUpperCase();
        }
    }

    if (residencyStatus !== undefined) {
        if (residencyStatus === null || residencyStatus === '') {
            fields.residencyStatus = null;
        } else if (typeof residencyStatus !== 'string' || !RESIDENCY_STATUSES.includes(residencyStatus)) {
            return { error: 'residencyStatus must be one of citizen, pr, temporary, foreign' };
        } else {
            fields.residencyStatus = residencyStatus;
        }
    }

    if (residencyStartDate !== undefined) {
        if (residencyStartDate === null || residencyStartDate === '') {
            fields.residencyStartDate = null;
        } else {
            const date = new Date(residencyStartDate);
            if (Number.isNaN(date.getTime())) return { error: 'residencyStartDate must be a valid date' };
            fields.residencyStartDate = date;
        }
    }

    if (statutoryIdentifiers !== undefined) {
        if (statutoryIdentifiers === null) {
            fields.statutoryIdentifiers = Prisma.DbNull;
        } else if (typeof statutoryIdentifiers !== 'object' || Array.isArray(statutoryIdentifiers)) {
            return { error: 'statutoryIdentifiers must be an object of string values' };
        } else {
            const merge = !!options;
            const encrypted: Record<string, string> = merge
                ? { ...((options?.mergeIdentifiersWith || {}) as Record<string, string>) }
                : {};
            for (const [key, value] of Object.entries(statutoryIdentifiers)) {
                if (typeof value !== 'string') {
                    return { error: `statutoryIdentifiers.${key} must be a string` };
                }
                // Masked/empty value kabhi store nahi hota (create aur update dono me).
                // Update me ye purani stored value preserve karta hai.
                if (isMaskedOrEmptyIdentifierValue(value)) continue;
                encrypted[key] = encryptPII(value) as string;
            }
            fields.statutoryIdentifiers = encrypted;
        }
    }

    return { fields };
}

/** Response me identifier sirf last-4 dikhta hai (poori value kabhi nahi). */
function maskStatutoryIdentifier(value: string): string {
    if (!value) return value;
    if (value.length <= 4) return '****';
    return `****${value.slice(-4)}`;
}

function decryptStatutoryIdentifiers(identifiers: unknown) {
    if (identifiers === undefined) return undefined;
    if (identifiers === null) return null;
    if (typeof identifiers !== 'object' || Array.isArray(identifiers)) return identifiers;
    const masked: Record<string, string> = {};
    for (const [key, value] of Object.entries(identifiers as Record<string, unknown>)) {
        const decrypted = decryptPII(String(value ?? ''));
        masked[key] = decrypted ? maskStatutoryIdentifier(String(decrypted)) : '';
    }
    return masked;
}

function decryptEmployeePII(emp: any) {
    if (!emp) return emp;
    return {
        ...emp,
        accountNumber: decryptPII(emp.accountNumber),
        ifscCode: decryptPII(emp.ifscCode),
        panNumber: decryptPII(emp.panNumber),
        aadhaarNumber: decryptPII(emp.aadhaarNumber),
        statutoryIdentifiers: decryptStatutoryIdentifiers(emp.statutoryIdentifiers),
    };
}


// Create Employee (with optional User account)
export const createEmployee = async (req: AuthRequest, res: Response) => {
    try {
        const adminUserId = req.userId;
        if (!adminUserId) return res.status(401).json({ error: 'Unauthorized' });

        const adminUser = await prisma.user.findUnique({ where: { id: adminUserId } });
        if (!adminUser || !adminUser.companyId) return res.status(400).json({ error: 'User does not belong to a company' });
        const companyId = adminUser.companyId;

        const {
            firstName,
            lastName,
            email,
            phone,
            employeeId,
            dateOfJoining,
            dateOfBirth,
            departmentId,
            positionId,
            status,
            password, // Optional: if provided, create a User account
            candidateId, // Optional: to link back to recruitment
            roleId, // Optional: Assign a Role immediately
            // Advanced Fields
            gender, bloodGroup, maritalStatus,
            currentAddress, permanentAddress,
            emergencyContact,
            bankName, accountNumber, ifscCode, panNumber, aadhaarNumber,
            // New Fields from Screenshot Request
            hourlyRate, employmentType, skills, slackMemberId,
            probationEndDate, noticePeriodStartDate, noticePeriodEndDate,
            exitDate
        } = req.body;

        if (!firstName || !lastName || !email || !dateOfJoining) {
            return res.status(400).json({ error: 'Missing required fields' });
        }

        if (password) {
            const passwordPolicyError = validatePasswordPolicy(password);
            if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError });
        }

        // MC-HYBRID-B: nationality/residency/statutoryIdentifiers validation (before tx).
        const statutoryIdentity = buildStatutoryIdentityFields(req.body);
        if (statutoryIdentity.error) return res.status(400).json({ error: statutoryIdentity.error });

        // Reference ownership guards: supplied refs caller ki company ke hi hone chahiye
        // (roleId par system/dusri company ki role assign karna privilege escalation tha).
        if (roleId) {
            const role = await prisma.role.findUnique({ where: { id: roleId } });
            if (!isAssignableRole(role, companyId, userIsPlatformAdmin(req.user))) {
                return res.status(400).json({ error: 'Invalid role' });
            }
        }
        if (departmentId) {
            const dept = await prisma.department.findUnique({ where: { id: departmentId } });
            if (!dept || dept.companyId !== companyId) return res.status(400).json({ error: 'Invalid department' });
        }
        if (positionId) {
            const pos = await prisma.position.findUnique({ where: { id: positionId }, include: { department: true } });
            if (!pos || pos.department?.companyId !== companyId) return res.status(400).json({ error: 'Invalid position' });
        }
        if (candidateId) {
            const cand = await prisma.candidate.findUnique({ where: { id: candidateId } });
            if (!cand || cand.companyId !== companyId) return res.status(400).json({ error: 'Invalid candidate' });
        }

        let finalEmployeeId = employeeId;

        // Use transaction with retry for atomicity + unique constraint safety
        const result = await prisma.$transaction(async (tx) => {
            let newUserId = null;

            // Auto-generate employeeId inside transaction — finds MAX numeric value to avoid duplicates
            if (!employeeId) {
                const existingIds = await tx.employee.findMany({
                    where: { companyId },
                    select: { employeeId: true }
                });
                let maxNum = 0;
                for (const emp of existingIds) {
                    const match = emp.employeeId.match(/^EMP-(\d+)$/);
                    if (match) {
                        const num = parseInt(match[1], 10);
                        if (num > maxNum) maxNum = num;
                    }
                }
                finalEmployeeId = `EMP-${(maxNum + 1).toString().padStart(4, '0')}`;
            }

            // 1. Create User if password provided
            if (password) {
                const existingUser = await tx.user.findUnique({ where: { email } });
                if (existingUser) throw new Error('User with this email already exists');

                const { hashPassword } = await import('../utils/password');
                const hashedPassword = await hashPassword(password);

                const newUser = await tx.user.create({
                    data: {
                        email,
                        password: hashedPassword,
                        firstName,
                        lastName,
                        phone,
                        companyId,
                        // Default role could be 'employee', but roles logic handles that or permissions
                    }
                });
                newUserId = newUser.id;

                // Assign Role: Use provided roleId OR default to 'Employee' role
                let roleToAssign = roleId;

                if (!roleToAssign) {
                    // Find 'Employee' role scoped to this company first, fallback to system role
                    const defaultRole = await tx.role.findFirst({ where: { name: 'Employee', companyId } })
                        ?? await tx.role.findFirst({ where: { name: 'Employee', companyId: null } });
                    if (defaultRole) {
                        roleToAssign = defaultRole.id;
                    }
                }

                if (roleToAssign) {
                    await tx.userRole.create({
                        data: {
                            userId: newUserId,
                            roleId: roleToAssign
                        }
                    });
                }
            }

            const finalEmploymentType = employmentType || undefined;
            const finalSlackId = slackMemberId || undefined;

            // 2. Create Employee
            const employee = await tx.employee.create({
                data: {
                    userId: newUserId ? newUserId : undefined,
                    createdById: adminUserId ? adminUserId : undefined,
                    companyId,
                    firstName,
                    lastName,
                    email,
                    phone,
                    employeeId: finalEmployeeId,
                    dateOfJoining: new Date(dateOfJoining),
                    dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : null,
                    departmentId,
                    positionId,
                    status: status || 'active',
                    gender, bloodGroup, maritalStatus,
                    currentAddress, permanentAddress,
                    emergencyContact,
                    bankName,
                    accountNumber: encryptPII(accountNumber),
                    ifscCode: encryptPII(ifscCode),
                    panNumber: encryptPII(panNumber),
                    aadhaarNumber: encryptPII(aadhaarNumber),
                    // New Fields
                    hourlyRate: hourlyRate ? parseFloat(hourlyRate) : undefined,
                    employmentType: finalEmploymentType,
                    skills,
                    slackMemberId: finalSlackId,
                    probationEndDate: probationEndDate ? new Date(probationEndDate) : undefined,
                    noticePeriodStartDate: noticePeriodStartDate ? new Date(noticePeriodStartDate) : undefined,
                    noticePeriodEndDate: noticePeriodEndDate ? new Date(noticePeriodEndDate) : undefined,
                    exitDate: exitDate ? new Date(exitDate) : undefined,
                    // MC-HYBRID-B statutory profile (schema fields typed hain)
                    ...(statutoryIdentity.fields || {}),
                },
            });

            // 3. If linked to a candidate, update candidate status
            if (candidateId) {
                await tx.candidate.update({
                    where: { id: candidateId },
                    data: { status: 'hired', currentStage: 'Hired & Onboarded' }
                });
            }

            // 4. Auto-assign Leave Balances for the current year
            const currentYear = new Date().getFullYear();

            // Fetch all leave types
            const allLeaveTypes = await tx.leaveType.findMany();

            // Filter leave types applicable to this employee
            const applicableLeaveTypes = allLeaveTypes.filter(leaveType => {
                // Check department match
                const deptMatch = leaveType.departmentIds.length === 0 ||
                    (employee.departmentId && leaveType.departmentIds.includes(employee.departmentId));

                // Check position match
                const posMatch = leaveType.positionIds.length === 0 ||
                    (employee.positionId && leaveType.positionIds.includes(employee.positionId));

                return deptMatch && posMatch;
            });

            // Create leave balance records for applicable leave types (C-12: ek canonical seeding)
            for (const leaveType of applicableLeaveTypes) {
                await seedLeaveBalance(tx, {
                    employeeId: employee.id,
                    leaveType,
                    year: currentYear,
                });
            }

            return employee;
        });

        // Audit Log
        if (result && 'id' in result) {
            const { logAction } = await import('../services/audit.service');
            await logAction(req, {
                action: 'CREATE',
                module: 'HRMS',
                entityType: 'Employee',
                entityId: result.id,
                details: `Created employee ${result.firstName} ${result.lastName} (ID: ${result.employeeId})`,
                changes: req.body
            });
        }

        res.status(201).json(decryptEmployeePII(result));
    } catch (error: any) {
        console.error('Create employee error:', error);
        if (error.code === 'P2002') {
            const targets = error.meta?.target || [];
            if (targets.includes('email')) {
                return res.status(400).json({ error: 'An employee or user with this email already exists.' });
            }
            if (targets.includes('employeeId')) {
                return res.status(400).json({ error: 'This Employee ID is already assigned to another employee.' });
            }
            if (targets.includes('userId')) {
                return res.status(400).json({ error: 'This User Account is already linked to another employee.' });
            }
            return res.status(400).json({ error: 'Employee already exists with unique field mismatch.' });
        }
        res.status(500).json({ error: 'Failed to create employee', details: error.message });
    }
};


// Update Employee
export const updateEmployee = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { id } = req.params;
        const {
            firstName,
            lastName,
            email,
            phone,
            dateOfJoining,
            dateOfBirth,
            departmentId,
            positionId,
            status,
            gender, bloodGroup, maritalStatus,
            currentAddress, permanentAddress,
            emergencyContact,
            bankName, accountNumber, ifscCode, panNumber, aadhaarNumber,
            hourlyRate, employmentType, skills, slackMemberId,
            probationEndDate, noticePeriodStartDate, noticePeriodEndDate,
            password, roleId, createAccount, portalActive,
            exitDate
        } = req.body;

        // Company-scope guard: employee caller ki company ka hi hona chahiye,
        // aur supplied refs (role/department/position) bhi usi company ke.
        const callerCompanyId = req.user?.companyId;
        if (!callerCompanyId) return res.status(400).json({ error: 'User does not belong to a company' });
        const existingEmployee = await prisma.employee.findFirst({ where: { id, companyId: callerCompanyId } });
        if (!existingEmployee) return res.status(404).json({ error: 'Employee not found' });

        if (password) {
            const passwordPolicyError = validatePasswordPolicy(password);
            if (passwordPolicyError) return res.status(400).json({ error: passwordPolicyError });
        }

        // MC-HYBRID-B: nationality/residency/statutoryIdentifiers validation (before tx).
        // Update me identifiers merge-preserve semantics: masked/empty values purani
        // stored value chhod dete hain, missing keys preserve rehte hain.
        const statutoryIdentity = buildStatutoryIdentityFields(req.body, {
            mergeIdentifiersWith: isJsonRecord(existingEmployee.statutoryIdentifiers)
                ? existingEmployee.statutoryIdentifiers
                : null,
        });
        if (statutoryIdentity.error) return res.status(400).json({ error: statutoryIdentity.error });

        // probationEndDate future me set/re-set ho to probationProcessed reset karo taaki
        // probation confirmation bonus dobara fire ho sake (path-dependence hatano).
        const probationEnd = probationEndDate ? new Date(probationEndDate) : null;
        const resetProbationProcessed = !!(probationEnd && probationEnd > new Date());
        if (roleId) {
            const role = await prisma.role.findUnique({ where: { id: roleId } });
            if (!isAssignableRole(role, callerCompanyId, userIsPlatformAdmin(req.user))) {
                return res.status(400).json({ error: 'Invalid role' });
            }
        }
        if (departmentId) {
            const dept = await prisma.department.findUnique({ where: { id: departmentId } });
            if (!dept || dept.companyId !== callerCompanyId) return res.status(400).json({ error: 'Invalid department' });
        }
        if (positionId) {
            const pos = await prisma.position.findUnique({ where: { id: positionId }, include: { department: true } });
            if (!pos || pos.department?.companyId !== callerCompanyId) return res.status(400).json({ error: 'Invalid position' });
        }

        const employee = await prisma.$transaction(async (tx) => {
            const emp = await tx.employee.update({
                where: { id },
                data: {
                    firstName,
                    lastName,
                    email,
                    phone,
                    dateOfJoining: dateOfJoining ? new Date(dateOfJoining) : undefined,
                    dateOfBirth: dateOfBirth ? new Date(dateOfBirth) : undefined,
                    departmentId,
                    positionId,
                    status,
                    gender, bloodGroup, maritalStatus,
                    currentAddress, permanentAddress,
                    emergencyContact,
                    bankName,
                    accountNumber: accountNumber !== undefined ? encryptPII(accountNumber) : undefined,
                    ifscCode: ifscCode !== undefined ? encryptPII(ifscCode) : undefined,
                    panNumber: panNumber !== undefined ? encryptPII(panNumber) : undefined,
                    aadhaarNumber: aadhaarNumber !== undefined ? encryptPII(aadhaarNumber) : undefined,
                    // New Fields Update
                    hourlyRate: hourlyRate ? parseFloat(hourlyRate) : null,
                    employmentType,
                    skills,
                    slackMemberId,
                    probationEndDate: probationEnd,
                    ...(resetProbationProcessed ? { probationProcessed: false } : {}),
                    noticePeriodStartDate: noticePeriodStartDate ? new Date(noticePeriodStartDate) : null,
                    noticePeriodEndDate: noticePeriodEndDate ? new Date(noticePeriodEndDate) : null,
                    exitDate: exitDate ? new Date(exitDate) : null,
                    // MC-HYBRID-B statutory profile (schema fields typed hain)
                    ...(statutoryIdentity.fields || {}),
                },
            });

            // HRMS: department/position transfer par leave balances reconcile
            // (naye applicable types seed, stale types retire).
            const departmentChanged = departmentId !== undefined && departmentId !== existingEmployee.departmentId;
            const positionChanged = positionId !== undefined && positionId !== existingEmployee.positionId;
            if (departmentChanged || positionChanged) {
                await reconcileLeaveBalancesForEmployee(tx, emp, new Date().getFullYear());
            }

            let targetUserId = emp.userId;

            // 1. Create Account if it doesn't exist but requested
            if (!targetUserId && createAccount && password) {
                const existingUser = await tx.user.findUnique({ where: { email: emp.email } });
                if (existingUser) throw new Error('A user account with this email already exists.');

                const { hashPassword } = await import('../utils/password');
                const hashedPassword = await hashPassword(password);

                const newUser = await tx.user.create({
                    data: {
                        email: emp.email,
                        password: hashedPassword,
                        firstName: emp.firstName,
                        lastName: emp.lastName,
                        phone: emp.phone,
                        companyId: emp.companyId,
                        isActive: true
                    }
                });
                targetUserId = newUser.id;

                // Link to Employee
                await tx.employee.update({
                    where: { id },
                    data: { userId: targetUserId }
                });
            }

            // 2. Update existing User / Sync Profile details
            if (targetUserId) {
                const userData: any = {};
                if (password) {
                    const { hashPassword } = await import('../utils/password');
                    userData.password = await hashPassword(password);
                }
                if (portalActive !== undefined) {
                    userData.isActive = portalActive;
                }
                // Sync employee profile fields to user record
                userData.email = emp.email;
                userData.firstName = emp.firstName;
                userData.lastName = emp.lastName;
                if (emp.phone) userData.phone = emp.phone;

                if (Object.keys(userData).length > 0) {
                    await tx.user.update({
                        where: { id: targetUserId },
                        data: userData
                    });
                }

                // 3. Update Role
                if (roleId) {
                    // Delete previous roles
                    await tx.userRole.deleteMany({ where: { userId: targetUserId } });
                    // Assign new
                    await tx.userRole.create({
                        data: {
                            userId: targetUserId,
                            roleId: roleId
                        }
                    });
                }
            }

            return emp;
        });

        // Audit Log
        const { logAction } = await import('../services/audit.service');
        await logAction(req, {
            action: 'UPDATE',
            module: 'HRMS',
            entityType: 'Employee',
            entityId: id,
            details: `Updated employee ${employee.firstName} ${employee.lastName}`,
            changes: req.body
        });

        res.json(decryptEmployeePII(employee));
    } catch (error: any) {
        console.error('Update employee error:', error);
        if (error.code === 'P2002') {
            const targets = error.meta?.target || [];
            if (targets.includes('email')) {
                return res.status(400).json({ error: 'This email is already in use by another employee.' });
            }
            if (targets.includes('employeeId')) {
                return res.status(400).json({ error: 'This Employee ID is already assigned.' });
            }
            return res.status(400).json({ error: 'Duplicate field value.' });
        }
        res.status(500).json({ error: 'Failed to update employee', details: error.message });
    }
};

// ... (Upload Document) needs to normally exist below, but was untouched by me. But WAIT.

// Get All Employees
export const getEmployees = async (req: AuthRequest, res: Response) => {
    try {
        const { companyId } = req.user;
        const userId = req.user.id;

        // Check if super admin (Check name AND isSystem)
        const isSuperAdmin = req.user.roles.some((ur: any) =>
            ['admin', 'super admin', 'administrator'].includes(ur.role.name.toLowerCase()) || ur.role.isSystem
        );

        // Base where clause
        const whereClause: any = {
            companyId: companyId
        };

        const { departmentId, status, search } = req.query;
        if (departmentId && typeof departmentId === 'string' && departmentId !== '') {
            whereClause.departmentId = departmentId;
        }
        if (status && typeof status === 'string' && status !== '') {
            whereClause.status = status;
        }

        // --- SCOPE BASED FILTERING ---
        const scopeFilter = await PermissionService.getScopedWhereClause(
            req.user,
            'Employee',
            'read',
            'Employee',
            'createdById',
            'userId'
        );
        whereClause.AND = [scopeFilter];

        if (search && typeof search === 'string' && search !== '') {
            whereClause.AND.push({
                OR: [
                    { firstName: { contains: search, mode: 'insensitive' } },
                    { lastName: { contains: search, mode: 'insensitive' } },
                    { email: { contains: search, mode: 'insensitive' } }
                ]
            });
        }

        // Bypass old manual logic
        let canViewAll = true;
        let canViewOwned = false;
        let canViewAdded = false;

        if (isSuperAdmin) {
            canViewAll = true;
        } else {
            req.user.roles.forEach((ur: any) => {
                const perms = ur.role.permissions || [];
                const empPerm = perms.find((p: any) => p.module === 'Employee');
                if (empPerm) {
                    const level = empPerm.readLevel;
                    if (level === 'all') canViewAll = true;
                    if (level === 'both' || level === 'added_owned') { canViewOwned = true; canViewAdded = true; }
                    if (level === 'owned') canViewOwned = true;
                    if (level === 'added') canViewAdded = true;
                }
            });
        }

        // 2. Apply Filters
        if (!canViewAll) {
            const orConditions: any[] = [];

            // Condition 1: Owned (userId matches)
            if (canViewOwned) {
                orConditions.push({ userId: userId });
            }

            // Condition 2: Added (createdById matches)
            // CRITICAL FIX: Use RAW QUERY to bypass stale Prisma Client
            if (canViewAdded) {
                try {
                    const addedEmps: any[] = await prisma.$queryRawUnsafe(
                        `SELECT id FROM "Employee" WHERE "createdById" = $1`,
                        userId
                    );
                    const addedIds = addedEmps.map(e => e.id);

                    if (addedIds.length > 0) {
                        orConditions.push({ id: { in: addedIds } });
                    }
                } catch (e) {
                    console.warn('Failed to query createdById raw:', e);
                }
            }

            if (orConditions.length > 0) {
                whereClause.AND.push({ OR: orConditions });
            } else {
                return res.json([]);
            }
        }

        // HRMS: system-admin exclusion DB-side. Pehle in-memory filter page ko
        // chhota kar deta tha aur `total` inflated rehta tha (galat totalPages).
        if (!isSuperAdmin) {
            whereClause.AND.push({
                OR: [
                    { userId: null },
                    { user: { roles: { none: { role: { isSystem: true } } } } }
                ]
            });
        }

        const page = req.query.page ? parseInt(req.query.page as string) : undefined;
        const limit = req.query.limit ? parseInt(req.query.limit as string) : undefined;
        const isPaginated = page !== undefined && limit !== undefined && !isNaN(page) && !isNaN(limit);

        const safePage = isPaginated ? Math.max(1, page as number) : undefined;
        const safeLimit = isPaginated ? Math.min(100, Math.max(1, limit as number)) : undefined;
        const skip = isPaginated ? ((safePage as number) - 1) * (safeLimit as number) : undefined;
        const take = isPaginated ? safeLimit : undefined;

        // user relation ek hi query me include hota hai (manual join pagination nahi todta).
        const employees = await prisma.employee.findMany({
            where: whereClause,
            include: {
                department: true,
                position: true,
                user: {
                    include: {
                        roles: {
                            include: { role: true }
                        }
                    }
                },
            },
            orderBy: { createdAt: 'desc' },
            skip,
            take
        });

        const decryptedEmployees = employees.map(decryptEmployeePII);

        if (isPaginated) {
            // Count bilkul usi where par jo findMany ne use kiya.
            const totalCount = await prisma.employee.count({ where: whereClause });
            res.json({
                data: decryptedEmployees,
                pagination: {
                    total: totalCount,
                    page: safePage,
                    limit: safeLimit,
                    totalPages: Math.ceil(totalCount / (safeLimit as number))
                }
            });
        } else {
            res.json(decryptedEmployees);
        }
    } catch (error) {
        // ... error handling
        res.status(500).json({ error: 'Failed to fetch employees', details: (error as any).message });
    }
};

// Get Single Employee
export const getEmployeeById = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { id } = req.params;

        // Permission-based document filtering
        const scope = PermissionService.getPermissionScope(req.user, 'Document', 'read');
        let documentsWhere: any = {};
        if (scope.all) {
            documentsWhere = {};
        } else if (scope.added && !scope.owned) {
            documentsWhere = { uploadedById: req.user!.id };
        } else if (!scope.added && !scope.owned) {
            documentsWhere = { status: { not: 'draft' } };
        }

        const employee = await prisma.employee.findFirst({
            where: { id, companyId: req.user!.companyId },
            include: {
                department: true,
                position: true,
                company: true,
                documents: { where: documentsWhere },
                user: {
                    include: {
                        roles: {
                            include: {
                                role: true
                            }
                        }
                    }
                }
            },
        });

        if (!employee) {
            return res.status(404).json({ error: 'Employee not found' });
        }

        res.json(decryptEmployeePII(employee));
    } catch (error: any) {
        console.error('Get employee error:', error);
        res.status(500).json({ error: 'Failed to fetch employee', details: error.message });
    }
};

// Upload Document for Employee
export const uploadEmployeeDocument = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        const { id } = req.params; // Employee ID
        const { type, name } = req.body;

        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const employee = await prisma.employee.findFirst({ where: { id, companyId: req.user!.companyId } });
        if (!employee) return res.status(404).json({ error: 'Employee not found' });

        const safeName = (name || 'doc').replace(/[^a-zA-Z0-9-_]/g, '_');
        const fileName = `documents/${employee.firstName}_${safeName}_${Date.now()}`;

        const fileUrl = await StorageService.uploadFile(req.file.buffer, fileName, req.file.mimetype);

        const document = await prisma.document.create({
            data: {
                companyId: employee.companyId,
                employeeId: id,
                name: name || req.file.originalname,
                type: type || 'other',
                filePath: fileUrl,
                fileSize: req.file.size,
                mimeType: req.file.mimetype,
                status: 'submitted',
                workflowType: 'standard'
            }
        });

        // Audit Log
        const { logAction } = await import('../services/audit.service');
        await logAction(req, {
            action: 'UPLOAD',
            module: 'DOCUMENT',
            entityType: 'Document',
            entityId: document.id,
            details: `Uploaded document ${document.name} for employee ${employee.firstName} ${employee.lastName}`
        });

        res.status(201).json(document);
    } catch (error: any) {
        console.error('Upload document error:', error);
        res.status(500).json({ error: 'Failed to upload document', details: error.message });
    }
};

// Delete Employee
export const deleteEmployee = async (req: AuthRequest, res: Response) => {
    try {
        const userId = req.userId;
        if (!userId) return res.status(401).json({ error: 'Unauthorized' });

        // 1. Check Delete Permission
        if (!PermissionService.hasBasicPermission(req.user, 'Employee', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights' });
        }

        const { id } = req.params;

        // 2. Check Scope
        const scopeFilter = await PermissionService.getScopedWhereClause(
            req.user, 'Employee', 'delete', 'Employee', 'createdById', 'userId'
        );
        const count = await prisma.employee.count({ where: { AND: [{ id }, scopeFilter] } });
        if (count === 0) return res.status(403).json({ error: 'Access denied: No permission to delete this record' });

        const employee = await prisma.employee.findFirst({
            where: { id, companyId: req.user!.companyId },
            include: {
                // @ts-ignore - Prisma Client types stale
                user: {
                    include: {
                        roles: {
                            include: {
                                role: {
                                    include: { permissions: true } // Need permissions for isSystem check
                                }
                            }
                        }
                    }
                }
            }
        });

        if (!employee) {
            return res.status(404).json({ error: 'Employee not found' });
        }



        // Safeguard: Prevent deletion of System Admins
        // @ts-ignore - Prisma types might be stale regarding user relation
        const isTargetSystemAdmin = employee.user?.roles?.some((r: any) => r.role?.isSystem);
        if (isTargetSystemAdmin) {
            return res.status(403).json({ error: 'Action Forbidden: Cannot delete a System Administrator account.' });
        }

        // Delete User first (if exists) or delete employee?
        // ... (rest of logic)

        // Transaction
        await prisma.$transaction(async (tx) => {
            await tx.employee.delete({ where: { id } });
            // Soft-unlink: do NOT delete the User record as it may be pre-existing
            // Just remove the employee reference
        });

        // Audit Log
        const { logAction } = await import('../services/audit.service');
        await logAction(req, {
            action: 'DELETE',
            module: 'HRMS',
            entityType: 'Employee',
            entityId: id,
            details: `Deleted employee record`
        });

        res.json({ message: 'Employee deleted successfully' });
    } catch (error: any) {
        console.error('Delete employee error:', error);
        res.status(500).json({ error: 'Failed to delete employee', details: error.message });
    }
};
