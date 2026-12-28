import { Server as SocketIOServer } from 'socket.io';
import { Server as HttpServer } from 'http';
import prisma from './prisma/client';
import { passwordFingerprint, TokenPayload, verifyToken } from './utils/jwt';

let io: SocketIOServer;

type Ack = (response?: any) => void;

/** Minimal socket surface jo room/auth helpers ko chahiye (tests me fake socket). */
type SocketLike = {
    handshake: any;
    data: any;
    join: (room: string) => void;
};

/**
 * Authenticated socket actor. Handshake auth ke baad `socket.data` me yahi
 * shape rehti hai; room joins isi par authorize hote hain.
 */
export type SocketActor =
    | { actorType: 'staff'; userId: string; companyId: string | null }
    | { actorType: 'client'; clientId: string; companyId: string }
    | { actorType: 'client_member'; memberId: string; clientId: string; companyId: string };

/** Token `handshake.auth.token` ya `Authorization: Bearer <token>` header se. */
export const extractHandshakeToken = (handshake: any): string | null => {
    const authToken = handshake?.auth?.token;
    if (typeof authToken === 'string' && authToken.trim()) {
        return authToken.trim();
    }

    const header = handshake?.headers?.authorization;
    if (typeof header === 'string' && header.trim()) {
        const value = header.trim();
        return value.startsWith('Bearer ') ? value.slice('Bearer '.length).trim() : value;
    }

    return null;
};

/**
 * Token payload ko actor me resolve karta hai.
 * - `type` claim ho to wahi actor (staff/client/client_member).
 * - Legacy claim-less token: pehle User, phir Client, phir ClientTeamMember.
 * Koi match na mile / inactive ho to null.
 */
export const resolveSocketActor = async (payload: TokenPayload): Promise<SocketActor | null> => {
    if (!payload?.userId) return null;

    const resolveStaff = async (): Promise<SocketActor | null> => {
        const user = await prisma.user.findUnique({
            where: { id: payload.userId },
            select: { id: true, isActive: true, companyId: true, password: true },
        });
        if (!user || !user.isActive) return null;
        // Password change par purana socket token bhi revoke (HTTP auth jaisa).
        if (payload.pwd && payload.pwd !== passwordFingerprint(user.password)) return null;
        return { actorType: 'staff', userId: user.id, companyId: user.companyId };
    };

    const resolveClient = async (): Promise<SocketActor | null> => {
        const client = await prisma.client.findFirst({
            where: { id: payload.userId, status: 'active', portalAccess: true },
            select: { id: true, companyId: true, password: true, company: { select: { isActive: true } } },
        });
        if (!client || client.company?.isActive === false) return null;
        if (payload.pwd && client.password && payload.pwd !== passwordFingerprint(client.password)) return null;
        return { actorType: 'client', clientId: client.id, companyId: client.companyId };
    };

    const resolveMember = async (): Promise<SocketActor | null> => {
        const member = await prisma.clientTeamMember.findFirst({
            where: { id: payload.userId, status: 'active' },
            include: { client: { select: { id: true, status: true, portalAccess: true, company: { select: { isActive: true } } } } },
        });
        if (!member) return null;
        // Parent client revoke/inactive or suspended company blocks member socket.
        if (member.client.status !== 'active' || !member.client.portalAccess || member.client.company?.isActive === false) return null;
        if (payload.pwd && member.password && payload.pwd !== passwordFingerprint(member.password)) return null;
        return {
            actorType: 'client_member',
            memberId: member.id,
            clientId: member.client?.id ?? member.clientId,
            companyId: member.companyId,
        };
    };

    if (payload.type === 'staff') return resolveStaff();
    if (payload.type === 'client') return resolveClient();
    if (payload.type === 'client_member') return resolveMember();

    return (await resolveStaff()) || (await resolveClient()) || (await resolveMember());
};

/** Socket.io handshake middleware: bina valid actor ke connection reject. */
export const authenticateSocket = async (socket: SocketLike, next: (err?: Error) => void) => {
    const token = extractHandshakeToken(socket.handshake);
    if (!token) {
        return next(new Error('Authentication required'));
    }

    let payload: TokenPayload;
    try {
        payload = verifyToken(token);
    } catch {
        return next(new Error('Invalid token'));
    }

    try {
        const actor = await resolveSocketActor(payload);
        if (!actor) {
            return next(new Error('Invalid token'));
        }
        (socket as any).data = { ...((socket as any).data || {}), ...actor };
        next();
    } catch (error) {
        console.error('Socket authentication error:', error);
        return next(new Error('Authentication failed'));
    }
};

/**
 * Company room sirf staff ke liye: yahan internal COMMENT_ADDED aur saare
 * project events broadcast hote hain, portal client/member ko ye nahi milna
 * chahiye (wo apne authorized project rooms hi join karte hain).
 */
export const handleJoinCompany = (socket: SocketLike, companyId: string, ack?: Ack): boolean => {
    const actor = (socket as any).data as SocketActor | undefined;
    if (actor?.actorType !== 'staff' || !actor.companyId || !companyId || companyId !== actor.companyId) {
        ack?.({ error: 'Not allowed' });
        return false;
    }
    socket.join(`company:${companyId}`);
    return true;
};

/**
 * Project room sirf tab jab project usi company ka ho aur:
 * - staff: company match kaafi hai
 * - client: project.clientId === actor.clientId
 * - member: ProjectClientMember membership ho
 */
