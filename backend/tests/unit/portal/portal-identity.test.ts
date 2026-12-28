/**
 * C1 - Portal identity lifecycle (invite / reset / set / change password).
 *
 * Prisma "where-honouring" mock hai: service/controller ke banaye where clauses
 * fixture rows par actually apply hote hain, isliye dropped filter shape-only
 * tests se pakda nahi jayega. Email templates asli chalte hain - QueueService
 * mocked hai aur bheja gaya HTML `emailLog.create` se inspect hota hai.
 */
import prisma from '@/prisma/client';
import { QueueService } from '@/services/queue.service';
import { PermissionService } from '@/services/permission.service';
import { sendPortalTeamInvite } from '@/services/email.service';
import { createClient } from '@/controllers/client.controller';
import {
    forgotPassword,
    validateSetPasswordToken,
    setPassword,
    resetPassword,
    changePassword,
} from '@/controllers/client.auth.controller';
import {
    issuePortalToken,
    consumePortalToken,
    validatePortalToken,
    hashPortalToken,
} from '@/services/portal-auth-token.service';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        portalAuthToken: { findFirst: jest.fn(), create: jest.fn(), updateMany: jest.fn() },
        client: {
            findFirst: jest.fn(),
            findUnique: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
        },
        clientTeamMember: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
        user: { findUnique: jest.fn() },
        company: { findUnique: jest.fn() },
        emailLog: { create: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/utils/password', () => ({ hashPassword: jest.fn(), comparePassword: jest.fn() }));

import { hashPassword, comparePassword } from '@/utils/password';

// ─── Where-honouring helpers ────────────────────────────────────────────────

const scalarMatch = (value: any, cond: any): boolean => {
    if (cond === undefined) return true;
    if (cond === null) return value === null || value === undefined;
    if (cond instanceof Date) {
        return value instanceof Date && value.getTime() === cond.getTime();
    }
    if (typeof cond !== 'object') return value === cond;
    if (cond.equals !== undefined) {
        const a = String(value ?? '');
        const b = String(cond.equals);
        return cond.mode === 'insensitive' ? a.toLowerCase() === b.toLowerCase() : a === b;
    }
    if (Array.isArray(cond.in)) return cond.in.includes(value);
    if (Array.isArray(cond.notIn)) return !cond.notIn.includes(value);
    if (cond.not !== undefined) return value !== cond.not;
    if (cond.gt !== undefined) return value != null && value > cond.gt;
    if (cond.gte !== undefined) return value != null && value >= cond.gte;
    if (cond.lt !== undefined) return value != null && value < cond.lt;
    if (cond.lte !== undefined) return value != null && value <= cond.lte;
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
        if (!scalarMatch(row?.[key], cond)) return false;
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

const applyData = (row: any, data: any) => {
    for (const [key, value] of Object.entries(data || {})) {
        if (value && typeof value === 'object' && 'increment' in (value as any)) {
            row[key] = (row[key] || 0) + (value as any).increment;
        } else {
            row[key] = value;
        }
    }
};

// ─── Fixtures + mock wiring ─────────────────────────────────────────────────

const baseClient = (over: any = {}) => ({
    id: 'client-1',
    companyId: 'co-1',
    name: 'Acme',
    email: 'admin@acme.com',
    password: 'hashed:AdminPass123',
    portalAccess: true,
    status: 'active',
    ...over,
});

const baseMember = (over: any = {}) => ({
    id: 'tm-1',
    companyId: 'co-1',
    clientId: 'client-1',
    name: 'Mia',
    email: 'mia@acme.com',
    password: null,
    status: 'invited',
    ...over,
});

let clients: any[];
let members: any[];
let tokens: any[];
let emailLogs: any[];

const withInclude = (row: any, include: any) => {
    if (!include) return { ...row };
    const out: any = { ...row };
    if (include.client && row.clientId) {
        const client = clients.find((c) => c.id === row.clientId);
        out.client = client ? applySelect(client, include.client.select) : null;
    }
    if (include.clientTeamMember && row.clientTeamMemberId) {
        const member = members.find((m) => m.id === row.clientTeamMemberId);
        out.clientTeamMember = member ? applySelect(member, include.clientTeamMember.select) : null;
    }
    return out;
};

beforeEach(() => {
    clients = [
        baseClient(),
        baseClient({ id: 'client-2', email: 'other@beta.com', portalAccess: false }),
    ];
    members = [baseMember()];
    tokens = [];
    emailLogs = [];

    (hashPassword as jest.Mock).mockImplementation(async (p: string) => `hashed:${p}`);
    (comparePassword as jest.Mock).mockImplementation(async (p: string, h: string) => h === `hashed:${p}`);
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (QueueService.enqueueOrExecute as jest.Mock).mockResolvedValue(undefined);

    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) =>
        Array.isArray(arg) ? Promise.all(arg) : arg(prisma),
    );

    (prisma.portalAuthToken.findFirst as jest.Mock).mockImplementation(async (args: any) => {
        const row = tokens.find((t) => matchesWhere(t, args?.where));
        return row ? withInclude(row, args?.include) : null;
    });
    (prisma.portalAuthToken.create as jest.Mock).mockImplementation(async ({ data }: any) => {
        const row = {
            id: `pat-${tokens.length + 1}`,
            usedAt: null,
            createdAt: new Date(),
            ...data,
        };
        tokens.push(row);
        return { ...row };
    });
    (prisma.portalAuthToken.updateMany as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        const rows = tokens.filter((t) => matchesWhere(t, where));
        rows.forEach((t) => applyData(t, data));
        return { count: rows.length };
    });

    (prisma.client.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        clients.find((c) => matchesWhere(c, where)) ?? null,
    );
    (prisma.client.findUnique as jest.Mock).mockImplementation(async ({ where }: any) =>
        clients.find((c) => c.id === where.id) ?? null,
    );
    (prisma.client.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        const row = clients.find((c) => c.id === where.id);
        if (!row) throw new Error('record not found');
        applyData(row, data);
        return { ...row };
    });
    (prisma.client.create as jest.Mock).mockImplementation(async ({ data }: any) => {
        const row = baseClient({ id: 'client-new', ...data });
        clients.push(row);
        return { ...row };
    });

    (prisma.clientTeamMember.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        members.find((m) => matchesWhere(m, where)) ?? null,
    );
    (prisma.clientTeamMember.findUnique as jest.Mock).mockImplementation(async ({ where, select }: any) => {
        const member = members.find((m) => m.id === where.id);
        if (!member) return null;
        if (!select?.client) return member;
        const parent = clients.find((c) => c.id === member.clientId);
        return {
            ...member,
            client: parent ? applySelect(parent, select.client.select) : null,
        };
    });
    (prisma.clientTeamMember.update as jest.Mock).mockImplementation(async ({ where, data }: any) => {
        const row = members.find((m) => m.id === where.id);
        if (!row) throw new Error('record not found');
        applyData(row, data);
        return { ...row };
    });

    (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u-1', companyId: 'co-1' });
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ name: 'Acme Corp' });
    (prisma.emailLog.create as jest.Mock).mockImplementation(async ({ data }: any) => {
        const row = { id: `log-${emailLogs.length + 1}`, ...data };
        emailLogs.push(row);
        return row;
    });
});

