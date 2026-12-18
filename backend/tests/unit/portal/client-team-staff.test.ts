/**
 * Client Portal Team (P5): staff-side team management APIs.
 *
 * Prisma is mocked "where-honouring": the where clauses the controllers build are
 * actually applied to fixture rows, so a dropped company/client filter cannot pass
 * shape-only tests.
 */
import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { sendPortalTeamInvite } from '@/services/email.service';
import { issuePortalToken } from '@/services/portal-auth-token.service';
import {
    getClientTeam,
    inviteClientTeamMember,
    updateClientTeamMember,
    removeClientTeamMember,
} from '@/controllers/client-team.controller';
import {
    addProjectClientMember,
    getProjectClientMembers,
    removeProjectClientMember,
    updateProjectClientMember,
} from '@/controllers/project.controller';

jest.mock('@/prisma/client', () => ({
    client: { findFirst: jest.fn() },
    clientTeamMember: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
    },
    project: { findFirst: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    projectClientMember: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
    },
    employee: { findUnique: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/email.service', () => ({ sendPortalTeamInvite: jest.fn() }));
jest.mock('@/services/portal-auth-token.service', () => ({
    issuePortalToken: jest.fn(async () => ({ token: 'invite-raw-token', expiresAt: new Date('2026-01-02') })),
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn() },
}));

// ─── Fixtures ────────────────────────────────────────────────────────────────

const CLIENTS = [
    { id: 'client-1', companyId: 'co-1', name: 'Acme', email: 'admin@acme.com' },
    { id: 'client-2', companyId: 'co-1', name: 'Beta', email: 'admin@beta.com' },
    { id: 'client-other', companyId: 'co-2', name: 'Gamma', email: 'admin@gamma.com' },
];

const baseTeamMember = (over: any) => ({
    password: 'hashed',
    status: 'active',
    invitedBy: null,
    lastLogin: null,
    createdAt: new Date('2026-01-01'),
    updatedAt: new Date('2026-01-01'),
    ...over,
});

const makeTeam = () => [
    baseTeamMember({ id: 'tm-1', companyId: 'co-1', clientId: 'client-1', name: 'Mia', email: 'mia@acme.com' }),
    baseTeamMember({ id: 'tm-2', companyId: 'co-1', clientId: 'client-2', name: 'Bob', email: 'bob@beta.com', status: 'invited' }),
    baseTeamMember({ id: 'tm-other', companyId: 'co-2', clientId: 'client-other', name: 'Ora', email: 'ora@gamma.com' }),
];

const PROJECTS = [
    { id: 'p-1', companyId: 'co-1', clientId: 'client-1', name: 'Acme project' },
    { id: 'p-other', companyId: 'co-2', clientId: 'client-other', name: 'Other company project' },
];

const PROJECT_MEMBERS = [
    { id: 'pm-mgr', projectId: 'p-1', employeeId: 'emp-mgr', role: 'manager', canManageTeam: true },
    { id: 'pm-plain', projectId: 'p-1', employeeId: 'emp-plain', role: 'member', canManageTeam: false },
];

const makeProjectClientMembers = () => [
    {
        id: 'pcm-1',
        projectId: 'p-1',
        clientTeamMemberId: 'tm-1',
        role: 'member',
        canManageTasks: false,
        canReviewMilestones: false,
        canUploadDocuments: false,
        canComment: true,
        canViewBudget: false,
        joinedAt: new Date('2026-01-02'),
    },
];

// ─── Where-honouring helpers ────────────────────────────────────────────────

const scalarMatch = (value: any, cond: any): boolean => {
    if (cond === undefined) return true;
    if (cond === null) return value === null || value === undefined;
    if (typeof cond !== 'object') return value === cond;
    if (cond.equals !== undefined) {
        const a = String(value ?? '');
        const b = String(cond.equals);
        return cond.mode === 'insensitive' ? a.toLowerCase() === b.toLowerCase() : a === b;
    }
    if (Array.isArray(cond.in)) return cond.in.includes(value);
    if (Array.isArray(cond.notIn)) return !cond.notIn.includes(value);
    return true;
};

const matchesWhere = (row: any, where: any = {}): boolean => {
    for (const key of Object.keys(where)) {
        const cond = where[key];
        if (key === 'OR') {
            if (!cond.some((branch: any) => matchesWhere(row, branch))) return false;
            continue;
        }
        if (key === 'AND') {
            const branches = Array.isArray(cond) ? cond : [cond];
            if (!branches.every((branch: any) => matchesWhere(row, branch))) return false;
            continue;
        }
        const value = row?.[key];
        if (value && typeof value === 'object' && !(value instanceof Date) && cond && typeof cond === 'object') {
            if (!matchesWhere(value, cond)) return false;
            continue;
        }
        if (!scalarMatch(value, cond)) return false;
    }
    return true;
};

const applySelect = (row: any, select: any) => {
    if (!select) return { ...row };
    const out: any = {};
    for (const key of Object.keys(select)) {
        if (select[key]) out[key] = row[key];
    }
    return out;
};

// ─── Test harness ───────────────────────────────────────────────────────────

let teamMembers: any[];
let projectClientMembers: any[];

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const caller = (extra: any = {}) => {
    const { user, ...rest } = extra;
    return {
        userId: 'u-1',
        user: { id: 'u-1', companyId: 'co-1', roles: [], employee: { id: 'emp-mgr' }, ...user },
        params: {},
        query: {},
        body: {},
        ...rest,
    } as any;
};

beforeEach(() => {
    teamMembers = makeTeam();
    projectClientMembers = makeProjectClientMembers();

    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
    (sendPortalTeamInvite as jest.Mock).mockResolvedValue({});
    (issuePortalToken as jest.Mock).mockResolvedValue({ token: 'invite-raw-token', expiresAt: new Date('2026-01-02') });

    (prisma.client.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        CLIENTS.find((c) => matchesWhere(c, where)) ?? null,
    );
    (prisma.clientTeamMember.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        teamMembers.find((m) => matchesWhere(m, where)) ?? null,
    );
    (prisma.clientTeamMember.findMany as jest.Mock).mockImplementation(async ({ where, select }: any) =>
        teamMembers.filter((m) => matchesWhere(m, where)).map((m) => applySelect(m, select)),
    );
    (prisma.clientTeamMember.create as jest.Mock).mockImplementation(async ({ data, select }: any) => {
        const row = baseTeamMember({ id: `tm-new-${teamMembers.length + 1}`, ...data });
        teamMembers.push(row);
        return applySelect(row, select);
    });
    (prisma.clientTeamMember.update as jest.Mock).mockImplementation(async ({ where, data, select }: any) => {
        const row = teamMembers.find((m) => m.id === where.id);
        if (!row) throw new Error('record not found');
        Object.assign(row, data);
        return applySelect(row, select);
    });
    (prisma.clientTeamMember.delete as jest.Mock).mockImplementation(async ({ where }: any) => {
        const idx = teamMembers.findIndex((m) => m.id === where.id);
        const [row] = teamMembers.splice(idx, 1);
        return row;
    });

    (prisma.project.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        PROJECTS.find((p) => matchesWhere(p, where)) ?? null,
    );
    (prisma.projectMember.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        PROJECT_MEMBERS.find((m) => matchesWhere(m, where)) ?? null,
    );
    (prisma.employee.findUnique as jest.Mock).mockImplementation(async ({ where }: any) =>
        where?.userId === 'u-1' ? { id: 'emp-mgr' } : null,
    );

    (prisma.projectClientMember.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        projectClientMembers.find((m) => matchesWhere(m, where)) ?? null,
    );
    (prisma.projectClientMember.findMany as jest.Mock).mockImplementation(async ({ where, include }: any) => {
        const rows = projectClientMembers.filter((m) => matchesWhere(m, where));
        if (!include?.clientTeamMember) return rows.map((r) => ({ ...r }));
        return rows.map((r) => {
            const member = teamMembers.find((t) => t.id === r.clientTeamMemberId);
            return {
                ...r,
                clientTeamMember: member
                    ? applySelect(member, include.clientTeamMember.select)
                    : null,
            };
        });
    });
    (prisma.projectClientMember.create as jest.Mock).mockImplementation(async ({ data }: any) => {
        const row = { id: `pcm-new-${projectClientMembers.length + 1}`, joinedAt: new Date(), ...data };
        projectClientMembers.push(row);
        return row;
    });
    (prisma.projectClientMember.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        const row = projectClientMembers.find((m) => m.id === where.id);
        if (!row) throw new Error('record not found');
        Object.assign(row, data);
        return { ...row };
    });
    (prisma.projectClientMember.delete as jest.Mock).mockImplementation(async ({ where }: any) => {
        const idx = projectClientMembers.findIndex((m) => m.id === where.id);
        const [row] = projectClientMembers.splice(idx, 1);
        return row;
    });
});

const jsonPayload = (res: any) => res.json.mock.calls[0][0];

describe('client team staff APIs (P5)', () => {
    describe('GET /api/clients/:id/team', () => {
        it('lists members of the client without password, company-scoped', async () => {
            const res = mockRes();
            await getClientTeam(caller({ params: { id: 'client-1' } }), res);

            const rows = jsonPayload(res);
            expect(rows.map((r: any) => r.id)).toEqual(['tm-1']);
            expect(rows[0].password).toBeUndefined();
        });

        it('foreign clientId (another company) → 404', async () => {
            const res = mockRes();
            await getClientTeam(caller({ params: { id: 'client-other' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });

        it('bina Client/read permission → 403', async () => {
            (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
            const res = mockRes();
            await getClientTeam(caller({ params: { id: 'client-1' } }), res);

            expect(res.status).toHaveBeenCalledWith(403);
        });
    });

    describe('POST /api/clients/:id/team (invite)', () => {
        it('duplicate email of a Client (any company, case/space-insensitive) → 409', async () => {
            const res = mockRes();
            await inviteClientTeamMember(
                caller({ params: { id: 'client-1' }, body: { name: 'New', email: '  Admin@Beta.COM ' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(409);
            expect(prisma.clientTeamMember.create).not.toHaveBeenCalled();
            expect(sendPortalTeamInvite).not.toHaveBeenCalled();
        });

        it('duplicate email of an existing ClientTeamMember → 409', async () => {
            const res = mockRes();
            await inviteClientTeamMember(
                caller({ params: { id: 'client-1' }, body: { name: 'New', email: 'mia@acme.com' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(409);
            expect(prisma.clientTeamMember.create).not.toHaveBeenCalled();
        });

        it('foreign clientId → 404, no member created', async () => {
            const res = mockRes();
            await inviteClientTeamMember(
                caller({ params: { id: 'client-other' }, body: { name: 'New', email: 'new@x.com' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.clientTeamMember.create).not.toHaveBeenCalled();
        });

        it('success: email normalized, set-password link in the email (no password), never in the response', async () => {
            const res = mockRes();
            await inviteClientTeamMember(
                caller({ params: { id: 'client-1' }, body: { name: 'New Guy', email: 'NEW@Acme.com' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
            const body = jsonPayload(res);
            expect(body.member.email).toBe('new@acme.com');
            expect(body.member.password).toBeUndefined();
            expect(body.temporaryPassword).toBeUndefined();

            const created = (prisma.clientTeamMember.create as jest.Mock).mock.calls[0][0].data;
            expect(created.password).toBeUndefined();
            expect(issuePortalToken).toHaveBeenCalledWith(
                expect.objectContaining({ clientTeamMemberId: body.member.id, purpose: 'invite', createdById: 'u-1' }),
            );

            expect(sendPortalTeamInvite).toHaveBeenCalledTimes(1);
            const mail = (sendPortalTeamInvite as jest.Mock).mock.calls[0][0];
            expect(mail.to).toBe('new@acme.com');
            expect(mail.setPasswordUrl).toContain('/portal/set-password?token=invite-raw-token');
            expect(mail.temporaryPassword).toBeUndefined();
            expect(JSON.stringify(body)).not.toContain('invite-raw-token');
        });

        it('bina Client/update permission → 403', async () => {
            (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
            const res = mockRes();
            await inviteClientTeamMember(
                caller({ params: { id: 'client-1' }, body: { name: 'New', email: 'new@x.com' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.clientTeamMember.create).not.toHaveBeenCalled();
        });
    });

    describe('PUT /api/clients/:id/team/:memberId', () => {
        it('disable member → status update', async () => {
            const res = mockRes();
            await updateClientTeamMember(
                caller({ params: { id: 'client-1', memberId: 'tm-1' }, body: { status: 'disabled' } }),
                res,
            );

            expect(prisma.clientTeamMember.update).toHaveBeenCalledWith(
                expect.objectContaining({ where: { id: 'tm-1' }, data: { status: 'disabled' } }),
            );
            expect(jsonPayload(res).status).toBe('disabled');
        });

        it('member of another client → 404 (no update)', async () => {
            const res = mockRes();
            await updateClientTeamMember(
                caller({ params: { id: 'client-1', memberId: 'tm-2' }, body: { status: 'disabled' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
        });

        it('invalid status → 400', async () => {
            const res = mockRes();
            await updateClientTeamMember(
                caller({ params: { id: 'client-1', memberId: 'tm-1' }, body: { status: 'invited' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
        });
    });

    describe('DELETE /api/clients/:id/team/:memberId', () => {
        it('removes a scoped member', async () => {
            const res = mockRes();
            await removeClientTeamMember(caller({ params: { id: 'client-1', memberId: 'tm-1' } }), res);

            expect(prisma.clientTeamMember.delete).toHaveBeenCalledWith({ where: { id: 'tm-1' } });
            expect(teamMembers.find((m) => m.id === 'tm-1')).toBeUndefined();
        });

        it('foreign member id → 404 (no delete)', async () => {
            const res = mockRes();
            await removeClientTeamMember(caller({ params: { id: 'client-1', memberId: 'tm-other' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.clientTeamMember.delete).not.toHaveBeenCalled();
        });
    });

    describe('project client members', () => {
        it('GET list is project-company scoped (foreign project → 404)', async () => {
            const res = mockRes();
            await getProjectClientMembers(caller({ params: { id: 'p-other' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });

        it('GET list includes the member identity without password', async () => {
            const res = mockRes();
            await getProjectClientMembers(caller({ params: { id: 'p-1' } }), res);

            const rows = jsonPayload(res);
            expect(rows.map((r: any) => r.id)).toEqual(['pcm-1']);
            expect(rows[0].clientTeamMember.email).toBe('mia@acme.com');
            expect(rows[0].clientTeamMember.password).toBeUndefined();
        });

        it('add foreign member (other client) → 400, no create', async () => {
            const res = mockRes();
            await addProjectClientMember(
                caller({ params: { id: 'p-1' }, body: { clientTeamMemberId: 'tm-2' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.projectClientMember.create).not.toHaveBeenCalled();
        });

        it('add without callerCanManageTeam → 403, no create', async () => {
            const res = mockRes();
            await addProjectClientMember(
                caller({
                    user: { employee: { id: 'emp-plain' } },
                    params: { id: 'p-1' },
                    body: { clientTeamMemberId: 'tm-1' },
                }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.projectClientMember.create).not.toHaveBeenCalled();
        });

        it('manager adds a member of the project client → 201 with flags', async () => {
            const res = mockRes();
            await addProjectClientMember(
                caller({
                    params: { id: 'p-1' },
                    body: {
                        clientTeamMemberId: 'tm-1',
                        role: 'viewer',
                        canManageTasks: true,
                        canComment: false,
                    },
                }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
            const created = (prisma.projectClientMember.create as jest.Mock).mock.calls[0][0].data;
            expect(created).toEqual(
                expect.objectContaining({
                    projectId: 'p-1',
                    clientTeamMemberId: 'tm-1',
                    role: 'viewer',
                    canManageTasks: true,
                    canComment: false,
                }),
            );
        });

        it('update flags on a scoped membership', async () => {
            const res = mockRes();
            await updateProjectClientMember(
                caller({ params: { id: 'p-1', memberId: 'pcm-1' }, body: { canReviewMilestones: true } }),
                res,
            );

            expect(prisma.projectClientMember.update).toHaveBeenCalledWith(
                expect.objectContaining({ where: { id: 'pcm-1' }, data: { canReviewMilestones: true } }),
            );
            expect(jsonPayload(res).canReviewMilestones).toBe(true);
        });

        it('remove membership of a foreign project → 404', async () => {
            const res = mockRes();
            await removeProjectClientMember(
                caller({ params: { id: 'p-other', memberId: 'pcm-1' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.projectClientMember.delete).not.toHaveBeenCalled();
        });
    });
});
