/**
 * Client Portal Team (P2): token type claim + actor-aware middleware + login.
 *
 * Prisma/password are mocked; JWT utils are real so the token claims that go out
 * (and the legacy claim-less tokens that still come in) are verified end-to-end.
 */
import jwt from 'jsonwebtoken';
import prisma from '@/prisma/client';
import { comparePassword } from '@/utils/password';
import { generateToken, JWT_SECRET, passwordFingerprint } from '@/utils/jwt';
import { companyContextStore } from '@/utils/context';
import { login } from '@/controllers/client.auth.controller';
import { authenticateClient } from '@/middleware/client.auth';

jest.mock('@/prisma/client', () => ({
    client: { findFirst: jest.fn(), update: jest.fn() },
    clientTeamMember: { findFirst: jest.fn(), update: jest.fn() },
    projectClientMember: { findMany: jest.fn() },
    tenantSubscription: { findUnique: jest.fn() },
}));
jest.mock('@/utils/password', () => ({
    comparePassword: jest.fn(),
}));

const company = { id: 'co-1', name: 'Acme Corp' };

const mainClient: any = {
    id: 'client-1',
    name: 'Acme Admin',
    email: 'admin@acme.com',
    password: 'hash:adminpass',
    status: 'active',
    portalAccess: true,
    companyId: 'co-1',
    company,
};

const teamMember: any = {
    id: 'tm-1',
    name: 'Team Member',
    email: 'member@acme.com',
    password: 'hash:memberpass',
    status: 'active',
    clientId: 'client-1',
    companyId: 'co-1',
    client: { ...mainClient },
    company,
};

let clients: any[];
let members: any[];

const matchesWhere = (row: any, where: any = {}): boolean =>
    Object.entries(where).every(([key, value]) => {
        if (value === undefined) return true;
        if (value && typeof value === 'object' && 'equals' in (value as any)) {
            const cond = value as { equals: unknown; mode?: string };
            const a = String(row[key] ?? '');
            const b = String(cond.equals ?? '');
            return cond.mode === 'insensitive' ? a.toLowerCase() === b.toLowerCase() : a === b;
        }
        return row[key] === value;
    });

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const mockReq = (overrides: any = {}) => ({ headers: {}, body: {}, ...overrides }) as any;

const decodeToken = (token: string): any => jwt.verify(token, JWT_SECRET);

