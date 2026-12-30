import prisma from '@/prisma/client';
import axios from 'axios';
import dns from 'dns';
import * as apiAccess from '@/services/api-access.service';
import { ApiAccessError } from '@/services/api-access.service';
import { executeRequest, listRequestHistory, MAX_RESPONSE_BYTES } from '@/controllers/api-execution.controller';
import { config } from '@/config/env';
import { encryptPII } from '@/utils/crypto.util';

// API Workspace A4: server-side execution engine.
// Prisma, axios aur api-access mocked hain: yeh suite executor ke behaviour
// (SSRF guard, substitution, auth apply, caps, error mapping, sanitized history)
// par focus karti hai. ACL logic already A1/A2 me tested hai.

jest.mock('@/prisma/client', () => ({
    apiRequest: { findFirst: jest.fn() },
    apiCollection: { findFirst: jest.fn(), findMany: jest.fn() },
    apiEnvironment: { findFirst: jest.fn() },
    apiRequestHistory: { create: jest.fn(), findMany: jest.fn(), count: jest.fn() },
    auditLog: { create: jest.fn() },
    employee: { findFirst: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    userRole: { findMany: jest.fn() },
    apiWorkspaceSettings: { findUnique: jest.fn() },
}));

jest.mock('axios');

jest.mock('dns', () => ({ promises: { lookup: jest.fn() } }));

jest.mock('@/services/email.service', () => ({
    sendEmail: jest.fn(),
    notifyTaskAssigned: jest.fn(),
    notifyTaskUpdated: jest.fn(),
    notifyNewTask: jest.fn(),
    notifyMention: jest.fn(),
}));

jest.mock('@/services/notification.service', () => ({
    NotificationService: { createNotification: jest.fn() },
}));

// real ApiAccessError/hasLevel rakhte hain, sirf ACL resolvers mock hain.
jest.mock('@/services/api-access.service', () => {
    const actual = jest.requireActual('@/services/api-access.service');
    return {
        ...actual,
        resolveApiActor: jest.fn(),
        assertProjectApiActor: jest.fn(),
        requireApiAccess: jest.fn(),
        getApiAccessLevel: jest.fn(),
    };
});

const COMPANY = 'co-1';
const PROJECT = 'p-1';

const staffActor = { kind: 'staff' as const, userId: 'u-1', companyId: COMPANY };

const storedRequest = (over: Record<string, any> = {}) => ({
    id: 'r-1',
    collectionId: 'col-1',
    folderId: null,
    name: 'Stored request',
    method: 'GET',
    url: 'https://api.example.com/users',
    headers: [],
    queryParams: [],
    body: null,
    auth: null,
    order: 1,
    ...over,
});

// Secret variables DB me encrypted hote hain (enc: prefix); executor unhe decrypt karta hai.
config.ENCRYPTION_KEY = 'unit-test-encryption-key';

const environment = {
    id: 'env-1',
    projectId: PROJECT,
    name: 'Dev',
    isActive: true,
    variables: [
        { key: 'BASE_URL', value: 'https://api.example.com', secret: false },
        { key: 'API_TOKEN', value: encryptPII('super-secret') as string, secret: true },
    ],
};

const okResponse = (over: Record<string, any> = {}) => ({
    status: 200,
    statusText: 'OK',
    headers: { 'content-type': 'application/json' },
    data: Buffer.from('{"ok":true}'),
    ...over,
});

const makeRes = () => {
    const res: any = { statusCode: 200, body: undefined };
    res.status = jest.fn((code: number) => {
        res.statusCode = code;
        return res;
    });
    res.json = jest.fn((payload: any) => {
        res.body = payload;
        return res;
    });
    return res;
};

const call = async (handler: any, req: any) => {
    const res = makeRes();
    await handler(req, res);
    return res;
};

const staffReq = (overrides: any = {}) => ({
    userId: 'u-1',
    user: {
        id: 'u-1',
        companyId: COMPANY,
        employee: { id: 'emp-1', companyId: COMPANY },
        roles: [],
    },
    params: {},
    body: {},
    ...overrides,
});

/** Fire-and-forget history write ko flush karta hai. */
const flushHistory = () => new Promise((resolve) => setImmediate(resolve));

const lastAxiosConfig = () => (axios.request as jest.Mock).mock.calls[0][0];

beforeEach(() => {
    jest.clearAllMocks();

    (apiAccess.resolveApiActor as jest.Mock).mockReturnValue(staffActor);
    (apiAccess.assertProjectApiActor as jest.Mock).mockResolvedValue({ id: PROJECT, companyId: COMPANY });
    (apiAccess.requireApiAccess as jest.Mock).mockResolvedValue('execute');
    (apiAccess.getApiAccessLevel as jest.Mock).mockResolvedValue('execute');
    (prisma.apiWorkspaceSettings.findUnique as jest.Mock).mockResolvedValue({
        projectId: PROJECT,
        clientApiEnabled: true,
        clientDefaultCollectionLevel: 'none',
        clientDefaultDocLevel: 'none',
        clientMemberDefaultCollectionLevel: 'none',
        clientMemberDefaultDocLevel: 'none',
    });

    (prisma.apiRequest.findFirst as jest.Mock).mockResolvedValue(storedRequest());
    (prisma.apiCollection.findFirst as jest.Mock).mockResolvedValue({ id: 'col-1', projectId: PROJECT });
    (prisma.apiCollection.findMany as jest.Mock).mockResolvedValue([{ id: 'col-1' }]);
    (prisma.apiEnvironment.findFirst as jest.Mock).mockResolvedValue(environment);
    (prisma.apiRequestHistory.create as jest.Mock).mockResolvedValue({ id: 'h-1' });
    (prisma.apiRequestHistory.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.apiRequestHistory.count as jest.Mock).mockResolvedValue(0);
    (prisma.auditLog.create as jest.Mock).mockResolvedValue({ id: 'audit-1' });
    (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
    (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'pm-1' });

    (dns.promises.lookup as unknown as jest.Mock).mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
    (axios.request as jest.Mock).mockResolvedValue(okResponse());
    (axios.isAxiosError as unknown as jest.Mock).mockImplementation((error: any) => Boolean(error?.isAxiosError));
});

describe('POST /api/api-workspace/execute', () => {
    it('blocks private/link-local hosts before any outbound call (SSRF)', async () => {
        const cases: Array<[string, string]> = [
            ['https://127.0.0.1/admin', 'SSRF_LOCALHOST_BLOCKED'],
            ['http://10.1.2.3/internal', 'SSRF_PRIVATE_BLOCKED'],
            ['https://localhost/x', 'SSRF_LOCALHOST_BLOCKED'],
        ];
        for (const [url, expectedCode] of cases) {
            const res = await call(executeRequest, staffReq({ body: { projectId: PROJECT, method: 'GET', url } }));
            expect(res.statusCode).toBe(400);
            expect(res.body.code).toBe(expectedCode);
            expect(res.body.error).toMatch(/blocked/i);
        }
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('blocks cloud metadata IPs', async () => {
        const res = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'GET', url: 'https://169.254.169.254/latest/meta-data' } }),
        );
        expect(res.statusCode).toBe(400);
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('allows public http/https URLs (host guard still applied)', async () => {
        const http = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'GET', url: 'http://api.example.com/health' } }),
        );
        expect(http.statusCode).toBe(200);
        expect(lastAxiosConfig().url).toBe('http://api.example.com/health');

        (axios.request as jest.Mock).mockClear();
        const https = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'GET', url: 'https://api.example.com/health' } }),
        );
        expect(https.statusCode).toBe(200);
        expect(lastAxiosConfig().url).toBe('https://api.example.com/health');
    });

    it('rejects redirect responses (302) and never returns their data', async () => {
        (axios.request as jest.Mock).mockResolvedValue({
            status: 302,
            statusText: 'Found',
            headers: { location: 'https://evil.example/next' },
            data: Buffer.from('redirect-body'),
        });

        const res = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'GET', url: 'https://api.example.com/redirect' } }),
        );

        expect(res.statusCode).toBe(502);
        expect(res.body).toEqual({ error: 'Redirects are not allowed' });
        expect(JSON.stringify(res.body)).not.toContain('redirect-body');
        expect(lastAxiosConfig()).toMatchObject({ maxRedirects: 0, timeout: 30000 });

        await flushHistory();
        expect(prisma.apiRequestHistory.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ error: 'Redirects are not allowed', responseStatus: 302 }),
            }),
        );
    });

    it('maps timeouts to a clean 502 error', async () => {
        const timeoutError: any = new Error('timeout of 30000ms exceeded');
        timeoutError.isAxiosError = true;
        timeoutError.code = 'ECONNABORTED';
        (axios.request as jest.Mock).mockRejectedValue(timeoutError);

        const res = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'GET', url: 'https://api.example.com/slow' } }),
        );

        expect(res.statusCode).toBe(502);
        expect(res.body).toEqual({ error: 'Request timed out' });

        await flushHistory();
        expect(prisma.apiRequestHistory.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ error: 'Request timed out' }) }),
        );
    });

    it('truncates responses larger than 2MB', async () => {
        const big = Buffer.alloc(MAX_RESPONSE_BYTES + 64, 'a');
        (axios.request as jest.Mock).mockResolvedValue(
            okResponse({
                headers: { 'content-type': 'text/plain', 'content-length': String(big.length) },
                data: big,
            }),
        );

        const res = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'GET', url: 'https://api.example.com/big' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(res.body.truncated).toBe(true);
        expect(res.body.body).toHaveLength(MAX_RESPONSE_BYTES);
        expect(res.body.size).toBe(big.length);
    });

    it('substitutes environment variables and sends secrets server-side only', async () => {
        (prisma.apiRequest.findFirst as jest.Mock).mockResolvedValue(
            storedRequest({
                url: '{{BASE_URL}}/secret',
                headers: [{ key: 'X-Api-Key', value: '{{API_TOKEN}}' }],
            }),
        );

        const res = await call(executeRequest, staffReq({ body: { requestId: 'r-1', environmentId: 'env-1' } }));

        expect(res.statusCode).toBe(200);
        // DB me secret ciphertext hai, outbound header me decrypted plaintext.
        expect(environment.variables[1].value).toMatch(/^enc:/);
        expect(environment.variables[1].value).not.toBe('super-secret');

        const outbound = lastAxiosConfig();
        expect(outbound.url).toBe('https://api.example.com/secret');
        expect(outbound.headers['X-Api-Key']).toBe('super-secret');
        // Secret kabhi response me echo nahi hota.
        expect(JSON.stringify(res.body)).not.toContain('super-secret');
        expect(apiAccess.requireApiAccess).toHaveBeenCalledWith(staffActor, 'col-1', 'execute', undefined);
    });

    it('decrypts stored auth and sensitive header secrets only for the outbound call', async () => {
        (prisma.apiRequest.findFirst as jest.Mock).mockResolvedValue(
            storedRequest({
                headers: [{ key: 'X-Api-Key', value: encryptPII('header-secret') }],
                auth: { type: 'bearer', token: encryptPII('stored-token') },
            }),
        );

        const res = await call(executeRequest, staffReq({ body: { requestId: 'r-1' } }));

        expect(res.statusCode).toBe(200);
        expect(lastAxiosConfig().headers.Authorization).toBe('Bearer stored-token');
        expect(lastAxiosConfig().headers['X-Api-Key']).toBe('header-secret');
        // Response me ciphertext/plaintext dono echo nahi.
        expect(JSON.stringify(res.body)).not.toContain('stored-token');
        expect(JSON.stringify(res.body)).not.toContain('header-secret');
    });

    it('400s with the variable KEY name (never a value) for unknown variables', async () => {
        const res = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'GET', url: '{{MISSING_TOKEN}}/x' } }),
        );

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toContain('MISSING_TOKEN');
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('applies bearer auth as an Authorization header', async () => {
        (prisma.apiRequest.findFirst as jest.Mock).mockResolvedValue(
            storedRequest({
                url: 'https://api.example.com/me',
                auth: { type: 'bearer', token: '{{API_TOKEN}}' },
            }),
        );

        const res = await call(
            executeRequest,
            staffReq({
                body: {
                    requestId: 'r-1',
                    environmentId: 'env-1',
                },
            }),
        );

        expect(res.statusCode).toBe(200);
        expect(lastAxiosConfig().headers.Authorization).toBe('Bearer super-secret');
    });

    it('blocks an execute-only ad-hoc actor from injecting secret env variables', async () => {
        const res = await call(
            executeRequest,
            staffReq({
                body: {
                    projectId: PROJECT,
                    method: 'GET',
                    url: 'https://api.example.com/me',
                    auth: { type: 'bearer', token: '{{API_TOKEN}}' },
                    environmentId: 'env-1',
                },
            }),
        );

        expect(res.statusCode).toBe(403);
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('lets stored auth win over a user-supplied Authorization header', async () => {
        await call(
            executeRequest,
            staffReq({
                body: {
                    projectId: PROJECT,
                    method: 'GET',
                    url: 'https://api.example.com/me',
                    headers: { Authorization: 'Bearer user-token' },
                    auth: { type: 'bearer', token: 'stored-token' },
                },
            }),
        );

        const config = lastAxiosConfig();
        expect(config.headers.Authorization).toBe('Bearer stored-token');
        expect(JSON.stringify(config.headers)).not.toContain('user-token');
    });

    it('403s without execute access', async () => {
        (apiAccess.requireApiAccess as jest.Mock).mockRejectedValue(new ApiAccessError(403, 'API access denied'));

        const res = await call(executeRequest, staffReq({ body: { requestId: 'r-1' } }));

        expect(res.statusCode).toBe(403);
        expect(res.body).toEqual({ error: 'API access denied' });
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('404s for a project outside the actor company (cross-company)', async () => {
        (apiAccess.assertProjectApiActor as jest.Mock).mockRejectedValue(new ApiAccessError(404, 'Project not found'));

        const res = await call(
            executeRequest,
            staffReq({ body: { projectId: 'p-foreign', method: 'GET', url: 'https://api.example.com' } }),
        );

        expect(res.statusCode).toBe(404);
        expect(res.body).toEqual({ error: 'Project not found' });
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('writes a sanitized fire-and-forget history row', async () => {
        const res = await call(
            executeRequest,
            staffReq({
                body: {
                    projectId: PROJECT,
                    method: 'GET',
                    url: 'https://api.example.com/data?token=topsecret-value-123&page=1',
                },
            }),
        );
        expect(res.statusCode).toBe(200);

        await flushHistory();
        const data = (prisma.apiRequestHistory.create as jest.Mock).mock.calls[0][0].data;
        expect(data.url).toContain('token=***');
        // Har query value mask hoti hai (key pattern par bharosa nahi).
        expect(data.url).toContain('page=***');
        expect(data.url).not.toContain('page=1');
        expect(JSON.stringify(data)).not.toContain('topsecret-value-123');
        expect(data).toMatchObject({
            projectId: PROJECT,
            method: 'GET',
            responseStatus: 200,
            actorUserId: 'u-1',
        });
        expect(typeof data.durationMs).toBe('number');
    });

    it('removes resolved secret values from history URLs and masks every query value', async () => {
        (prisma.apiRequest.findFirst as jest.Mock).mockResolvedValue(
            storedRequest({
                url: 'https://api.example.com/{{API_TOKEN}}/data?page={{API_TOKEN}}&plain=visible',
            }),
        );

        const res = await call(
            executeRequest,
            staffReq({
                body: {
                    requestId: 'r-1',
                    environmentId: 'env-1',
                },
            }),
        );
        expect(res.statusCode).toBe(200);

        await flushHistory();
        const data = (prisma.apiRequestHistory.create as jest.Mock).mock.calls[0][0].data;
        expect(data.url).not.toContain('super-secret');
        expect(data.url).toContain('***');
        // Non-sensitive query key ki value bhi history me nahi.
        expect(data.url).not.toContain('visible');
    });

    it('rejects methods outside the allowlist', async () => {
        const res = await call(
            executeRequest,
            staffReq({ body: { projectId: PROJECT, method: 'TRACE', url: 'https://api.example.com' } }),
        );

        expect(res.statusCode).toBe(400);
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('drops hop-by-hop request headers and whitelists response headers', async () => {
        (axios.request as jest.Mock).mockResolvedValue(
            okResponse({
                headers: { 'content-type': 'application/json', 'set-cookie': 'session=abc', 'x-internal': 'nope' },
                data: Buffer.from('{}'),
            }),
        );

        const res = await call(
            executeRequest,
            staffReq({
                body: {
                    projectId: PROJECT,
                    method: 'GET',
                    url: 'https://api.example.com/x',
                    headers: {
                        Host: 'evil.example',
                        'Content-Length': '10',
                        Connection: 'close',
                        'Transfer-Encoding': 'chunked',
                        'X-Keep': 'yes',
                    },
                },
            }),
        );

        const sent = Object.keys(lastAxiosConfig().headers).map((key) => key.toLowerCase());
        expect(sent).toContain('x-keep');
        expect(sent).not.toEqual(expect.arrayContaining(['host', 'content-length', 'connection', 'transfer-encoding']));
        expect(res.body.headers).toEqual({ 'content-type': 'application/json' });
    });
});

describe('form-data execution', () => {
    const formBody = (body: any) =>
        staffReq({
            body: {
                projectId: PROJECT,
                method: 'POST',
                url: 'https://api.example.com/upload',
                body,
            },
        });

    it('sends text fields as multipart with an auto-generated boundary', async () => {
        const res = await call(
            executeRequest,
            formBody({
                mode: 'form-data',
                raw: [
                    { key: 'title', value: 'hello' },
                    { key: 'note', value: 'world', type: 'text' },
                    { key: 'disabled', value: 'x', enabled: false },
                ],
            }),
        );

        expect(res.statusCode).toBe(200);
        const config = lastAxiosConfig();
        const payload = config.data.getBuffer().toString('utf8');

        expect(payload).toContain('name="title"');
        expect(payload).toContain('hello');
        expect(payload).toContain('name="note"');
        expect(payload).toContain('world');
        expect(payload).not.toContain('name="disabled"');
        // Boundary header form-data khud generate karta hai (manual header override).
        expect(config.headers['Content-Type']).toMatch(/^multipart\/form-data; boundary=/);
    });

    it('supports the imported formdata shape and substitutes variables', async () => {
        (prisma.apiRequest.findFirst as jest.Mock).mockResolvedValue(
            storedRequest({
                method: 'POST',
                url: 'https://api.example.com/upload',
                body: { mode: 'formdata', formdata: [{ key: 'token', value: '{{API_TOKEN}}' }] },
            }),
        );

        const res = await call(
            executeRequest,
            staffReq({
                body: {
                    requestId: 'r-1',
                    environmentId: 'env-1',
                },
            }),
        );

        expect(res.statusCode).toBe(200);
        expect(lastAxiosConfig().data.getBuffer().toString('utf8')).toContain('super-secret');
    });

    it('400s file fields without echoing the file path', async () => {
        const res = await call(
            executeRequest,
            formBody({
                mode: 'form-data',
                raw: [{ key: 'avatar', type: 'file', value: '/tmp/secret-avatar.png' }],
            }),
        );

        expect(res.statusCode).toBe(400);
        expect(res.body.error).toContain('avatar');
        expect(JSON.stringify(res.body)).not.toContain('/tmp/secret-avatar.png');
        expect(axios.request).not.toHaveBeenCalled();
    });
});

describe('execution audit', () => {
    it('writes an explicit audit log (API_WORKSPACE / EXECUTE / requestId)', async () => {
        const res = await call(executeRequest, staffReq({ body: { requestId: 'r-1' } }));

        expect(res.statusCode).toBe(200);
        expect(prisma.auditLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                module: 'API_WORKSPACE',
                action: 'EXECUTE',
                entityType: 'ApiRequest',
                entityId: 'r-1',
                companyId: COMPANY,
                userId: 'u-1',
            }),
        });
    });

    it('attributes a portal actor audit row to their company (no staff user)', async () => {
        (apiAccess.resolveApiActor as jest.Mock).mockReturnValue({
            kind: 'client_member',
            clientId: 'client-1',
            memberId: 'tm-1',
            companyId: COMPANY,
        });

        const res = await call(
            executeRequest,
            {
                portalActor: { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY },
                params: { id: PROJECT },
                body: { projectId: PROJECT, method: 'GET', url: 'https://api.example.com/me' },
            },
        );

        expect(res.statusCode).toBe(200);
        expect(prisma.auditLog.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ companyId: COMPANY, userId: null, module: 'API_WORKSPACE', action: 'EXECUTE' }),
        });
    });
});

