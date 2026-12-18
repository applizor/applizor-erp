import fs from 'fs';
import path from 'path';
import { load } from 'js-yaml';

/**
 * A9: production compose me healthchecks + log rotation really configured hain.
 * YAML parse karke assert karte hain (docker binary CI me guaranteed nahi).
 */
const composePath = path.resolve(__dirname, '../../../../docker-compose.prod.yml');

interface ComposeFile {
    services: Record<string, {
        healthcheck?: { test?: string[] | string; interval?: string; retries?: number };
        logging?: { driver?: string; options?: Record<string, string> };
        depends_on?: unknown;
    }>;
}

describe('docker-compose.prod.yml (A9 ops reliability)', () => {
    let compose: ComposeFile;

    beforeAll(() => {
        const raw = fs.readFileSync(composePath, 'utf8');
        compose = load(raw) as ComposeFile;
    });

    it('valid YAML hai aur teen services define karta hai', () => {
        expect(Object.keys(compose.services).sort()).toEqual([
            'backend',
            'frontend',
            'gotenberg',
        ]);
    });

    it('backend healthcheck /health ko hit karta hai', () => {
        const hc = compose.services.backend.healthcheck;
        expect(hc).toBeDefined();
        const testCmd = Array.isArray(hc!.test) ? hc!.test.join(' ') : String(hc!.test);
        expect(testCmd).toContain('/health');
        expect(hc!.interval).toBe('30s');
        expect(hc!.retries).toBe(3);
    });

    it('frontend healthcheck port 3000 par hai', () => {
        const hc = compose.services.frontend.healthcheck;
        expect(hc).toBeDefined();
        const testCmd = Array.isArray(hc!.test) ? hc!.test.join(' ') : String(hc!.test);
        expect(testCmd).toContain('3000');
    });

    it('gotenberg ka existing healthcheck bana hua hai', () => {
        expect(compose.services.gotenberg.healthcheck).toBeDefined();
    });

    it.each(['backend', 'frontend', 'gotenberg'])(
        '%s par json-file log rotation (max-size + max-file) configured hai',
        (service) => {
            const logging = compose.services[service].logging;
            expect(logging).toBeDefined();
            expect(logging!.driver).toBe('json-file');
            expect(logging!.options?.['max-size']).toBe('10m');
            expect(logging!.options?.['max-file']).toBe('3');
        },
    );
});