// ─── Request/response helpers ───────────────────────────────────────────────

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const jsonPayload = (res: any) => res.json.mock.calls[0][0];
const lastEmailBody = (): string => emailLogs[emailLogs.length - 1]?.body ?? '';
const tokenFromEmail = (body: string): string | null => body.match(/token=([a-f0-9]{64})/)?.[1] ?? null;

// ─── Token service ─────────────────────────────────────────────────────────

describe('portal-auth-token service', () => {
    it('stores only the sha256 hash, never the raw token', async () => {
        const issued = await issuePortalToken({ clientId: 'client-1', purpose: 'invite' });

        expect(issued.token).toMatch(/^[a-f0-9]{64}$/);
        expect(tokens).toHaveLength(1);
        expect(tokens[0].tokenHash).toBe(hashPortalToken(issued.token));
        expect(tokens[0].tokenHash).not.toBe(issued.token);
        expect(JSON.stringify(tokens)).not.toContain(issued.token);
        expect(tokens[0].purpose).toBe('invite');
        expect(tokens[0].clientId).toBe('client-1');
        expect(tokens[0].clientTeamMemberId).toBeNull();
    });

    it('invite TTL is 24h and reset TTL is 1h', async () => {
        const before = Date.now();
        const invite = await issuePortalToken({ clientId: 'client-1', purpose: 'invite' });
        const reset = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'reset' });
        const after = Date.now();

        const inviteTtl = invite.expiresAt.getTime();
        const resetTtl = reset.expiresAt.getTime();
        expect(inviteTtl).toBeGreaterThanOrEqual(before + 24 * 3600_000);
        expect(inviteTtl).toBeLessThanOrEqual(after + 24 * 3600_000);
        expect(resetTtl).toBeGreaterThanOrEqual(before + 3600_000);
        expect(resetTtl).toBeLessThanOrEqual(after + 3600_000);
    });

    it('rejects zero or two actors', async () => {
        await expect(issuePortalToken({ purpose: 'invite' })).rejects.toThrow();
        await expect(
            issuePortalToken({ clientId: 'client-1', clientTeamMemberId: 'tm-1', purpose: 'invite' }),
        ).rejects.toThrow();
        await expect(
            issuePortalToken({ clientId: 'client-1', purpose: 'bogus' as any }),
        ).rejects.toThrow();
    });

    it('a new same-purpose token invalidates previous unused ones (other purpose untouched)', async () => {
        const first = await issuePortalToken({ clientId: 'client-1', purpose: 'invite' });
        const reset = await issuePortalToken({ clientId: 'client-1', purpose: 'reset' });
        const second = await issuePortalToken({ clientId: 'client-1', purpose: 'invite' });

        const inviteRows = tokens.filter((t) => t.purpose === 'invite');
        expect(inviteRows).toHaveLength(2);
        expect(inviteRows.find((t) => t.tokenHash === hashPortalToken(first.token))!.usedAt).toBeInstanceOf(Date);
        expect(inviteRows.find((t) => t.tokenHash === hashPortalToken(second.token))!.usedAt).toBeNull();
        expect(tokens.find((t) => t.tokenHash === hashPortalToken(reset.token))!.usedAt).toBeNull();

        await expect(consumePortalToken(first.token, 'invite')).resolves.toBeNull();
        await expect(consumePortalToken(second.token, 'invite')).resolves.toEqual(
            expect.objectContaining({ clientId: 'client-1' }),
        );
    });

    it('consume marks the token used and is single-use', async () => {
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });

        const actor = await consumePortalToken(issued.token, 'invite');
        expect(actor).toEqual(expect.objectContaining({ clientTeamMemberId: 'tm-1' }));
        expect(tokens[0].usedAt).toBeInstanceOf(Date);

        await expect(consumePortalToken(issued.token, 'invite')).resolves.toBeNull();
    });

    it('consume rejects expired, used and purpose-mismatched tokens', async () => {
        const expired = await issuePortalToken({ clientId: 'client-1', purpose: 'reset' });
        tokens.find((t) => t.tokenHash === hashPortalToken(expired.token))!.expiresAt = new Date(Date.now() - 1000);
        await expect(consumePortalToken(expired.token, 'reset')).resolves.toBeNull();

        const used = await issuePortalToken({ clientId: 'client-1', purpose: 'reset' });
        tokens.find((t) => t.tokenHash === hashPortalToken(used.token))!.usedAt = new Date();
        await expect(consumePortalToken(used.token, 'reset')).resolves.toBeNull();

        const invite = await issuePortalToken({ clientId: 'client-1', purpose: 'invite' });
        await expect(consumePortalToken(invite.token, 'reset')).resolves.toBeNull();
    });

    it('validate is read-only and returns the actor email', async () => {
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });

        const row = await validatePortalToken(issued.token, 'invite');
        expect(row).toEqual(
            expect.objectContaining({ clientTeamMemberId: 'tm-1', email: 'mia@acme.com', memberStatus: 'invited' }),
        );
        expect(tokens[0].usedAt).toBeNull();
    });

    it('validate rejects garbage without touching the DB', async () => {
        await expect(validatePortalToken(undefined, 'invite')).resolves.toBeNull();
        await expect(validatePortalToken('', 'invite')).resolves.toBeNull();
        await expect(validatePortalToken('x'.repeat(600), 'invite')).resolves.toBeNull();
        expect(prisma.portalAuthToken.findFirst).not.toHaveBeenCalled();
    });
});

