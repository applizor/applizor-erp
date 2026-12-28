import prisma from '@/prisma/client';
import { generateToken, passwordFingerprint } from '@/utils/jwt';
import {
    authenticateSocket,
    handleJoinCompany,
    handleJoinProject,
    handleJoinUser,
} from '@/socket';

// PM-2: socket handshake auth + room join authorization.
// Prisma mocked; helpers are called with a fake socket (handshake/data/join) so
// the real auth/room logic is exercised without a live socket.io server.
jest.mock('@/prisma/client', () => ({
    user: { findUnique: jest.fn() },
    client: { findFirst: jest.fn() },
    clientTeamMember: { findFirst: jest.fn() },
    project: { findFirst: jest.fn() },
}));

const makeSocket = (handshake: any = {}) => ({
    handshake,
    data: {} as any,
    join: jest.fn(),
});

const runAuth = async (socket: any) => {
    const next = jest.fn();
    await authenticateSocket(socket, next);
    return next;
};

const STAFF_TOKEN = () => generateToken('u1', 'staff');
const CLIENT_TOKEN = (pwd?: string) => generateToken('c1', 'client', pwd);
const MEMBER_TOKEN = (pwd?: string) => generateToken('m1', 'client_member', pwd);

const activeMemberRow = (overrides: any = {}) => ({
    id: 'm1',
    status: 'active',
    clientId: 'c1',
    companyId: 'co-1',
    password: null,
    client: { id: 'c1', status: 'active', portalAccess: true },
    ...overrides,
});

beforeEach(() => {
    jest.clearAllMocks();
});

describe('socket handshake authentication', () => {
    it('rejects a handshake without a token', async () => {
        const socket = makeSocket({ auth: {}, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Authentication required' }));
        expect(socket.data.actorType).toBeUndefined();
    });

    it('rejects an invalid token', async () => {
        const socket = makeSocket({ auth: { token: 'not-a-jwt' }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }));
        expect(socket.data.actorType).toBeUndefined();
    });

    it('rejects a token whose actor no longer exists or is inactive', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: false, companyId: 'co-1' });

        const socket = makeSocket({ auth: { token: STAFF_TOKEN() }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }));
    });

    it('accepts a staff token and allows only its own company room', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1' });

        const socket = makeSocket({ auth: { token: STAFF_TOKEN() }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith();
        expect(socket.data).toMatchObject({ actorType: 'staff', userId: 'u1', companyId: 'co-1' });

        handleJoinCompany(socket, 'co-1');
        handleJoinCompany(socket, 'co-2');

        expect(socket.join).toHaveBeenCalledWith('company:co-1');
        expect(socket.join).not.toHaveBeenCalledWith('company:co-2');
    });

    it('accepts a bearer token from the authorization header', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1' });

        const socket = makeSocket({ auth: {}, headers: { authorization: `Bearer ${STAFF_TOKEN()}` } });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith();
        expect(socket.data).toMatchObject({ actorType: 'staff', userId: 'u1' });
    });

    it('staff can join only its own user room', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1' });

        const socket = makeSocket({ auth: { token: STAFF_TOKEN() }, headers: {} });
        await runAuth(socket);

        handleJoinUser(socket, 'u1');
        handleJoinUser(socket, 'u2');

        expect(socket.join).toHaveBeenCalledWith('user:u1');
        expect(socket.join).not.toHaveBeenCalledWith('user:u2');
    });
});

