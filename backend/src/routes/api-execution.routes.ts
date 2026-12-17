/**
 * API Workspace execution routes (Phase A4).
 *
 * Do surfaces, same controller:
 * 1. `POST /api/api-workspace/execute`  — staff (`authenticate`).
 * 2. `POST .../execute` (portal router)  — client portal (`authenticateClient`),
 *    server.ts / portal.routes.ts me mount hoga.
 *
 * Rate limit yahan inline hai (60 executions / minute per actor) taaki shared
 * rateLimiter.ts ko chhedna na pade. Key actor-based hai (staff user ya portal
 * member), IP fallback sirf unauthenticated edge ke liye.
 */

import { Request, Router } from 'express';
import rateLimit, { ipKeyGenerator } from 'express-rate-limit';
import { authenticate } from '../middleware/auth';
import { authenticateClient } from '../middleware/client.auth';
import { executeRequest } from '../controllers/api-execution.controller';

export const apiExecutionLimiter = rateLimit({
    windowMs: 60 * 1000,
    max: 60,
    standardHeaders: true,
    legacyHeaders: false,
    keyGenerator: (req: Request): string => {
        const portalActor = (req as any).portalActor;
        if (portalActor) {
            return `api-exec:${portalActor.actorType}:${portalActor.memberId ?? portalActor.clientId}`;
        }
        const userId = (req as any).userId ?? (req as any).user?.id;
        if (userId) return `api-exec:user:${userId}`;
        return `api-exec:ip:${ipKeyGenerator(req.ip || 'unknown-ip')}`;
    },
    message: { error: 'Too many API executions, please try again later.' },
});

const router = Router();
router.post('/execute', authenticate, apiExecutionLimiter, executeRequest);

/**
 * Portal surface. `mergeParams: true` taaki `/projects/:id/api/execute` par
 * mount hone par projectId path se bhi mil sake.
 */
export const portalApiExecutionRouter = Router({ mergeParams: true });
portalApiExecutionRouter.post('/execute', authenticateClient, apiExecutionLimiter, executeRequest);

export default router;