// ─── Forgot password ───────────────────────────────────────────────────────

describe('POST /api/portal/forgot-password', () => {
    const GENERIC = 'If the email exists, a reset link has been sent.';

    it('existing client: generic response + reset email with a hashed-stored link', async () => {
        const res = mockRes();
        await forgotPassword({ body: { email: ' Admin@Acme.com ' } } as any, res);

        expect(jsonPayload(res)).toEqual({ message: GENERIC });
        expect(tokens).toHaveLength(1);
        expect(tokens[0]).toEqual(
            expect.objectContaining({ clientId: 'client-1', purpose: 'reset' }),
        );

        const raw = tokenFromEmail(lastEmailBody());
        expect(raw).toBeTruthy();
        expect(tokens[0].tokenHash).toBe(hashPortalToken(raw!));
        expect(lastEmailBody()).toContain('/portal/reset-password?token=');
    });

    it('existing team member: reset token is issued for the member', async () => {
        members[0].status = 'active';
        const res = mockRes();
        await forgotPassword({ body: { email: 'mia@acme.com' } } as any, res);

        expect(jsonPayload(res)).toEqual({ message: GENERIC });
        expect(tokens[0]).toEqual(
            expect.objectContaining({ clientTeamMemberId: 'tm-1', purpose: 'reset' }),
        );
    });

    it('unknown email: same response, no token, no email', async () => {
        const res = mockRes();
        await forgotPassword({ body: { email: 'nobody@nowhere.com' } } as any, res);

        expect(jsonPayload(res)).toEqual({ message: GENERIC });
        expect(tokens).toHaveLength(0);
        expect(emailLogs).toHaveLength(0);
    });

    it('invalid input: same response', async () => {
        const res = mockRes();
        await forgotPassword({ body: { email: 'not-an-email' } } as any, res);
        expect(jsonPayload(res)).toEqual({ message: GENERIC });
        expect(tokens).toHaveLength(0);
    });
});

