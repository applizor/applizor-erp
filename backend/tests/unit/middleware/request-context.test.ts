import {
    REQUEST_ID_PATTERN,
    requestIdMiddleware,
    requestLogger,
    resolveRequestId,
} from '@/middleware/requestContext';
import { getRequestId } from '@/utils/logger';

const mockReq = (overrides: Record<string, unknown> = {}) =>
    ({
        headers: {},
        method: 'GET',
        url: '/api/test',
        originalUrl: '/api/test?secret=1',
        path: '/api/test',
        ip: '203.0.113.7',
        ...overrides,
    }) as any;

const mockRes = () => {
    const listeners: Record<string, Array<() => void>> = {};
    const res: any = {
        statusCode: 200,
        setHeader: jest.fn(),
        on: jest.fn((event: string, cb: () => void) => {
            (listeners[event] = listeners[event] || []).push(cb);
            return res;
        }),
        emitFinish: () => (listeners.finish || []).forEach((cb) => cb()),
    };
    return res;
};

describe('requestIdMiddleware', () => {
    it('valid incoming X-Request-Id echo karta hai', () => {
        const req = mockReq({ headers: { 'x-request-id': 'abc-123-def' } });
        const res = mockRes();
        const next = jest.fn();

        requestIdMiddleware(req, res, next);

        expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', 'abc-123-def');
        expect(req.requestId).toBe('abc-123-def');
        expect(next).toHaveBeenCalledTimes(1);
    });

    it('invalid header reject karke UUID generate karta hai (log injection safe)', () => {
        const req = mockReq({ headers: { 'x-request-id': 'bad id\nwith newline' } });
        const res = mockRes();

        requestIdMiddleware(req, res, jest.fn());

        expect(req.requestId).not.toContain('\n');
        expect(req.requestId).toMatch(REQUEST_ID_PATTERN);
        expect(res.setHeader).toHaveBeenCalledWith('X-Request-Id', req.requestId);
    });

    it('header absent ho to UUID generate karta hai', () => {
        const req = mockReq();
        requestIdMiddleware(req, mockRes(), jest.fn());
        expect(req.requestId).toMatch(
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/,
        );
    });

    it('async downstream code tak request id propagate karta hai (ALS)', async () => {
        const req = mockReq();
        await new Promise<void>((resolve) => {
            requestIdMiddleware(req, mockRes(), () => {
                setTimeout(() => {
                    expect(getRequestId()).toBe(req.requestId);
                    resolve();
                }, 5);
            });
        });
        expect(getRequestId()).toBeUndefined();
    });

    it('resolveRequestId non-string header ko ignore karta hai', () => {
        expect(resolveRequestId(['a'])).toMatch(REQUEST_ID_PATTERN);
        expect(resolveRequestId(undefined)).toMatch(REQUEST_ID_PATTERN);
    });
});

describe('requestLogger', () => {
    const originalEnv = process.env.NODE_ENV;

    afterEach(() => {
        if (originalEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnv;
        jest.restoreAllMocks();
    });

    it('finish par method/path/status/duration log karta hai (query string ke bina)', () => {
        process.env.NODE_ENV = 'production';
        const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        const req = mockReq();
        const res = mockRes();

        requestLogger(req, res, jest.fn());
        res.emitFinish();

        expect(spy).toHaveBeenCalledTimes(1);
        const entry = JSON.parse(spy.mock.calls[0][0] as string);
        expect(entry).toEqual(
            expect.objectContaining({
                msg: 'request',
                method: 'GET',
                path: '/api/test',
                status: 200,
                ip: '203.0.113.7',
            }),
        );
        expect(typeof entry.durationMs).toBe('number');
        expect(entry.path).not.toContain('secret');
    });

    it('/health probe info level par nahi aata', () => {
        process.env.NODE_ENV = 'development';
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        const req = mockReq({ path: '/health', originalUrl: '/health' });
        const res = mockRes();
        requestLogger(req, res, jest.fn());
        res.emitFinish();

        // dev me debug level enabled hai, lekin line debug prefix ke saath jati hai
        expect(logSpy).toHaveBeenCalledTimes(1);
        expect(String(logSpy.mock.calls[0][0])).toContain('DEBUG');
    });
});
