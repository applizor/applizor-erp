import prisma from '../prisma/client';
import { graphGet } from './graph.client';
import { getMicrosoftGraphToken } from './graph-token.service';

/**
 * Microsoft 365 Directory sync (Wave 4A).
 *
 * Preview: tenant ke Graph users padho (`/users`, top 100) aur normalized list do.
 * Import: har selected Graph user ko id se dobara verify karo, phir usko Employee
 * me create karo. Koi User account nahi banta (login provisioning alag flow hai).
 *
 * Har import apne transaction me chalta hai, isliye ek user ka failure baaki
 * users ko rollback nahi karta. Email Employee ya User me pehle se ho to skip.
 */

export const DIRECTORY_IMPORT_MAX_USERS = 100;
const DIRECTORY_TOP = 100;
const DIRECTORY_USER_SELECT = 'id,displayName,mail,userPrincipalName,jobTitle,department';

export interface DirectoryUser {
    id: string;
    name: string;
    email: string;
    jobTitle: string | null;
    department: string | null;
}

export interface DirectoryImportResult {
    imported: number;
    skipped: number;
    failed: { email: string; reason: string }[];
}

const normalizeEmail = (value: unknown): string =>
    typeof value === 'string' ? value.trim().toLowerCase() : '';

const optionalString = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() ? value.trim() : null;

/** Graph user -> normalized directory user; email = lower(mail || userPrincipalName). */
const toDirectoryUser = (graphUser: any): DirectoryUser | null => {
    const id = typeof graphUser?.id === 'string' ? graphUser.id.trim() : '';
    const email = normalizeEmail(graphUser?.mail) || normalizeEmail(graphUser?.userPrincipalName);
    if (!id || !email) return null;

    return {
        id,
        name: optionalString(graphUser?.displayName) || email,
        email,
        jobTitle: optionalString(graphUser?.jobTitle),
        department: optionalString(graphUser?.department),
    };
};

const matchesSearch = (user: DirectoryUser, needle: string): boolean =>
    [user.name, user.email, user.jobTitle || '', user.department || ''].some((value) =>
        value.toLowerCase().includes(needle)
    );

const fetchDirectoryUser = async (accessToken: string, userId: string): Promise<DirectoryUser | null> => {
    const graphUser = await graphGet(`/users/${encodeURIComponent(userId)}`, accessToken, {
        $select: DIRECTORY_USER_SELECT,
    });
    return toDirectoryUser(graphUser);
};

const splitDisplayName = (name: string, fallback: string): { firstName: string; lastName: string } => {
    const parts = name.trim().split(/\s+/).filter(Boolean);
    if (parts.length === 0) return { firstName: fallback, lastName: '' };
    return { firstName: parts[0], lastName: parts.slice(1).join(' ') };
};

/** Existing EMP-#### ids me se max nikal kar next id (employee.controller jaisa hi pattern). */
const nextEmployeeId = async (tx: any, companyId: string): Promise<string> => {
    const existingIds = await tx.employee.findMany({
        where: { companyId },
        select: { employeeId: true },
    });

    let maxNum = 0;
    for (const employee of existingIds || []) {
        const match = String(employee?.employeeId || '').match(/^EMP-(\d+)$/);
        if (match) {
            const num = parseInt(match[1], 10);
            if (num > maxNum) maxNum = num;
        }
    }
    return `EMP-${(maxNum + 1).toString().padStart(4, '0')}`;
};

/**
 * Tenant directory users ka preview. `search` diya ho to client-side filter
 * (name/email/jobTitle/department) hota hai.
 */
export const listDirectoryUsers = async (
    companyId: string,
    search?: string
): Promise<DirectoryUser[]> => {
    const accessToken = await getMicrosoftGraphToken(companyId);
    const response = await graphGet('/users', accessToken, {
        $select: DIRECTORY_USER_SELECT,
        $top: DIRECTORY_TOP,
    });

    const graphUsers: any[] = Array.isArray(response?.value) ? response.value : [];
    const users: DirectoryUser[] = graphUsers
        .map((graphUser) => toDirectoryUser(graphUser))
        .filter((user): user is DirectoryUser => user !== null);

    const needle = typeof search === 'string' ? search.trim().toLowerCase() : '';
    return needle ? users.filter((user) => matchesSearch(user, needle)) : users;
};

/** Selected Graph users ko Employees me import karta hai (preview + confirm flow). */
export const importDirectoryUsers = async (
    companyId: string,
    userIds: string[]
): Promise<DirectoryImportResult> => {
    if (!Array.isArray(userIds) || userIds.length === 0) {
        throw new Error('userIds must be a non-empty array of Microsoft Graph user ids');
    }
    if (userIds.length > DIRECTORY_IMPORT_MAX_USERS) {
        throw new Error(`At most ${DIRECTORY_IMPORT_MAX_USERS} users can be imported at once`);
    }

    const accessToken = await getMicrosoftGraphToken(companyId);
    const result: DirectoryImportResult = { imported: 0, skipped: 0, failed: [] };

    for (const rawUserId of userIds) {
        const userId = typeof rawUserId === 'string' ? rawUserId.trim() : '';
        if (!userId) {
            result.failed.push({ email: '', reason: 'Invalid Microsoft Graph user id' });
            continue;
        }

        let directoryUser: DirectoryUser | null;
        try {
            directoryUser = await fetchDirectoryUser(accessToken, userId);
        } catch (error: any) {
            result.failed.push({ email: userId, reason: error?.message || 'Microsoft Graph user could not be fetched' });
            continue;
        }
        if (!directoryUser) {
            result.failed.push({ email: userId, reason: 'Microsoft Graph user has no email address' });
            continue;
        }

        try {
            const outcome = await prisma.$transaction(async (tx) => {
                const existingEmployee = await tx.employee.findUnique({ where: { email: directoryUser!.email } });
                const existingUser = await tx.user.findUnique({ where: { email: directoryUser!.email } });
                if (existingEmployee || existingUser) return 'skipped' as const;

                const employeeId = await nextEmployeeId(tx, companyId);
                const { firstName, lastName } = splitDisplayName(directoryUser!.name, directoryUser!.email);

                await tx.employee.create({
                    data: {
                        companyId,
                        firstName,
                        lastName,
                        email: directoryUser!.email,
                        employeeId,
                        dateOfJoining: new Date(),
                        status: 'active',
                    },
                });
                return 'imported' as const;
            });

            if (outcome === 'skipped') result.skipped += 1;
            else result.imported += 1;
        } catch (error: any) {
            const target = Array.isArray(error?.meta?.target) ? error.meta.target : [];
            // Race: kisi concurrent create ne email pehle le liya -> effectively existing.
            if (error?.code === 'P2002' && target.includes('email')) {
                result.skipped += 1;
                continue;
            }
            result.failed.push({
                email: directoryUser.email,
                reason: error?.message || 'Employee could not be created',
            });
        }
    }

    return result;
};
