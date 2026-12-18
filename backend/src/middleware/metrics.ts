import { NextFunction, Request, Response } from 'express';

/**
 * Minimal Prometheus-text metrics (audit A8).
 *
 * Decision: no metrics library dependency for the baseline. This exposes the
 * essentials in the standard text exposition format so any scraper (or
 * `curl /metrics`) works:
 *   - http_requests_total / http_request_duration_ms (per method+route+status)
 *   - process gauges (uptime, memory, node version info)
 *
 * Cardinality is bounded by using the matched Express route pattern (e.g.
 * `/api/invoices/:id`) instead of the raw URL, and `unmatched` otherwise.
 * Swap in prom-client later without changing the endpoint contract.
 */

interface RouteMetric {
    method: string;
    route: string;
    status: string;
    count: number;
    durationMsSum: number;
}

const counters = new Map<string, RouteMetric>();

function metricKey(method: string, route: string, status: string): string {
    return `${method}|${route}|${status}`;
}

function escapeLabel(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/\n/g, '\\n');
}

export function metricsMiddleware(req: Request, res: Response, next: NextFunction): void {
    const startedAt = process.hrtime.bigint();

    res.on('finish', () => {
        const durationMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
        // Matched route pattern keeps label cardinality bounded.
        const route = req.route?.path
            ? `${req.baseUrl || ''}${req.route.path}`
            : 'unmatched';
        const key = metricKey(req.method, route, String(res.statusCode));
        const existing = counters.get(key);
        if (existing) {
            existing.count += 1;
            existing.durationMsSum += durationMs;
        } else {
            counters.set(key, {
                method: req.method,
                route,
                status: String(res.statusCode),
                count: 1,
                durationMsSum: durationMs,
            });
        }
    });

    next();
}

export function renderMetrics(): string {
    const lines: string[] = [
        '# HELP http_requests_total Total HTTP requests by method, route and status.',
        '# TYPE http_requests_total counter',
    ];

    const sorted = [...counters.values()].sort(
        (a, b) =>
            a.route.localeCompare(b.route) ||
            a.method.localeCompare(b.method) ||
            a.status.localeCompare(b.status),
    );

    for (const m of sorted) {
        const labels = `method="${escapeLabel(m.method)}",route="${escapeLabel(m.route)}",status="${escapeLabel(m.status)}"`;
        lines.push(`http_requests_total{${labels}} ${m.count}`);
    }

    lines.push(
        '# HELP http_request_duration_ms Request duration in milliseconds.',
        '# TYPE http_request_duration_ms summary',
    );
    for (const m of sorted) {
        const labels = `method="${escapeLabel(m.method)}",route="${escapeLabel(m.route)}",status="${escapeLabel(m.status)}"`;
        lines.push(`http_request_duration_ms_sum{${labels}} ${m.durationMsSum.toFixed(2)}`);
        lines.push(`http_request_duration_ms_count{${labels}} ${m.count}`);
    }

    lines.push(
        '# HELP process_uptime_seconds Process uptime in seconds.',
        '# TYPE process_uptime_seconds gauge',
        `process_uptime_seconds ${process.uptime().toFixed(3)}`,
        '# HELP process_resident_memory_bytes Resident memory size in bytes.',
        '# TYPE process_resident_memory_bytes gauge',
        `process_resident_memory_bytes ${process.memoryUsage().rss}`,
    );

    return `${lines.join('\n')}\n`;
}

export function metricsHandler(req: Request, res: Response): void {
    const token = process.env.METRICS_TOKEN;
    if (token) {
        const auth = req.headers.authorization || '';
        if (auth !== `Bearer ${token}`) {
            res.status(401).json({ success: false, error: 'Unauthorized' });
            return;
        }
    }
    res.setHeader('Content-Type', 'text/plain; version=0.0.4; charset=utf-8');
    res.send(renderMetrics());
}

/** Test helper: clear accumulated counters. */
export function resetMetrics(): void {
    counters.clear();
}