// Ad-hoc execute on a project with no collections: ACL loop kuch nahi deta,
// to staff default level (Admin/platform role/Project permission, phir
// Employee+ProjectMember) decide karta hai.
describe('POST /api/api-workspace/execute ad-hoc access (no collections)', () => {
    const adHocBody = () => ({ projectId: PROJECT, method: 'GET', url: 'https://api.example.com/health' });

    it('allows an Admin without an Employee row', async () => {
        (prisma.apiCollection.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.userRole.findMany as jest.Mock).mockResolvedValue([
            { role: { name: 'Admin', companyId: null, isSystem: true, permissions: [] } },
        ]);

        const res = await call(executeRequest, staffReq({ body: adHocBody() }));

        expect(res.statusCode).toBe(200);
        expect(axios.request).toHaveBeenCalled();
    });

    it('still 403s an employee who is not a project member', async () => {
        (prisma.apiCollection.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.userRole.findMany as jest.Mock).mockResolvedValue([
            { role: { name: 'Employee', companyId: COMPANY, isSystem: false, permissions: [] } },
        ]);

        const res = await call(executeRequest, staffReq({ body: adHocBody() }));

        expect(res.statusCode).toBe(403);
        expect(res.body).toEqual({ error: 'API access denied' });
        expect(axios.request).not.toHaveBeenCalled();
    });

    it('allows a project member', async () => {
        (prisma.apiCollection.findMany as jest.Mock).mockResolvedValue([]);
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1' });
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue({ id: 'pm-1' });

        const res = await call(executeRequest, staffReq({ body: adHocBody() }));

        expect(res.statusCode).toBe(200);
    });

    it('keeps client portal member behaviour unchanged (403 without a collection grant)', async () => {
        (apiAccess.resolveApiActor as jest.Mock).mockReturnValue({
            kind: 'client_member',
            clientId: 'client-1',
            memberId: 'tm-1',
            companyId: COMPANY,
        });
        (prisma.apiCollection.findMany as jest.Mock).mockResolvedValue([]);

        const res = await call(executeRequest, staffReq({ body: adHocBody() }));

        expect(res.statusCode).toBe(403);
        expect(axios.request).not.toHaveBeenCalled();
    });
});

