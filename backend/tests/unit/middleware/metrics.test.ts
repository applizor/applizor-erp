import { metricsHandler, metricsMiddleware, renderMetrics, resetMetrics } from '@/middleware/metrics';

const mockReq = (overrides: Record<string, unknown> = {}) =>
    ({
        method: 'GET',
        baseUrl: '',
        route: { path: '/api/invoices/:id' },
        headers: {},
        ...overrides,
    }) as any;

const mockRes = () => {
    const listeners: Record<string, Array<() => void>> = {};
    const res: any = {
        statusCode: 200,
        setHeader: jest.fn(),
        status: jest.fn(function (this: any, code: number) {
            this.statusCode = code;
            return this;
        }),
        json: jest.fn(),
        send: jest.fn(),
        on: jest.fn((event: string, cb: () => void) => {
            (listeners[event] = listeners[event] || []).push(cb);
            return res;
        }),
        emitFinish: () => (listeners.finish || []).forEach((cb) => cb()),
    };
    return res;
};

describe('metrics (A8 minimal Prometheus text)', () => {
    const originalToken = process.env.METRICS_TOKEN;

    beforeEach(() => resetMetrics());

    afterEach(() => {
        if (originalToken === undefined) delete process.env.METRICS_TOKEN;
        else process.env.METRICS_TOKEN = originalToken;
    });

    it('matched route pattern ko label karta hai (raw URL nahi, cardinality bounded)', () => {
        const res = mockRes();
        metricsMiddleware(mockReq(), res, jest.fn());
        res.statusCode = 200;
        res.emitFinish();

        const text = renderMetrics();
        expect(text).toContain(
            'http_requests_total{method="GET",route="/api/invoices/:id",status="200"} 1',
        );
        expect(text).toContain('# TYPE http_request_duration_ms summary');
        expect(text).toContain('process_uptime_seconds');
    });

    it('route match na ho to unmatched label', () => {
        const res = mockRes();
        metricsMiddleware(mockReq({ route: undefined }), res, jest.fn());
        res.statusCode = 404;
        res.emitFinish();

        expect(renderMetrics()).toContain(
            'http_requests_total{method="GET",route="unmatched",status="404"} 1',
        );
    });

    it('METRICS_TOKEN set ho to bearer token ke bina 401', () => {
        process.env.METRICS_TOKEN = 's3cret';
        const res = mockRes();

        metricsHandler(mockReq(), res);

        expect(res.status).toHaveBeenCalledWith(401);
        expect(res.send).not.toHaveBeenCalled();
    });

    it('METRICS_TOKEN ke saath sahi bearer par metrics text return karta hai', () => {
        process.env.METRICS_TOKEN = 's3cret';
        const res = mockRes();

        metricsHandler(mockReq({ headers: { authorization: 'Bearer s3cret' } }), res);

        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Type',
            'text/plain; version=0.0.4; charset=utf-8',
        );
        expect(res.send).toHaveBeenCalledWith(expect.stringContaining('process_uptime_seconds'));
    });

    it('token configured na ho to open (internal/private network assumption)', () => {
        delete process.env.METRICS_TOKEN;
        const res = mockRes();

        metricsHandler(mockReq(), res);

        expect(res.send).toHaveBeenCalledTimes(1);
    });
});
