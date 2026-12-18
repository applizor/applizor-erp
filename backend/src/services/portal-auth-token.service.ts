import crypto from 'crypto';
import prisma from '../prisma/client';

/**
 * Portal identity lifecycle tokens (C1).
 *
 * Client/ClientTeamMember ke liye invite (first-time set password) aur reset
 * (forgot password) links. Rules:
 *  - Raw token sirf ek baar caller ko milta hai; DB me sirf sha256 hash.
 *  - Purpose ke hisaab se TTL: invite 24h, reset 1h.
 *  - Naya token issue hone par usi actor ke purane unused same-purpose tokens
 *    invalidate (usedAt mark) ho jate hain.
 *  - Consume atomic hai (conditional updateMany) -> retries/double-click par
 *    bhi ek hi baar chalta hai.
 */

export const PORTAL_TOKEN_PURPOSES = ['invite', 'reset'] as const;
export type PortalTokenPurpose = (typeof PORTAL_TOKEN_PURPOSES)[number];

export const PURPOSE_TTL_MS: Record<PortalTokenPurpose, number> = {
    invite: 24 * 60 * 60 * 1000,
    reset: 60 * 60 * 1000,
};

export interface IssuePortalTokenInput {
    clientId?: string | null;
    clientTeamMemberId?: string | null;
    purpose: PortalTokenPurpose;
    createdById?: string | null;
}

export interface IssuedPortalToken {
    token: string;
    expiresAt: Date;
}

export interface ConsumedPortalToken {
    tokenId: string;
    clientId: string | null;
    clientTeamMemberId: string | null;
}

export interface ValidatedPortalToken {
    tokenId: string;
    clientId: string | null;
    clientTeamMemberId: string | null;
    email: string | null;
    memberStatus: string | null;
}

export const isPortalTokenPurpose = (value: unknown): value is PortalTokenPurpose =>
    typeof value === 'string' && (PORTAL_TOKEN_PURPOSES as readonly string[]).includes(value);

export const hashPortalToken = (rawToken: string): string =>
    crypto.createHash('sha256').update(rawToken).digest('hex');

const isUsableRawToken = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 512;

/**
 * Naya token issue karta hai. Exactly one actor (clientId ya clientTeamMemberId)
 * required hai. Returned `token` plaintext hai - caller ko email/URL me bhejna
 * hai; DB me sirf hash jata hai.
 */
export const issuePortalToken = async (input: IssuePortalTokenInput): Promise<IssuedPortalToken> => {
    const { clientId, clientTeamMemberId, purpose, createdById } = input;

    if (!isPortalTokenPurpose(purpose)) {
        throw new Error(`Invalid portal token purpose: ${String(purpose)}`);
    }
    const hasClient = Boolean(clientId);
    const hasMember = Boolean(clientTeamMemberId);
    if (hasClient === hasMember) {
        throw new Error('Exactly one of clientId or clientTeamMemberId is required');
    }

    const rawToken = crypto.randomBytes(32).toString('hex');
    const tokenHash = hashPortalToken(rawToken);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + PURPOSE_TTL_MS[purpose]);
    const actorWhere = clientId ? { clientId } : { clientTeamMemberId };

    await prisma.$transaction([
        // Purane unused same-purpose tokens invalidate (usedAt set).
        prisma.portalAuthToken.updateMany({
            where: { ...actorWhere, purpose, usedAt: null },
            data: { usedAt: now },
        }),
        prisma.portalAuthToken.create({
            data: {
                clientId: clientId || null,
                clientTeamMemberId: clientTeamMemberId || null,
                tokenHash,
                purpose,
                expiresAt,
                createdById: createdById || null,
            },
        }),
    ]);

    return { token: rawToken, expiresAt };
};

/**
 * Read-only validation (GET set-password page ke liye): koi mutation nahi.
 * Valid ho to actor info (masked email ke liye email) return karta hai.
 */
export const validatePortalToken = async (
    rawToken: unknown,
    purpose: PortalTokenPurpose,
): Promise<ValidatedPortalToken | null> => {
    if (!isUsableRawToken(rawToken) || !isPortalTokenPurpose(purpose)) return null;

    const row = await prisma.portalAuthToken.findFirst({
        where: {
            tokenHash: hashPortalToken(rawToken),
            purpose,
            usedAt: null,
            expiresAt: { gt: new Date() },
        },
        include: {
            client: { select: { id: true, email: true } },
            clientTeamMember: { select: { id: true, email: true, status: true } },
        },
    });

    if (!row) return null;

    return {
        tokenId: row.id,
        clientId: row.clientId ?? null,
        clientTeamMemberId: row.clientTeamMemberId ?? null,
        email: row.client?.email ?? row.clientTeamMember?.email ?? null,
        memberStatus: row.clientTeamMember?.status ?? null,
    };
};

/**
 * Token ko single-use consume karta hai (expired/used/invalid -> null).
 * Atomic claim: conditional updateMany jeeta to hi actor milta hai.
 */
export const consumePortalToken = async (
    rawToken: unknown,
    purpose: PortalTokenPurpose,
): Promise<ConsumedPortalToken | null> => {
    if (!isUsableRawToken(rawToken) || !isPortalTokenPurpose(purpose)) return null;

    const now = new Date();
    const tokenHash = hashPortalToken(rawToken);

    const token = await prisma.portalAuthToken.findFirst({
        where: { tokenHash, purpose, usedAt: null, expiresAt: { gt: now } },
        select: { id: true, clientId: true, clientTeamMemberId: true },
    });
    if (!token) return null;

    const claimed = await prisma.portalAuthToken.updateMany({
        where: { id: token.id, usedAt: null, expiresAt: { gt: now } },
        data: { usedAt: now },
    });
    if (!claimed || claimed.count === 0) return null;

    return {
        tokenId: token.id,
        clientId: token.clientId ?? null,
        clientTeamMemberId: token.clientTeamMemberId ?? null,
    };
};