export const handleJoinProject = async (socket: SocketLike, projectId: string, ack?: Ack): Promise<boolean> => {
    const actor = (socket as any).data as SocketActor | undefined;
    if (!projectId || !actor?.companyId) {
        ack?.({ error: 'Not allowed' });
        return false;
    }

    const where: any = { id: projectId, companyId: actor.companyId };
    if (actor.actorType === 'client') {
        where.clientId = actor.clientId;
    } else if (actor.actorType === 'client_member') {
        where.clientMembers = { some: { clientTeamMemberId: actor.memberId } };
    }

    const project = await prisma.project.findFirst({ where, select: { id: true } });
    if (!project) {
        ack?.({ error: 'Not allowed' });
        return false;
    }

    // Isolate staff and portal clients so internal tasks/notes/staff changes never leak to portal.
    if (actor.actorType === 'staff') {
        socket.join(`project:${projectId}`);
    } else {
        socket.join(`project-portal:${projectId}`);
    }
    return true;
};

/** User room sirf apna: staff userId, client clientId, member memberId. */
export const handleJoinUser = (socket: SocketLike, userId: string, ack?: Ack): boolean => {
    const actor = (socket as any).data as SocketActor | undefined;
    const ownId =
        actor?.actorType === 'staff'
            ? actor.userId
            : actor?.actorType === 'client'
                ? actor.clientId
                : actor?.actorType === 'client_member'
                    ? actor.memberId
                    : undefined;

    if (!userId || !ownId || userId !== ownId) {
        ack?.({ error: 'Not allowed' });
        return false;
    }
    socket.join(`user:${userId}`);
    return true;
};

/**
 * `client:{id}` room (main portal client ke in-app notifications).
 * Self-only: sirf client actor apne hi clientId ka room join kar sakta hai.
 */
export const handleJoinClient = (socket: SocketLike, clientId: string, ack?: Ack): boolean => {
    const actor = (socket as any).data as SocketActor | undefined;
    if (!clientId || actor?.actorType !== 'client' || actor.clientId !== clientId) {
        ack?.({ error: 'Not allowed' });
        return false;
    }
    socket.join(`client:${clientId}`);
    return true;
};

/**
 * `client_member:{id}` room (portal team member ke in-app notifications).
 * Self-only: member sirf apna room join kar sakta hai, dusre member ka nahi.
 */
export const handleJoinClientMember = (socket: SocketLike, memberId: string, ack?: Ack): boolean => {
    const actor = (socket as any).data as SocketActor | undefined;
    if (!memberId || actor?.actorType !== 'client_member' || actor.memberId !== memberId) {
        ack?.({ error: 'Not allowed' });
        return false;
    }
    socket.join(`client_member:${memberId}`);
    return true;
};

export const initSocket = (server: HttpServer) => {
    io = new SocketIOServer(server, {
        cors: {
            origin: function (origin, callback) {
                const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').trim().replace(/\/$/, '');
                const allowedOrigins = [
                    frontendUrl,
                    'http://localhost:3000',
                    'http://localhost:3001',
                    'https://iam.applizor.com',
                    'https://applizor.com'
                ];

                const isApplizorDomain = origin && (origin.endsWith('.applizor.com') || origin === 'https://applizor.com');
                const isAllowedLocalhost = origin && (origin.includes('localhost:3000') || origin.includes('localhost:3001'));
                const isDevTunnel = origin && origin.endsWith('.devtunnels.ms');
                const isLocalIP = origin && /^http:\/\/(\d{1,3}\.){3}\d{1,3}(:\d+)?$/.test(origin);

                const isProduction = process.env.NODE_ENV === 'production';
                if (!origin || allowedOrigins.indexOf(origin) !== -1 || isApplizorDomain || isAllowedLocalhost || isDevTunnel || isLocalIP) {
                    callback(null, true);
                } else if (isProduction) {
                    console.warn(`Socket blocked by CORS: ${origin}`);
                    callback(new Error('Not allowed by CORS'));
                } else {
                    console.warn(`Socket blocked by CORS: ${origin}`);
                    callback(null, true);
                }
            },
            methods: ["GET", "POST"],
            credentials: true
        }
    });

    // Har connection se pehle JWT handshake auth.
    io.use(authenticateSocket);

    io.on('connection', (socket) => {
        console.log('User connected:', socket.id);

        socket.on('join-company', (companyId: string, ack?: Ack) => {
            handleJoinCompany(socket, companyId, ack);
        });

        socket.on('join-project', (projectId: string, ack?: Ack) => {
            handleJoinProject(socket, projectId, ack).catch((error) => {
                console.error('join-project error:', error);
                ack?.({ error: 'Not allowed' });
            });
        });

        socket.on('join-user', (userId: string, ack?: Ack) => {
            handleJoinUser(socket, userId, ack);
        });

        socket.on('join-client', (clientId: string, ack?: Ack) => {
            handleJoinClient(socket, clientId, ack);
        });

        socket.on('join-client-member', (memberId: string, ack?: Ack) => {
            handleJoinClientMember(socket, memberId, ack);
        });

        socket.on('disconnect', () => {
            console.log('User disconnected:', socket.id);
        });
    });

    return io;
};

export const getIO = () => {
    if (!io) {
        throw new Error('Socket.io not initialized!');
    }
    return io;
};

// Helper function to emit events
export const emitToCompany = (companyId: string, event: string, data: any) => {
    if (io) {
        io.to(`company:${companyId}`).emit(event, data);
    }
};

export const emitToProject = (projectId: string, event: string, data: any) => {
    if (io) {
        io.to(`project:${projectId}`).emit(event, data);
    }
};