describe('portal login + middleware (P2)', () => {
    beforeEach(() => {
        clients = [{ ...mainClient }];
        members = [{ ...teamMember }];

        (prisma.client.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            clients.find((c) => matchesWhere(c, args?.where)) || null,
        );
        (prisma.clientTeamMember.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            members.find((m) => matchesWhere(m, args?.where)) || null,
        );
        (prisma.client.update as jest.Mock).mockResolvedValue({});
        (prisma.clientTeamMember.update as jest.Mock).mockResolvedValue({});
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue(null);
        (prisma.projectClientMember.findMany as jest.Mock).mockResolvedValue([
            {
                projectId: 'p-1',
                role: 'manager',
                canManageTasks: true,
                canReviewMilestones: true,
                canUploadDocuments: false,
                canComment: true,
                canViewBudget: false,
            },
            {
                projectId: 'p-2',
                role: 'viewer',
                canManageTasks: false,
                canReviewMilestones: false,
                canUploadDocuments: true,
                canComment: true,
                canViewBudget: true,
            },
        ]);
        (comparePassword as jest.Mock).mockImplementation(async (plain: string, hash: string) =>
            hash === `hash:${plain}`,
        );
    });

    describe('generateToken type claims', () => {
        it('embeds the optional type claim and keeps the pwd claim', () => {
            const staff = decodeToken(generateToken('u-1', 'staff', 'fp-1'));
            expect(staff).toMatchObject({ userId: 'u-1', type: 'staff', pwd: 'fp-1' });

            const member = decodeToken(generateToken('tm-1', 'client_member'));
            expect(member).toMatchObject({ userId: 'tm-1', type: 'client_member' });
            expect(member.pwd).toBeUndefined();
        });

        it('legacy token without type claim stays claim-less (backward compatible)', () => {
            const legacy = decodeToken(generateToken('client-1'));
            expect(legacy).toEqual({ userId: 'client-1', iat: expect.any(Number), exp: expect.any(Number) });
        });
    });

    describe('portal login', () => {
        it('main client login: type client + client token claim + lastLogin update', async () => {
            const req = mockReq({ body: { email: 'admin@acme.com', password: 'adminpass' } });
            const res = mockRes();

            await login(req, res);

            expect(res.status).not.toHaveBeenCalledWith(401);
            const payload = res.json.mock.calls[0][0];
            expect(payload.user).toMatchObject({
                id: 'client-1',
                name: 'Acme Admin',
                email: 'admin@acme.com',
                type: 'client',
                isMainClient: true,
                clientId: 'client-1',
                companyName: 'Acme Corp',
                role: 'admin',
                canManageTasks: true,
                canReviewMilestones: true,
                canUploadDocuments: true,
                canComment: true,
                canViewBudget: true,
            });
            expect(decodeToken(payload.token)).toMatchObject({
                userId: 'client-1',
                type: 'client',
                pwd: passwordFingerprint(mainClient.password),
            });
            expect(prisma.client.update).toHaveBeenCalledWith({
                where: { id: 'client-1' },
                data: { lastLogin: expect.any(Date) },
            });
        });

        it('member login: type client_member, parent clientId, memberId, assigned projects', async () => {
            const req = mockReq({ body: { email: 'member@acme.com', password: 'memberpass' } });
            const res = mockRes();

            await login(req, res);

            const payload = res.json.mock.calls[0][0];
            expect(payload.user).toMatchObject({
                id: 'tm-1',
                memberId: 'tm-1',
                name: 'Team Member',
                email: 'member@acme.com',
                type: 'client_member',
                isMainClient: false,
                clientId: 'client-1',
                companyName: 'Acme Corp',
                projects: [
                    {
                        projectId: 'p-1',
                        role: 'manager',
                        canManageTasks: true,
                        canReviewMilestones: true,
                        canUploadDocuments: false,
                        canComment: true,
                        canViewBudget: false,
                    },
                    {
                        projectId: 'p-2',
                        role: 'viewer',
                        canManageTasks: false,
                        canReviewMilestones: false,
                        canUploadDocuments: true,
                        canComment: true,
                        canViewBudget: true,
                    },
                ],
            });
            expect(prisma.projectClientMember.findMany).toHaveBeenCalledWith({
                where: { clientTeamMemberId: 'tm-1' },
                select: {
                    projectId: true,
                    role: true,
                    canManageTasks: true,
                    canReviewMilestones: true,
                    canUploadDocuments: true,
                    canComment: true,
                    canViewBudget: true,
                },
            });
            expect(decodeToken(payload.token)).toMatchObject({
                userId: 'tm-1',
                type: 'client_member',
                pwd: passwordFingerprint(teamMember.password),
            });
            expect(prisma.clientTeamMember.update).toHaveBeenCalledWith({
                where: { id: 'tm-1' },
                data: { lastLogin: expect.any(Date) },
            });
        });

        it('normalizes the email before lookup', async () => {
            const req = mockReq({ body: { email: '  ADMIN@ACME.COM ', password: 'adminpass' } });
            const res = mockRes();

            await login(req, res);

            expect(prisma.client.findFirst).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: expect.objectContaining({
                        email: { equals: 'admin@acme.com', mode: 'insensitive' },
                    }),
                }),
            );
            expect(res.json.mock.calls[0][0].user.type).toBe('client');
        });

        it('rejects a disabled member with normalized credentials error', async () => {
            members = [{ ...teamMember, status: 'disabled' }];
            const req = mockReq({ body: { email: 'member@acme.com', password: 'memberpass' } });
            const res = mockRes();

            await login(req, res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json.mock.calls[0][0].error).toBe('Invalid credentials');
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
        });

        it('rejects an invited member with normalized credentials error', async () => {
            members = [{ ...teamMember, status: 'invited', password: null }];
            const req = mockReq({ body: { email: 'member@acme.com', password: 'whatever' } });
            const res = mockRes();

            await login(req, res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json.mock.calls[0][0].error).toBe('Invalid credentials');
        });

        it('rejects a member whose parent client portal access was revoked', async () => {
            members = [{ ...teamMember, client: { ...mainClient, portalAccess: false } }];
            const req = mockReq({ body: { email: 'member@acme.com', password: 'memberpass' } });
            const res = mockRes();

            await login(req, res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json.mock.calls[0][0].error).toBe('Invalid credentials');
            expect(prisma.clientTeamMember.update).not.toHaveBeenCalled();
        });

        it('rejects a wrong password without issuing a token', async () => {
            const req = mockReq({ body: { email: 'admin@acme.com', password: 'nope' } });
            const res = mockRes();

            await login(req, res);

            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json.mock.calls[0][0]).toEqual({ error: 'Invalid credentials' });
            expect(res.json.mock.calls[0][0].token).toBeUndefined();
            expect(prisma.client.update).not.toHaveBeenCalled();
        });

        it('rejects an unknown email', async () => {
            const req = mockReq({ body: { email: 'ghost@acme.com', password: 'x' } });
            const res = mockRes();

            await login(req, res);

            expect(res.status).toHaveBeenCalledWith(401);
        });
    });

    describe('authenticateClient middleware', () => {
        let capturedContext: any;
        let next: jest.Mock;

        beforeEach(() => {
            capturedContext = undefined;
            next = jest.fn(() => {
                capturedContext = companyContextStore.getStore();
            });
        });

        const run = async (token: string) => {
            const req = mockReq({ headers: { authorization: `Bearer ${token}` } });
            const res = mockRes();
            await authenticateClient(req, res, next);
            return { req, res };
        };

        it('legacy claim-less token resolves the main client (backward compatible)', async () => {
            const legacyToken = jwt.sign({ userId: 'client-1' }, JWT_SECRET);
            const { req, res } = await run(legacyToken);

            expect(next).toHaveBeenCalled();
            expect(res.status).not.toHaveBeenCalled();
            expect(req.portalActor).toEqual({
                actorType: 'client',
                clientId: 'client-1',
                companyId: 'co-1',
            });
            expect(req.clientId).toBe('client-1');
            expect(req.client.id).toBe('client-1');
        });

        it('legacy claim-less token falls back to the team member when no Client matches', async () => {
            const legacyToken = jwt.sign({ userId: 'tm-1' }, JWT_SECRET);
            const { req } = await run(legacyToken);

            expect(next).toHaveBeenCalled();
            expect(req.portalActor).toMatchObject({
                actorType: 'client_member',
                clientId: 'client-1',
                memberId: 'tm-1',
                companyId: 'co-1',
            });
            expect(req.clientId).toBe('client-1');
            expect(req.client.id).toBe('client-1');
            expect(req.clientTeamMember.id).toBe('tm-1');
        });

        it('member claim token resolves the member with its parent client', async () => {
            const token = generateToken('tm-1', 'client_member', passwordFingerprint(teamMember.password));
            const { req, res } = await run(token);

            expect(res.status).not.toHaveBeenCalled();
            expect(req.portalActor).toEqual({
                actorType: 'client_member',
                clientId: 'client-1',
                memberId: 'tm-1',
                companyId: 'co-1',
            });
            expect(req.clientId).toBe('client-1');
            expect(req.client.id).toBe('client-1');
            expect(req.clientTeamMember.id).toBe('tm-1');
        });

        it('member claim token for a disabled member is rejected', async () => {
            members = [{ ...teamMember, status: 'disabled' }];
            const token = generateToken('tm-1', 'client_member');
            const { res } = await run(token);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(401);
        });

        it('member claim token is rejected when the parent client portal access is revoked', async () => {
            members = [{ ...teamMember, client: { ...mainClient, portalAccess: false } }];
            const token = generateToken('tm-1', 'client_member');
            const { res } = await run(token);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(401);
        });

        it('never exposes password hashes on req.client / req.clientTeamMember for members', async () => {
            const token = generateToken('tm-1', 'client_member');
            const { req } = await run(token);

            expect(req.client.id).toBe('client-1');
            expect(req.client.password).toBeUndefined();
            expect(req.clientTeamMember.password).toBeUndefined();
        });

        it('member pwd claim mismatch is rejected (password changed)', async () => {
            const token = generateToken('tm-1', 'client_member', 'stale-fingerprint');
            const { res } = await run(token);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(401);
            expect(res.json.mock.calls[0][0].error).toMatch(/session expired/i);
        });

        it('client pwd claim mismatch is rejected (password changed)', async () => {
            const token = generateToken('client-1', 'client', 'stale-fingerprint');
            const { res } = await run(token);

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(401);
        });

        it('sets the company context for downstream tenant scoping/audit', async () => {
            const token = generateToken('client-1', 'client');
            await run(token);

            expect(capturedContext).toMatchObject({ companyId: 'co-1', userId: 'client-1' });
        });

        it('sets the member company context with the member as actor', async () => {
            const token = generateToken('tm-1', 'client_member');
            await run(token);

            expect(capturedContext).toMatchObject({ companyId: 'co-1', userId: 'tm-1' });
        });

        it('rejects when neither Client nor member exists', async () => {
            clients = [];
            members = [];
            const { res } = await run(jwt.sign({ userId: 'gone' }, JWT_SECRET));

            expect(next).not.toHaveBeenCalled();
            expect(res.status).toHaveBeenCalledWith(401);
        });
    });
});
