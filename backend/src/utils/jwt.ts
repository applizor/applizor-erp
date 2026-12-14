import jwt from 'jsonwebtoken';
import crypto from 'crypto';

export const JWT_SECRET = process.env.JWT_SECRET || 'your-super-secret-jwt-key-change-in-production';
const JWT_EXPIRES_IN = process.env.JWT_EXPIRES_IN || '7d';

/**
 * Short fingerprint of a password hash. Token me `pwd` claim ke roop me jata hai:
 * password badalne par fingerprint badal jata hai aur purana token reject ho jata hai.
 * (Hash ka pehla hissa hi kaafi hai — token me poora hash kabhi nahi jata.)
 */
export const passwordFingerprint = (passwordHash: string | null | undefined): string | undefined => {
  if (!passwordHash) return undefined;
  return crypto.createHash('sha256').update(`${passwordHash}${JWT_SECRET}`).digest('hex').slice(0, 8);
};

export const generateToken = (userId: string, pwdVersion?: string): string => {
  const payload: Record<string, any> = { userId };
  if (pwdVersion) payload.pwd = pwdVersion;
  return jwt.sign(payload, JWT_SECRET, {
    expiresIn: JWT_EXPIRES_IN,
  } as jwt.SignOptions);
};

export const verifyToken = (token: string): { userId: string } => {
  return jwt.verify(token, JWT_SECRET) as { userId: string };
};
