/**
 * API Workspace execution routes.
 *
 * Two surfaces, same controller:
 * 1. `POST /api/api-workspace/execute`     — staff (`authenticate`, `requireModule('projects')`).
 * 2. `POST .../execute` (portal router)    — client portal (`authenticateClient`),
 *    mounted at `/api/portal/projects/:id/api`.
 *
 * Rate limiter uses Redis when `REDIS_URL` is configured (`createRateLimitStore`),
 * degrading gracefully to in-memory otherwise.
 */

import { Request, Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import prisma from '../prisma/client';
import { authenticate } from '../middleware/auth';
import { authenticateClient } from '../middleware/client.auth';
import { requireModule } from '../middleware/enforcePlanLimit';
import { createRateLimitStore } from '../middleware/rateLimitStore';
import { getApiWorkspaceSettings } from '../services/api-access.service';
import { clearRequestHistory, executeRequest } from '../controllers/api-execution.controller';

const DEFAULT_EXEC_RATE_LIMIT = 60;
const RATE_LIMIT_CACHE_TTL_MS = 30_000;
const RATE_LIMIT_CACHE_MAX = 1_000;
const projectRateLimitCache = new Map<string, { limit: number; expiresAt: number }>();

function projectIdHintFromRequest(req: Request): string | null {
    const params = (req.params ?? {}) as Record<string, string | undefined>;
    const rawParam = params.id ?? params.projectId;
    if (typeof rawParam === 'string' && rawParam.trim()) return rawParam.trim();
    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
    if (typeof body?.projectId === 'string' && body.projectId.trim()) return body.projectId.trim();
    return null;
}

async function resolveProjectIdForRateLimit(req: Request): Promise<string | null> {
    const direct = projectIdHintFromRequest(req);
    if (direct) return direct;

    const body = req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : null;
    if (typeof body?.requestId === 'string' && body.requestId.trim()) {
        const saved = await prisma.apiRequest?.findFirst?.({
            where: { id: body.requestId.trim() },
            select: { collectionId: true },
        });
        if (saved?.collectionId) {
            const col = await prisma.apiCollection?.findFirst?.({
                where: { id: saved.collectionId },
                select: { projectId: true },
            });
            return col?.projectId ?? null;
        }
    }
    return null;
}

async function getProjectExecutionRateLimit(req: Request): Promise<number> {
    try {
        const projectId = await resolveProjectIdForRateLimit(req);
        if (!projectId) return DEFAULT_EXEC_RATE_LIMIT;

        const now = Date.now();
        const cached = projectRateLimitCache.get(projectId);
        if (cached && cached.expiresAt > now) return cached.limit;

        const settings = await getApiWorkspaceSettings(projectId);
        const rawLimit = settings?.executionRateLimitPerMin;
        const limit =
            typeof rawLimit === 'number' && Number.isFinite(rawLimit) && rawLimit > 0
                ? Math.min(600, Math.max(1, Math.round(rawLimit)))
                : DEFAULT_EXEC_RATE_LIMIT;

        if (projectRateLimitCache.size >= RATE_LIMIT_CACHE_MAX) {
            projectRateLimitCache.clear();
        }
        projectRateLimitCache.set(projectId, { limit, expiresAt: now + RATE_LIMIT_CACHE_TTL_MS });
        return limit;
    } catch {
        return DEFAULT_EXEC_RATE_LIMIT;
    }
}

export const apiExecutionLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: getProjectExecutionRateLimit,
    standardHeaders: true,
    legacyHeaders: false,
    store: createRateLimitStore('rl:api-exec:'),
    keyGenerator: (req: Request): string => {
        const projectId = projectIdHintFromRequest(req);
        const scopeSuffix = projectId ? `:proj:${projectId}` : '';
        const portalActor = (req as any).portalActor;
        if (portalActor) {
            return `api-exec:${portalActor.actorType}:${portalActor.memberId ?? portalActor.clientId}${scopeSuffix}`;
        }
        const userId = (req as any).userId ?? (req as any).user?.id;
        if (userId) return `api-exec:user:${userId}${scopeSuffix}`;
        return `api-exec:ip:${ipKeyGenerator(req.ip || 'unknown-ip')}${scopeSuffix}`;
    },
    message: { error: 'Too many API executions, please try again later.' },
});

const router = Router();
router.post('/execute', authenticate, requireModule('projects'), apiExecutionLimiter, executeRequest);
router.delete('/history', authenticate, requireModule('projects'), clearRequestHistory);

/**
 * Portal surface. `mergeParams: true` so `req.params.id` is available when
 * mounted at `/api/portal/projects/:id/api` and enforced for cross-project checks.
 */
export const portalApiExecutionRouter = Router({ mergeParams: true });
portalApiExecutionRouter.post('/execute', authenticateClient, apiExecutionLimiter, executeRequest);
portalApiExecutionRouter.delete('/history', authenticateClient, clearRequestHistory);

export default router;
