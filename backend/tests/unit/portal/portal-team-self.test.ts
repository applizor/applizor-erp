/**
 * Client Portal Team (P5b): main client apni portal team manage karta hai.
 *
 * Prisma "where-honouring" mock hai: controller ke banaye where clauses fixture
 * rows par actually apply hote hain, isliye dropped company/client filter
 * shape-only tests se pakda nahi jayega.
 */
import prisma from '@/prisma/client';
import { sendPortalTeamInvite } from '@/services/email.service';
import { issuePortalToken } from '@/services/portal-auth-token.service';
import { hashPassword } from '@/utils/password';
import {
    getMyTeam,
    inviteTeamMember,
    updateTeamMember,
    removeTeamMember,
    resendTeamInvite,
    getMyProjectsWithTeam,
    getProjectTeamMembers,
    addProjectTeamMember,
    updateProjectTeamMember,
    removeProjectTeamMember,
} from '@/controllers/portal-team.controller';

jest.mock('@/prisma/client', () => ({
    client: { findFirst: jest.fn() },
    clientTeamMember: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
    },
    project: { findFirst: jest.fn(), findMany: jest.fn() },
    projectClientMember: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
    },
    apiCollectionAccess: { deleteMany: jest.fn() },
    apiFolderAccess: { deleteMany: jest.fn() },
    apiDocAccess: { deleteMany: jest.fn() },
    apiWorkspacePermission: { deleteMany: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/email.service', () => ({ sendPortalTeamInvite: jest.fn() }));
jest.mock('@/services/portal-auth-token.service', () => ({
    issuePortalToken: jest.fn(async () => ({ token: 'invite-raw-token', expiresAt: new Date('2026-01-02') })),
}));
jest.mock('@/utils/password', () => ({ hashPassword: jest.fn(async (p: string) => `hashed:${p}`) }));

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
    { id: 'p-1', companyId: 'co-1', clientId: 'client-1', name: 'Acme project', status: 'active' },
    { id: 'p-2', companyId: 'co-1', clientId: 'client-2', name: 'Beta project', status: 'active' },
    { id: 'p-other', companyId: 'co-2', clientId: 'client-other', name: 'Other company project', status: 'active' },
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

const mainClientReq = (extra: any = {}) =>
    ({
        portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'co-1' },
        clientId: 'client-1',
        client: { id: 'client-1', name: 'Acme', companyId: 'co-1' },
        params: {},
        query: {},
        body: {},
        ...extra,
    } as any);

const memberReq = (extra: any = {}) =>
    mainClientReq({
        portalActor: { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: 'co-1' },
        ...extra,
    });

beforeEach(() => {
    teamMembers = makeTeam();
    projectClientMembers = makeProjectClientMembers();

    (sendPortalTeamInvite as jest.Mock).mockResolvedValue({});
    (issuePortalToken as jest.Mock).mockResolvedValue({ token: 'invite-raw-token', expiresAt: new Date('2026-01-02') });
    (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) =>
        Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
    );
    (prisma.apiCollectionAccess.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });
    (prisma.apiFolderAccess.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });
    (prisma.apiDocAccess.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });
    (prisma.apiWorkspacePermission.deleteMany as jest.Mock).mockResolvedValue({ count: 0 });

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
    (prisma.project.findMany as jest.Mock).mockImplementation(async ({ where, select }: any) => {
        const rows = PROJECTS.filter((p) => matchesWhere(p, where));
        return rows.map((p) => {
            const out: any = applySelect(p, select);
            if (select?.clientMembers) {
                out.clientMembers = projectClientMembers
                    .filter((m) => m.projectId === p.id)
                    .map((m) => {
                        const member = teamMembers.find((t) => t.id === m.clientTeamMemberId);
                        return {
                            ...m,
                            clientTeamMember: select.clientMembers.include?.clientTeamMember?.select
                                ? applySelect(member, select.clientMembers.include.clientTeamMember.select)
                                : member,
                        };
                    });
            }
            return out;
        });
    });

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
                clientTeamMember: member ? applySelect(member, include.clientTeamMember.select) : null,
            };
        });
    });
    (prisma.projectClientMember.create as jest.Mock).mockImplementation(async ({ data, include }: any) => {
        const row = { id: `pcm-new-${projectClientMembers.length + 1}`, joinedAt: new Date(), ...data };
        projectClientMembers.push(row);
        if (!include?.clientTeamMember) return row;
        const member = teamMembers.find((t) => t.id === row.clientTeamMemberId);
        return { ...row, clientTeamMember: member ? applySelect(member, include.clientTeamMember.select) : null };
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

describe('portal team self-management (P5b)', () => {
    describe('main-client-only guard', () => {
        it.each([
            ['list', (req: any, res: any) => getMyTeam(req, res)],
            ['invite', (req: any, res: any) => inviteTeamMember(req, res)],
            ['projects', (req: any, res: any) => getMyProjectsWithTeam(req, res)],
        ])('member actor %s → 403', async (_label, run) => {
            const res = mockRes();
            await run(memberReq({ body: { name: 'X', email: 'x@y.com' } }), res);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(jsonPayload(res).error).toBe('Only the client admin can manage the team');
        });
    });

    describe('GET /api/portal/team', () => {
        it('lists only my client team, no password', async () => {
            const res = mockRes();
            await getMyTeam(mainClientReq(), res);

            const rows = jsonPayload(res);
            expect(rows.map((r: any) => r.id)).toEqual(['tm-1']);
            expect(rows[0].password).toBeUndefined();
        });
    });

    describe('POST /api/portal/team (invite)', () => {
        it('duplicate email of a Client (any company, case/space-insensitive) → 409', async () => {
            const res = mockRes();
            await inviteTeamMember(
                mainClientReq({ body: { name: 'New', email: '  Admin@Beta.COM ' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(409);
            expect(prisma.clientTeamMember.create).not.toHaveBeenCalled();
            expect(sendPortalTeamInvite).not.toHaveBeenCalled();
        });

        it('duplicate email of an existing ClientTeamMember → 409', async () => {
            const res = mockRes();
            await inviteTeamMember(
                mainClientReq({ body: { name: 'New', email: 'mia@acme.com' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(409);
            expect(prisma.clientTeamMember.create).not.toHaveBeenCalled();
        });

        it('success: email normalized, scoped create, set-password link only in the email', async () => {
            const res = mockRes();
            await inviteTeamMember(
                mainClientReq({ body: { name: 'New Guy', email: 'NEW@Acme.com' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
            const body = jsonPayload(res);
            expect(body.member.email).toBe('new@acme.com');
            expect(body.member.password).toBeUndefined();
            expect(body.temporaryPassword).toBeUndefined();

            const created = (prisma.clientTeamMember.create as jest.Mock).mock.calls[0][0].data;
            expect(created).toEqual(
                expect.objectContaining({
                    companyId: 'co-1',
                    clientId: 'client-1',
                    name: 'New Guy',
                    email: 'new@acme.com',
                    status: 'invited',
                }),
            );
            expect(created.password).toBeUndefined();
            expect(issuePortalToken).toHaveBeenCalledWith(
                expect.objectContaining({ clientTeamMemberId: body.member.id, purpose: 'invite', createdById: 'client-1' }),
            );

            expect(sendPortalTeamInvite).toHaveBeenCalledTimes(1);
            const mail = (sendPortalTeamInvite as jest.Mock).mock.calls[0][0];
            expect(mail.to).toBe('new@acme.com');
            expect(mail.companyId).toBe('co-1');
            expect(mail.setPasswordUrl).toContain('/portal/set-password?token=invite-raw-token');
            expect(mail.temporaryPassword).toBeUndefined();
            expect(JSON.stringify(body)).not.toContain('invite-raw-token');
        });
    });

    describe('PUT/DELETE /api/portal/team/:memberId', () => {
        it('cross-client memberId → 404 (no update)', async () => {
            const res = mockRes();
            await updateTeamMember(mainClientReq({ params: { memberId: 'tm-2' }, body: { status: 'disabled' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
        });

        it('cross-company memberId → 404 for delete', async () => {
            const res = mockRes();
            await removeTeamMember(mainClientReq({ params: { memberId: 'tm-other' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.clientTeamMember.delete).not.toHaveBeenCalled();
        });

        it('invalid status → 400', async () => {
            const res = mockRes();
            await updateTeamMember(mainClientReq({ params: { memberId: 'tm-1' }, body: { status: 'invited' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
        });

        it('updates and removes a scoped member', async () => {
            const res = mockRes();
            await updateTeamMember(mainClientReq({ params: { memberId: 'tm-1' }, body: { status: 'disabled' } }), res);
            expect(jsonPayload(res).status).toBe('disabled');

            const delRes = mockRes();
            await removeTeamMember(mainClientReq({ params: { memberId: 'tm-1' } }), delRes);
            expect(prisma.clientTeamMember.delete).toHaveBeenCalledWith({ where: { id: 'tm-1' } });
            expect(teamMembers.find((m) => m.id === 'tm-1')).toBeUndefined();
        });
    });

    describe('POST /api/portal/team/:memberId/resend-invite (P5c)', () => {
        it('member actor → 403', async () => {
            const res = mockRes();
            await resendTeamInvite(memberReq({ params: { memberId: 'tm-1' } }), res);

            expect(res.status).toHaveBeenCalledWith(403);
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
            expect(sendPortalTeamInvite).not.toHaveBeenCalled();
        });

        it('cross-client memberId → 404 (no update, no email)', async () => {
            const res = mockRes();
            await resendTeamInvite(mainClientReq({ params: { memberId: 'tm-2' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
            expect(sendPortalTeamInvite).not.toHaveBeenCalled();
        });

        it('cross-company memberId → 404', async () => {
            const res = mockRes();
            await resendTeamInvite(mainClientReq({ params: { memberId: 'tm-other' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
        });

        it('active member → 400 Member already active', async () => {
            const res = mockRes();
            await resendTeamInvite(mainClientReq({ params: { memberId: 'tm-1' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(jsonPayload(res).error).toBe('Member already active');
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
            expect(sendPortalTeamInvite).not.toHaveBeenCalled();
        });

        it('invited member: sends a fresh set-password link, never rotates the password or returns it', async () => {
            teamMembers.push(
                baseTeamMember({
                    id: 'tm-inv',
                    companyId: 'co-1',
                    clientId: 'client-1',
                    name: 'Ivy',
                    email: 'ivy@acme.com',
                    status: 'invited',
                    password: 'old-hash',
                }),
            );

            const res = mockRes();
            await resendTeamInvite(mainClientReq({ params: { memberId: 'tm-inv' } }), res);

            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
            expect(teamMembers.find((m) => m.id === 'tm-inv')!.password).toBe('old-hash');

            expect(issuePortalToken).toHaveBeenCalledWith(
                expect.objectContaining({ clientTeamMemberId: 'tm-inv', purpose: 'invite', createdById: 'client-1' }),
            );
            expect(sendPortalTeamInvite).toHaveBeenCalledTimes(1);
            const mail = (sendPortalTeamInvite as jest.Mock).mock.calls[0][0];
            expect(mail.to).toBe('ivy@acme.com');
            expect(mail.name).toBe('Ivy');
            expect(mail.companyId).toBe('co-1');
            expect(mail.setPasswordUrl).toContain('/portal/set-password?token=invite-raw-token');
            expect(mail.temporaryPassword).toBeUndefined();

            const body = jsonPayload(res);
            expect(body).toEqual({ message: expect.any(String) });
            expect(body.temporaryPassword).toBeUndefined();
            expect(body.password).toBeUndefined();
            expect(JSON.stringify(body)).not.toContain('invite-raw-token');
        });
    });

    describe('GET /api/portal/team/projects', () => {
        it('returns only my client projects with client members (no password)', async () => {
            const res = mockRes();
            await getMyProjectsWithTeam(mainClientReq(), res);

            const rows = jsonPayload(res);
            expect(rows.map((r: any) => r.projectId)).toEqual(['p-1']);
            expect(rows[0].clientMembers.map((m: any) => m.id)).toEqual(['pcm-1']);
            expect(rows[0].clientMembers[0].clientTeamMember.password).toBeUndefined();
        });
    });

    describe('project role endpoints', () => {
        it('foreign project (other client) → 404 for add', async () => {
            const res = mockRes();
            await addProjectTeamMember(
                mainClientReq({ params: { projectId: 'p-2' }, body: { clientTeamMemberId: 'tm-1' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(404);
            expect(prisma.projectClientMember.create).not.toHaveBeenCalled();
        });

        it('foreign project (other company) → 404 for list', async () => {
            const res = mockRes();
            await getProjectTeamMembers(mainClientReq({ params: { projectId: 'p-other' } }), res);

            expect(res.status).toHaveBeenCalledWith(404);
        });

        it('add foreign member (another client) → 400, no create', async () => {
            const res = mockRes();
            await addProjectTeamMember(
                mainClientReq({ params: { projectId: 'p-1' }, body: { clientTeamMemberId: 'tm-2' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.projectClientMember.create).not.toHaveBeenCalled();
        });

        it('add with invalid role or non-boolean flag → 400', async () => {
            const res = mockRes();
            await addProjectTeamMember(
                mainClientReq({ params: { projectId: 'p-1' }, body: { clientTeamMemberId: 'tm-1', role: 'owner' } }),
                res,
            );
            expect(res.status).toHaveBeenCalledWith(400);

            const res2 = mockRes();
            await addProjectTeamMember(
                mainClientReq({
                    params: { projectId: 'p-1' },
                    body: { clientTeamMemberId: 'tm-1', canViewBudget: 'yes' },
                }),
                res2,
            );
            expect(res2.status).toHaveBeenCalledWith(400);
            expect(prisma.projectClientMember.create).not.toHaveBeenCalled();
        });

        it('duplicate membership → 409, no create', async () => {
            const res = mockRes();
            await addProjectTeamMember(
                mainClientReq({ params: { projectId: 'p-1' }, body: { clientTeamMemberId: 'tm-1' } }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(409);
            expect(prisma.projectClientMember.create).not.toHaveBeenCalled();
        });

        it('adds a member of my team with flags', async () => {
            teamMembers.push(
                baseTeamMember({ id: 'tm-3', companyId: 'co-1', clientId: 'client-1', name: 'Zed', email: 'zed@acme.com' }),
            );
            const res = mockRes();
            await addProjectTeamMember(
                mainClientReq({
                    params: { projectId: 'p-1' },
                    body: { clientTeamMemberId: 'tm-3', role: 'viewer', canManageTasks: true, canComment: false },
                }),
                res,
            );

            expect(res.status).toHaveBeenCalledWith(201);
            const created = (prisma.projectClientMember.create as jest.Mock).mock.calls[0][0].data;
            expect(created).toEqual(
                expect.objectContaining({
                    projectId: 'p-1',
                    clientTeamMemberId: 'tm-3',
                    role: 'viewer',
                    canManageTasks: true,
                    canComment: false,
                }),
            );
        });

        it('PUT/DELETE are {id: memberId, projectId} scoped', async () => {
            const res = mockRes();
            await updateProjectTeamMember(
                mainClientReq({ params: { projectId: 'p-1', memberId: 'pcm-1' }, body: { canReviewMilestones: true } }),
                res,
            );
            expect(prisma.projectClientMember.update).toHaveBeenCalledWith(
                expect.objectContaining({ where: { id: 'pcm-1' }, data: { canReviewMilestones: true } }),
            );
            expect(jsonPayload(res).canReviewMilestones).toBe(true);

            const foreignRes = mockRes();
            await removeProjectTeamMember(
                mainClientReq({ params: { projectId: 'p-1', memberId: 'pcm-other' } }),
                foreignRes,
            );
            expect(foreignRes.status).toHaveBeenCalledWith(404);
            expect(prisma.projectClientMember.delete).not.toHaveBeenCalled();

            const delRes = mockRes();
            await removeProjectTeamMember(mainClientReq({ params: { projectId: 'p-1', memberId: 'pcm-1' } }), delRes);
            expect(prisma.projectClientMember.delete).toHaveBeenCalledWith({ where: { id: 'pcm-1' } });
        });
    });
});