describe('GET history (self actor)', () => {
    const portalReq = (actorType: 'client' | 'client_member', overrides: any = {}) => ({
        portalActor:
            actorType === 'client'
                ? { actorType: 'client', clientId: 'client-1', companyId: COMPANY }
                : { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY },
        params: {},
        query: {},
        ...overrides,
    });

    it('scopes a client team member to their own rows', async () => {
        (apiAccess.resolveApiActor as jest.Mock).mockReturnValue({
            kind: 'client_member',
            clientId: 'client-1',
            memberId: 'tm-1',
            companyId: COMPANY,
        });
        (prisma.apiRequestHistory.findMany as jest.Mock).mockResolvedValue([{ id: 'h-1' }]);
        (prisma.apiRequestHistory.count as jest.Mock).mockResolvedValue(1);

        const res = await call(listRequestHistory, portalReq('client_member', { params: { id: PROJECT } }));

        expect(res.statusCode).toBe(200);
        expect(res.body).toEqual({ items: [{ id: 'h-1' }], total: 1, page: 1, pageSize: 20 });
        expect(prisma.apiRequestHistory.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ projectId: PROJECT, actorClientMemberId: 'tm-1' }),
            }),
        );
    });

    it('scopes the main client to their own (actorClientId) rows', async () => {
        (apiAccess.resolveApiActor as jest.Mock).mockReturnValue({
            kind: 'client',
            clientId: 'client-1',
            companyId: COMPANY,
        });

        const res = await call(listRequestHistory, portalReq('client', { params: { id: PROJECT } }));

        expect(res.statusCode).toBe(200);
        expect(prisma.apiRequestHistory.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ projectId: PROJECT, actorClientId: 'client-1' }),
            }),
        );
    });

    it('scopes a staff user to their own rows and paginates', async () => {
        const res = await call(
            listRequestHistory,
            staffReq({ params: { id: PROJECT }, query: { page: '2', pageSize: '10' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(prisma.apiRequestHistory.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: expect.objectContaining({ projectId: PROJECT, actorUserId: 'u-1' }),
                skip: 10,
                take: 10,
            }),
        );
    });

    it('404s for a foreign project and 400s invalid pagination', async () => {
        (apiAccess.assertProjectApiActor as jest.Mock).mockRejectedValueOnce(new ApiAccessError(404, 'Project not found'));
        const foreign = await call(listRequestHistory, staffReq({ params: { id: 'p-foreign' } }));
        expect(foreign.statusCode).toBe(404);

        const invalid = await call(listRequestHistory, staffReq({ params: { id: PROJECT }, query: { page: '0' } }));
        expect(invalid.statusCode).toBe(400);
        expect(prisma.apiRequestHistory.findMany).toHaveBeenCalledTimes(0);
    });
});

describe('runtimeVariables execution overrides', () => {
    it('overrides environment variables for a single server execution', async () => {
        const res = await call(
            executeRequest,
            staffReq({
                body: {
                    projectId: PROJECT,
                    method: 'GET',
                    url: '{{BASE_URL}}/me',
                    headers: { Authorization: '{{token}}' },
                    environmentId: 'env-1',
                    runtimeVariables: { token: 'Bearer live-script-token' },
                },
            }),
        );
        expect(res.statusCode).toBe(200);
        expect(lastAxiosConfig().url).toBe('https://api.example.com/me');
        expect(lastAxiosConfig().headers.Authorization).toBe('Bearer live-script-token');
    });
});
