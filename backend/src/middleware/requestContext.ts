import { randomUUID } from 'crypto';
import { NextFunction, Request, Response } from 'express';
import { getRequestId, logger, runWithRequestId } from '../utils/logger';

/**
 * Request correlation + access logging (audit A8).
 *
 * - `requestIdMiddleware`: accepts a caller supplied `X-Request-Id` (validated,
 *   so untrusted input cannot inject arbitrary log content), otherwise
 *   generates a UUID. Echoes it back on the response and binds it to the async
 *   context for every log line emitted while serving the request.
 * - `requestLogger`: logs one line per completed request with method, path,
 *   status and duration in ms.
 */

/** Conservative charset/length so header values stay log-safe. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9._-]{8,128}$/;

export function resolveRequestId(headerValue: unknown): string {
    if (typeof headerValue === 'string' && REQUEST_ID_PATTERN.test(headerValue)) {
        return headerValue;
    }
    return randomUUID();
}

export function requestIdMiddleware(req: Request, res: Response, next: NextFunction): void {
    const requestId = resolveRequestId(req.headers['x-request-id']);
    res.setHeader('X-Request-Id', requestId);
    (req as Request & { requestId?: string }).requestId = requestId;
    runWithRequestId(requestId, next);
}

/** Path without query string (queries can carry secrets). */
function safePath(req: Request): string {
    return (req.originalUrl || req.url).split('?')[0];
}

export function requestLogger(req: Request, res: Response, next: NextFunction): void {
    const startedAt = process.hrtime.bigint();
    // Capture now: the finish listener must not depend on ALS surviving the
    // socket write callbacks that emit the event.
    const requestId = getRequestId();

    res.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
        const fields: Record<string, unknown> = {
            requestId,
            method: req.method,
            path: safePath(req),
            status: res.statusCode,
            durationMs: Math.round(durationMs * 100) / 100,
            ip: req.ip,
        };
        // Health probes are high-frequency noise; keep them out of info logs.
        const isProbe = req.path === '/health' || req.path === '/metrics';
        if (isProbe && res.statusCode < 500) {
            logger.debug('request', fields);
        } else {
            logger.info('request', fields);
        }
    });

    next();
}