describe('socket room joins', () => {
    it('member can join only accessible project rooms', async () => {
        (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(activeMemberRow());
        (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const where = args?.where ?? {};
            const isMemberProject =
                where.id === 'p-ok' &&
                where.companyId === 'co-1' &&
                where.clientMembers?.some?.clientTeamMemberId === 'm1';
            return isMemberProject ? { id: 'p-ok' } : null;
        });

        const socket = makeSocket({ auth: { token: MEMBER_TOKEN() }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith();
        expect(socket.data).toMatchObject({
            actorType: 'client_member',
            memberId: 'm1',
            clientId: 'c1',
            companyId: 'co-1',
        });

        await handleJoinProject(socket, 'p-ok');
        await handleJoinProject(socket, 'p-other');

        expect(socket.join).toHaveBeenCalledWith('project-portal:p-ok');
        expect(socket.join).not.toHaveBeenCalledWith('project:p-ok');
        expect(socket.join).not.toHaveBeenCalledWith('project-portal:p-other');
        expect(socket.join).not.toHaveBeenCalledWith('project:p-other');
    });

    it('member can join only its own user room', async () => {
        (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(activeMemberRow());

        const socket = makeSocket({ auth: { token: MEMBER_TOKEN() }, headers: {} });
        await runAuth(socket);

        handleJoinUser(socket, 'm1');
        handleJoinUser(socket, 'm2');

        expect(socket.join).toHaveBeenCalledWith('user:m1');
        expect(socket.join).not.toHaveBeenCalledWith('user:m2');
    });

    it('staff project join is scoped by company', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1' });
        (prisma.project.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            const where = args?.where ?? {};
            return where.id === 'p-own' && where.companyId === 'co-1' ? { id: 'p-own' } : null;
        });

        const socket = makeSocket({ auth: { token: STAFF_TOKEN() }, headers: {} });
        await runAuth(socket);

        await handleJoinProject(socket, 'p-own');
        await handleJoinProject(socket, 'p-foreign');

        expect(socket.join).toHaveBeenCalledWith('project:p-own');
        expect(socket.join).not.toHaveBeenCalledWith('project:p-foreign');
    });
});

describe('company room is staff-only', () => {
    it('staff can join its own company room', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1', password: 'hash-1' });

        const socket = makeSocket({ auth: { token: STAFF_TOKEN() }, headers: {} });
        await runAuth(socket);

        handleJoinCompany(socket, 'co-1');

        expect(socket.join).toHaveBeenCalledWith('company:co-1');
    });

    it('client actor cannot join the company room even with its own companyId', async () => {
        (prisma.client.findFirst as jest.Mock).mockResolvedValue({ id: 'c1', companyId: 'co-1', password: null });

        const socket = makeSocket({ auth: { token: CLIENT_TOKEN() }, headers: {} });
        const next = await runAuth(socket);
        expect(next).toHaveBeenCalledWith();

        handleJoinCompany(socket, 'co-1');

        expect(socket.join).not.toHaveBeenCalled();
    });

    it('client member actor cannot join the company room even with its own companyId', async () => {
        (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(activeMemberRow());

        const socket = makeSocket({ auth: { token: MEMBER_TOKEN() }, headers: {} });
        const next = await runAuth(socket);
        expect(next).toHaveBeenCalledWith();

        handleJoinCompany(socket, 'co-1');

        expect(socket.join).not.toHaveBeenCalled();
    });
});

describe('socket handshake password fingerprint', () => {
    it('accepts a staff token whose pwd claim matches', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1', password: 'hash-1' });

        const socket = makeSocket({ auth: { token: generateToken('u1', 'staff', passwordFingerprint('hash-1')) }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith();
        expect(socket.data).toMatchObject({ actorType: 'staff', userId: 'u1' });
    });

    it('rejects a staff token whose pwd claim is stale', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1', password: 'hash-1' });

        const socket = makeSocket({ auth: { token: generateToken('u1', 'staff', passwordFingerprint('old-hash')) }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }));
        expect(socket.data.actorType).toBeUndefined();
    });

    it('rejects a client token whose pwd claim is stale', async () => {
        (prisma.client.findFirst as jest.Mock).mockResolvedValue({ id: 'c1', companyId: 'co-1', password: 'client-hash' });

        const socket = makeSocket({ auth: { token: CLIENT_TOKEN(passwordFingerprint('old-hash')) }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }));
    });

    it('rejects a member token whose pwd claim is stale', async () => {
        (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(activeMemberRow({ password: 'member-hash' }));

        const socket = makeSocket({ auth: { token: MEMBER_TOKEN(passwordFingerprint('old-hash')) }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }));
    });

    it('legacy token without a pwd claim still passes', async () => {
        (prisma.user.findUnique as jest.Mock).mockResolvedValue({ id: 'u1', isActive: true, companyId: 'co-1', password: 'hash-1' });

        const socket = makeSocket({ auth: { token: generateToken('u1') }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith();
        expect(socket.data).toMatchObject({ actorType: 'staff', userId: 'u1' });
    });
});

describe('member parent client access', () => {
    it('rejects a member when the parent client portal access is revoked', async () => {
        (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(
            activeMemberRow({ client: { id: 'c1', status: 'active', portalAccess: false } }),
        );

        const socket = makeSocket({ auth: { token: MEMBER_TOKEN() }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }));
        expect(socket.data.actorType).toBeUndefined();
    });

    it('rejects a member when the parent client is inactive', async () => {
        (prisma.clientTeamMember.findFirst as jest.Mock).mockResolvedValue(
            activeMemberRow({ client: { id: 'c1', status: 'inactive', portalAccess: true } }),
        );

        const socket = makeSocket({ auth: { token: MEMBER_TOKEN() }, headers: {} });
        const next = await runAuth(socket);

        expect(next).toHaveBeenCalledWith(expect.objectContaining({ message: 'Invalid token' }));
    });
});
