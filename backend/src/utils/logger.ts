import { AsyncLocalStorage } from 'async_hooks';

/**
 * Structured logger baseline (audit A8).
 *
 * - Production: one JSON object per line on stdout/stderr (docker json-file
 *   driver captures it; see docker-compose.prod.yml log rotation).
 * - Development/test: human readable single line.
 * - Request correlation: `requestContext` (AsyncLocalStorage) carries the
 *   request id set by `middleware/requestContext.ts`; every log emitted while
 *   serving a request automatically includes `requestId`.
 *
 * Migration note: the codebase still has ~900 ad-hoc `console.*` calls in
 * controllers/services. Request-path entry points (server, error handler,
 * rate limiter, request logger) use this logger; the rest can be migrated
 * incrementally by replacing `console.X(...)` with `logger.X(...)` without
 * changing behaviour. Do not add new `console.*` in request-path code.
 */

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface RequestLogContext {
    requestId: string;
}

/** AsyncLocalStorage context shared by the request id middleware and logger. */
export const requestContext = new AsyncLocalStorage<RequestLogContext>();

/** Request id of the current async context, if inside an HTTP request. */
export function getRequestId(): string | undefined {
    return requestContext.getStore()?.requestId;
}

/** Run `fn` with the given request id bound to the async context. */
export function runWithRequestId<T>(requestId: string, fn: () => T): T {
    return requestContext.run({ requestId }, fn);
}

const LEVEL_WEIGHT: Record<LogLevel, number> = {
    debug: 10,
    info: 20,
    warn: 30,
    error: 40,
};

function configuredLevel(): LogLevel {
    const raw = (process.env.LOG_LEVEL || '').toLowerCase();
    if (raw in LEVEL_WEIGHT) return raw as LogLevel;
    return process.env.NODE_ENV === 'production' ? 'info' : 'debug';
}

const SENSITIVE_KEY = /password|secret|token|authorization|cookie|api[-_]?key/i;

function redact(fields: Record<string, unknown>): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(fields)) {
        out[key] = SENSITIVE_KEY.test(key) ? '[redacted]' : value;
    }
    return out;
}

export interface SerializedError {
    name: string;
    message: string;
    stack?: string;
    code?: string | number;
}

function serializeError(err: unknown): SerializedError | { message: string } {
    if (err instanceof Error) {
        const code = (err as Error & { code?: string | number }).code;
        return {
            name: err.name,
            message: err.message,
            stack: err.stack,
            ...(code !== undefined ? { code } : {}),
        };
    }
    return { message: String(err) };
}

function write(
    level: LogLevel,
    msg: string,
    fields?: Record<string, unknown>,
    err?: unknown,
): void {
    if (LEVEL_WEIGHT[level] < LEVEL_WEIGHT[configuredLevel()]) return;

    const entry: Record<string, unknown> = {
        time: new Date().toISOString(),
        level,
        msg,
    };
    const requestId = getRequestId();
    if (requestId) entry.requestId = requestId;
    if (fields) Object.assign(entry, redact(fields));
    if (err !== undefined) entry.err = serializeError(err);

    const sink = level === 'error' ? console.error : level === 'warn' ? console.warn : console.log;

    if (process.env.NODE_ENV === 'production') {
        sink(JSON.stringify(entry));
        return;
    }

    const rid = requestId ? ` [${requestId}]` : '';
    const extras = fields && Object.keys(fields).length > 0 ? ` ${JSON.stringify(redact(fields))}` : '';
    const errText = err !== undefined ? ` ${JSON.stringify(serializeError(err))}` : '';
    sink(`${entry.time} ${level.toUpperCase()}${rid} ${msg}${extras}${errText}`);
}

export const logger = {
    debug: (msg: string, fields?: Record<string, unknown>) => write('debug', msg, fields),
    info: (msg: string, fields?: Record<string, unknown>) => write('info', msg, fields),
    warn: (msg: string, fields?: Record<string, unknown>) => write('warn', msg, fields),
    error: (msg: string, err?: unknown, fields?: Record<string, unknown>) =>
        write('error', msg, fields, err),
};

export default logger;
