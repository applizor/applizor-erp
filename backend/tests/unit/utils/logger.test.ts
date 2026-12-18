import { getRequestId, logger, runWithRequestId } from '@/utils/logger';

describe('logger (structured baseline)', () => {
    const originalEnv = process.env.NODE_ENV;
    const originalLevel = process.env.LOG_LEVEL;

    afterEach(() => {
        if (originalEnv === undefined) delete process.env.NODE_ENV;
        else process.env.NODE_ENV = originalEnv;
        if (originalLevel === undefined) delete process.env.LOG_LEVEL;
        else process.env.LOG_LEVEL = originalLevel;
        jest.restoreAllMocks();
    });

    it('production me JSON line likhta hai with level/msg/time', () => {
        process.env.NODE_ENV = 'production';
        const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        logger.info('hello world', { foo: 1 });

        expect(spy).toHaveBeenCalledTimes(1);
        const entry = JSON.parse(spy.mock.calls[0][0] as string);
        expect(entry).toEqual(
            expect.objectContaining({ level: 'info', msg: 'hello world', foo: 1 }),
        );
        expect(typeof entry.time).toBe('string');
        expect(entry.requestId).toBeUndefined();
    });

    it('request context se requestId attach karta hai', () => {
        process.env.NODE_ENV = 'production';
        const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        runWithRequestId('req-12345678', () => {
            expect(getRequestId()).toBe('req-12345678');
            logger.info('inside');
        });

        const entry = JSON.parse(spy.mock.calls[0][0] as string);
        expect(entry.requestId).toBe('req-12345678');
        expect(getRequestId()).toBeUndefined();
    });

    it('sensitive fields redact karta hai', () => {
        process.env.NODE_ENV = 'production';
        const spy = jest.spyOn(console, 'log').mockImplementation(() => undefined);

        logger.info('auth', { password: 'p@ss', authorization: 'Bearer x', userId: 'u1' });

        const entry = JSON.parse(spy.mock.calls[0][0] as string);
        expect(entry.password).toBe('[redacted]');
        expect(entry.authorization).toBe('[redacted]');
        expect(entry.userId).toBe('u1');
    });

    it('LOG_LEVEL se below-level lines suppress hoti hain', () => {
        process.env.NODE_ENV = 'production';
        process.env.LOG_LEVEL = 'warn';
        const logSpy = jest.spyOn(console, 'log').mockImplementation(() => undefined);
        const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        logger.info('skipped');
        logger.warn('kept');

        expect(logSpy).not.toHaveBeenCalled();
        expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('error level Error ko serialize karta hai (stack ke saath)', () => {
        process.env.NODE_ENV = 'production';
        const spy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        logger.error('boom', new Error('kaput'), { statusCode: 500 });

        const entry = JSON.parse(spy.mock.calls[0][0] as string);
        expect(entry.err).toEqual(
            expect.objectContaining({ name: 'Error', message: 'kaput' }),
        );
        expect(typeof entry.err.stack).toBe('string');
        expect(entry.statusCode).toBe(500);
    });
});