// ─── Set / reset password ──────────────────────────────────────────────────

describe('GET /api/portal/set-password (validate)', () => {
    it('valid invite token: valid true + masked email', async () => {
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });

        const res = mockRes();
        await validateSetPasswordToken({ query: { token: issued.token } } as any, res);

        expect(jsonPayload(res)).toEqual({ valid: true, email: 'mi*@acme.com' });
    });

    it('invalid or consumed token: valid false', async () => {
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });
        await consumePortalToken(issued.token, 'invite');

        const res = mockRes();
        await validateSetPasswordToken({ query: { token: issued.token } } as any, res);
        expect(jsonPayload(res)).toEqual({ valid: false });

        const res2 = mockRes();
        await validateSetPasswordToken({ query: { token: 'garbage' } } as any, res2);
        expect(jsonPayload(res2)).toEqual({ valid: false });
    });
});

describe('POST /api/portal/set-password + /reset-password', () => {
    it('set-password: valid invite sets the hash and activates an invited member', async () => {
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });

        const res = mockRes();
        await setPassword({ body: { token: issued.token, password: 'StrongPass123' } } as any, res);

        expect(jsonPayload(res)).toEqual({ message: 'Password set successfully' });
        const member = members.find((m) => m.id === 'tm-1')!;
        expect(member.password).toBe('hashed:StrongPass123');
        expect(member.status).toBe('active');
        expect(tokens[0].usedAt).toBeInstanceOf(Date);
    });

    it('set-password: policy reject -> 400 and the token is NOT burned', async () => {
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });

        const res = mockRes();
        await setPassword({ body: { token: issued.token, password: 'weak' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonPayload(res).error).toContain('at least 8 characters');
        expect(tokens[0].usedAt).toBeNull();
        expect(members.find((m) => m.id === 'tm-1')!.password).toBeNull();
    });

    it('set-password: reused token -> 400 generic', async () => {
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });
        await consumePortalToken(issued.token, 'invite');

        const res = mockRes();
        await setPassword({ body: { token: issued.token, password: 'StrongPass123' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonPayload(res).error).toMatch(/Invalid or expired/);
    });

    it('set-password: disabled member -> 400, hash untouched', async () => {
        members[0].status = 'disabled';
        const issued = await issuePortalToken({ clientTeamMemberId: 'tm-1', purpose: 'invite' });

        const res = mockRes();
        await setPassword({ body: { token: issued.token, password: 'StrongPass123' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(members[0].password).toBeNull();
    });

    it('reset-password: valid token updates the main client password', async () => {
        const issued = await issuePortalToken({ clientId: 'client-1', purpose: 'reset' });

        const res = mockRes();
        await resetPassword({ body: { token: issued.token, password: 'NewStrong123' } } as any, res);

        expect(jsonPayload(res)).toEqual({ message: 'Password reset successfully' });
        expect(clients.find((c) => c.id === 'client-1')!.password).toBe('hashed:NewStrong123');
    });

    it('reset-password: expired token -> 400 generic, password untouched', async () => {
        const issued = await issuePortalToken({ clientId: 'client-1', purpose: 'reset' });
        tokens[0].expiresAt = new Date(Date.now() - 1000);

        const res = mockRes();
        await resetPassword({ body: { token: issued.token, password: 'NewStrong123' } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonPayload(res).error).toMatch(/Invalid or expired/);
        expect(clients.find((c) => c.id === 'client-1')!.password).toBe('hashed:AdminPass123');
    });

    it('reset-password: used token -> 400 generic', async () => {
        const issued = await issuePortalToken({ clientId: 'client-1', purpose: 'reset' });
        await consumePortalToken(issued.token, 'reset');

        const res = mockRes();
        await resetPassword({ body: { token: issued.token, password: 'NewStrong123' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('reset-password: invite token is not accepted (purpose mismatch)', async () => {
        const issued = await issuePortalToken({ clientId: 'client-1', purpose: 'invite' });

        const res = mockRes();
        await resetPassword({ body: { token: issued.token, password: 'NewStrong123' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(tokens[0].usedAt).toBeNull();
    });
});

// ─── Change password ──────────────────────────────────────────────────────

describe('PUT /api/portal/change-password', () => {
    const clientReq = (body: any) => ({
        portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'co-1' },
        body,
    });

    it('wrong current password -> 400, no update', async () => {
        const res = mockRes();
        await changePassword(clientReq({ currentPassword: 'wrong', newPassword: 'NewStrong123' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonPayload(res).error).toBe('Current password is incorrect');
        expect(prisma.client.update).not.toHaveBeenCalled();
    });

    it('weak new password -> 400 policy, no update', async () => {
        const res = mockRes();
        await changePassword(clientReq({ currentPassword: 'AdminPass123', newPassword: 'weak' }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.client.update).not.toHaveBeenCalled();
    });

    it('correct current password -> new hash stored', async () => {
        const res = mockRes();
        await changePassword(clientReq({ currentPassword: 'AdminPass123', newPassword: 'NewStrong123' }) as any, res);

        expect(jsonPayload(res)).toEqual({ message: 'Password updated successfully' });
        expect(prisma.client.update).toHaveBeenCalledWith({
            where: { id: 'client-1' },
            data: { password: 'hashed:NewStrong123' },
        });
        expect(clients.find((c) => c.id === 'client-1')!.password).toBe('hashed:NewStrong123');
    });

    it('member actor updates the member row', async () => {
        members[0].password = 'hashed:MemberPass1';
        members[0].status = 'active';

        const res = mockRes();
        await changePassword({
            portalActor: { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: 'co-1' },
            body: { currentPassword: 'MemberPass1', newPassword: 'NewStrong123' },
        } as any, res);

        expect(prisma.clientTeamMember.update).toHaveBeenCalledWith({
            where: { id: 'tm-1' },
            data: { password: 'hashed:NewStrong123' },
        });
    });
});

// ─── Emails: no plaintext passwords ────────────────────────────────────────

describe('portal emails carry links, never passwords', () => {
    it('sendPortalTeamInvite: set-password link, no temp password row', async () => {
        await sendPortalTeamInvite({
            to: 'mia@acme.com',
            name: 'Mia',
            clientName: 'Acme',
            setPasswordUrl: 'http://localhost:3000/portal/set-password?token=raw-invite-token',
            companyId: 'co-1',
            portalUrl: 'http://localhost:3000/portal/login',
        });

        const body = lastEmailBody();
        expect(body).toContain('/portal/set-password?token=raw-invite-token');
        expect(body).not.toContain('Temp Password');
        expect(body).not.toContain('temporaryPassword');
    });

    it('client create welcome email: set-password link, never the plaintext password', async () => {
        const res = mockRes();
        await createClient(
            {
                userId: 'u-1',
                user: { id: 'u-1', companyId: 'co-1' },
                body: {
                    name: 'New Client',
                    email: 'new@acme.com',
                    portalAccess: true,
                    password: 'SuperSecret123',
                },
            } as any,
            res,
        );

        expect(res.status).toHaveBeenCalledWith(201);
        expect(tokens).toHaveLength(1);
        expect(tokens[0]).toEqual(expect.objectContaining({ clientId: 'client-new', purpose: 'invite' }));

        const body = lastEmailBody();
        expect(body).toContain('/portal/set-password?token=');
        expect(body).not.toContain('SuperSecret123');
        expect(body).not.toContain('Password:');

        const raw = tokenFromEmail(body);
        expect(raw).toBeTruthy();
        expect(tokens[0].tokenHash).toBe(hashPortalToken(raw!));
    });
});
