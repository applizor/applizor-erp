import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { Request } from 'express';
import jwt from 'jsonwebtoken';
import { config } from '../config/env';
import { createRateLimitStore } from './rateLimitStore';

const isDev = process.env.NODE_ENV !== 'production';

// Shared Redis-backed counters when REDIS_URL is set (multi-instance safe);
// undefined keeps the default in-memory store (single instance / dev / tests).
const tenantStore = createRateLimitStore('rl:tenant:');
const apiStore = createRateLimitStore('rl:api:');
const publicCandidateStore = createRateLimitStore('rl:candidate:');
const publicHelpCenterStore = createRateLimitStore('rl:kb:');
const authStore = createRateLimitStore('rl:auth:');

/**
 * Extracts a per-tenant rate limit key from the Authorization header.
 * Key format: "tenant:<companyId>:user:<userId>"
 * Falls back to IP address if token is missing/invalid (e.g. public routes).
 *
 * Verified payload request par cache hota hai (`req.authPayload`) taaki
 * authenticate() wahi token dobara verify na kare (perf audit #6).
 */
export function tenantKeyGenerator(req: Request): string {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
        try {
            let decoded = (req as any).authPayload;
            if (!decoded) {
                const token = authHeader.slice(7);
                decoded = jwt.verify(token, config.JWT_SECRET) as any;
                (req as any).authPayload = decoded;
            }
            const companyId = decoded.companyId;
            const userId = decoded.id || decoded.userId || 'unknown';
            return companyId ? `tenant:${companyId}:user:${userId}` : `user:${userId}`;
        } catch {
            // Token invalid — fall through to IP
        }
    }
    // Fallback: IP-based key (for unauthenticated/public endpoints)
    return ipKeyGenerator(req.ip || 'unknown-ip');
}

/**
 * Per-tenant API rate limiter.
 * Each user gets their own bucket, isolated per company.
 * Production: 300 req / 15min per user. Dev: relaxed to 10,000.
 */
export const tenantApiLimiter = rateLimit({
    ...(tenantStore ? { store: tenantStore } : {}),
    windowMs: 15 * 60 * 1000, // 15 minutes
    max: isDev ? 10000 : 1000, // Increased from 300 to 1000
    keyGenerator: tenantKeyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'Rate limit exceeded. Please wait before making more requests.'
    },
    skip: (req) => {
        // Skip rate limiting for health checks
        return req.path === '/health';
    }
});

/**
 * IP-based general API limiter — kept for unauthenticated/public routes.
 * Production: 500 req / 15min per IP. Dev: relaxed.
 */
export const apiLimiter = rateLimit({
    ...(apiStore ? { store: apiStore } : {}),
    windowMs: 15 * 60 * 1000,
    max: isDev ? 10000 : 500,
    keyGenerator: tenantKeyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'Too many requests, please try again later.'
    }
});

/**
 * Strict IP-based limiter for the public candidate application endpoint.
 * 10 applications / 10 min per IP, in-memory. Har environment me strict (spam surface).
 */
export const publicCandidateLimiter = rateLimit({
    ...(publicCandidateStore ? { store: publicCandidateStore } : {}),
    windowMs: 10 * 60 * 1000,
    max: 10,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'Too many applications from this IP. Please try again later.'
    }
});

/**
 * Public help center (KB) limiter - D6-B10, spec §8.5: 60 req/min per IP.
 * IP-based (default key generator), public surface par har environment me same.
 */
export const publicHelpCenterLimiter = rateLimit({
    ...(publicHelpCenterStore ? { store: publicHelpCenterStore } : {}),
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'Too many requests, please try again later.'
    }
});

/**
 * Strict IP-based limiter for authentication endpoints.
 * Production: 30 attempts / 15min per IP.
 */
export const authLimiter = rateLimit({
    ...(authStore ? { store: authStore } : {}),
    windowMs: 15 * 60 * 1000,
    max: isDev ? 10000 : 30,
    keyGenerator: tenantKeyGenerator,
    standardHeaders: true,
    legacyHeaders: false,
    message: {
        success: false,
        error: 'Too many login attempts, please try again later.'
    }
});
