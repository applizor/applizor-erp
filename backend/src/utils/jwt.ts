import jwt from 'jsonwebtoken';
import crypto from 'crypto';

/**
 * JWT secret sirf environment se aata hai — koi fallback/default nahi.
 * Missing secret par clear error (config/env.ts bhi JWT_SECRET ko required rakhta hai).
 */
const secret = process.env.JWT_SECRET;
if (!secret) {
  throw new Error(
    'JWT_SECRET is required but missing. Set it in backend/.env (or .env.development/.env.production). ' +
    'Generate one with: openssl rand -hex 48',
  );
}

export const JWT_SECRET = secret;
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

/** Token actor type. Claim-less (legacy) tokens resolve by id lookup in middleware. */
export type TokenType = 'staff' | 'client' | 'client_member';

export interface TokenPayload {
  userId: string;
  type?: TokenType;
  pwd?: string;
}

/**
 * Short fingerprint of a password hash. Token me `pwd` claim ke roop me jata hai:
 * password badalne par fingerprint badal jata hai aur purana token reject ho jata hai.
 * (Hash ka pehla hissa hi kaafi hai — token me poora hash kabhi nahi jata.)
 */
export const passwordFingerprint = (passwordHash: string | null | undefined): string | undefined => {
  if (!passwordHash) return undefined;
  return crypto.createHash('sha256').update(`${passwordHash}${JWT_SECRET}`).digest('hex').slice(0, 8);
};

/**
 * JWT banata hai: `{ userId, type?, pwd? }`.
 * - `type` optional hai taaki purane (claim-less) tokens bhi valid rahein.
 * - `pwdVersion` password fingerprint hai (password change par token revoke).
 */
export const generateToken = (
  userId: string,
  type?: TokenType,
  pwdVersion?: string,
): string => {
  const payload: Record<string, any> = { userId };
  if (type) payload.type = type;
  if (pwdVersion) payload.pwd = pwdVersion;
  return jwt.sign(payload, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
  } as jwt.SignOptions);
};

export const verifyToken = (token: string): TokenPayload => {
  return jwt.verify(token, JWT_SECRET) as TokenPayload;
};
