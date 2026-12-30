import dns from 'dns';
import http from 'http';
import https from 'https';
import prisma from '@/prisma/client';
import { config } from '@/config/env';
import * as apiWorkspaceController from '@/controllers/api-workspace.controller';
import {
    ExecutionPolicyError,
    validateExecutionTarget,
} from '@/utils/api-execution-policy';
import {
    AUTH_SECRET_MASK,
    decryptSecretValue,
    encryptSecretValue,
    isEncryptedEnvelope,
    isSensitiveHeader,
    mergeAuthSecrets,
    mergeRequestHeaders,
} from '@/utils/api-secrets';
import {
    getApiAccessLevel,
    getDocAccessLevel,
    resolveProjectTreeAccess,
    resolveWorkspaceCapabilities,
    roleGrantsFullProjectControl,
    type ApiActor,
} from '@/services/api-access.service';

jest.mock('dns', () => ({ promises: { lookup: jest.fn() } }));

jest.mock('@/services/notification.service', () => ({
    NotificationService: {
        createNotification: jest.fn(),
        emitProjectUpdate: jest.fn(),
    },
}));

jest.mock('@/prisma/client', () => ({
    $transaction: jest.fn(),
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn() },
    employeeTeamMember: { findMany: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    userRole: { findMany: jest.fn() },
    apiWorkspaceSettings: { findUnique: jest.fn() },
    apiWorkspacePermission: { findMany: jest.fn() },
    apiCollection: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiFolder: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiRequest: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn(), deleteMany: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
    apiDoc: { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    apiDocAccess: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), upsert: jest.fn(), delete: jest.fn() },
    apiEnvironment: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn(), update: jest.fn(), updateMany: jest.fn(), delete: jest.fn() },
}));

const COMPANY = 'co-1';
const PROJECT = 'p-1';

type Row = Record<string, any>;

const matchesValue = (rowValue: any, expected: any): boolean => {
    if (expected === undefined) return true;
    if (expected === null) return rowValue === null || rowValue === undefined;
    if (typeof expected === 'object' && !Array.isArray(expected)) {
        if ('in' in expected) return expected.in.includes(rowValue);
        if ('not' in expected) return rowValue !== expected.not;
    }
    return rowValue === expected;
};

const matchesWhere = (row: Row, where: Row = {}): boolean =>
    Object.entries(where).every(([key, value]) => {
        if (key === 'OR' && Array.isArray(value)) {
            return value.some((branch) => matchesWhere(row, branch));
        }
        return matchesValue(row[key], value);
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

const staffReq = (userId: string, overrides: any = {}) => ({
    userId,
    user: { id: userId, companyId: COMPANY, employee: { id: `emp-${userId}`, companyId: COMPANY }, roles: [] },
    params: {},
    query: {},
    body: {},
    ...overrides,
});

const clientReq = (actorType: 'client' | 'client_member', memberId = 'tm-1', overrides: any = {}) => ({
    portalActor:
        actorType === 'client'
            ? { actorType: 'client', clientId: 'client-1', companyId: COMPANY }
            : { actorType: 'client_member', clientId: 'client-1', memberId, companyId: COMPANY },
    params: {},
    query: {},
    body: {},
    ...overrides,
});

let previousEncryptionKey: string | undefined;

beforeEach(() => {
    previousEncryptionKey = config.ENCRYPTION_KEY;
    config.ENCRYPTION_KEY = 'enterprise-unit-test-key';

    (dns.promises.lookup as unknown as jest.Mock).mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);

    (prisma.$transaction as jest.Mock).mockImplementation(async (arg: any) =>
        typeof arg === 'function' ? arg(prisma) : Promise.all(arg),
    );
    (prisma.apiWorkspaceSettings.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.apiWorkspacePermission.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.employeeTeamMember.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.userRole.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.apiCollectionAccess.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.apiFolderAccess.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.apiDocAccess.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.apiCollectionAccess.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.apiFolderAccess.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.apiDocAccess.findFirst as jest.Mock).mockResolvedValue(null);
});

afterEach(() => {
    config.ENCRYPTION_KEY = previousEncryptionKey;
});

// ===========================================================================
// 1. api-execution-policy.ts (SSRF, metadata, allowlist, DNS pinning)
// ===========================================================================

describe('api-execution-policy', () => {
    it.each([
        'http://169.254.169.254/latest/meta-data',
        'http://100.100.100.200/latest/meta-data',
        'http://metadata.google.internal/computeMetadata/v1/',
        'http://[fd00:ec2::254]/latest/meta-data',
    ])('always blocks cloud metadata address %s even when allowLocalhostEnv is true', async (url) => {
        await expect(
            validateExecutionTarget(url, {
                allowLocalhostEnv: true,
                projectAllowLocal: true,
                nodeEnv: 'development',
            }),
        ).rejects.toMatchObject({
            name: 'ExecutionPolicyError',
            code: 'SSRF_METADATA_BLOCKED',
        });
    });

    it.each([
        'http://localhost:3000/health',
        'http://127.0.0.1:5000/api',
        'http://[::1]:8080/status',
    ])('blocks %s in production with SSRF_LOCALHOST_BLOCKED and actionable suggestion', async (url) => {
        let caught: unknown;
        try {
            await validateExecutionTarget(url, { nodeEnv: 'production' });
        } catch (error) {
            caught = error;
        }
        expect(caught).toBeInstanceOf(ExecutionPolicyError);
        expect((caught as ExecutionPolicyError).code).toBe('SSRF_LOCALHOST_BLOCKED');
        expect((caught as ExecutionPolicyError).suggestion).toMatch(/Browser Direct/i);
    });

    it('allows localhost when allowLocalhostEnv is true', async () => {
        (dns.promises.lookup as unknown as jest.Mock).mockResolvedValueOnce([{ address: '127.0.0.1', family: 4 }]);
        const result = await validateExecutionTarget('http://localhost:5000/health', {
            allowLocalhostEnv: true,
            nodeEnv: 'production',
            projectAllowLocal: true,
        });
        expect(result.isLocalhost).toBe(true);
        expect(result.resolvedAddress).toBe('127.0.0.1');
        expect(result.httpAgent).toBeInstanceOf(http.Agent);
    });

    it('allows explicit allowedHostsEnv hostnames and CIDR ranges, blocking non-matching private IPs', async () => {
        (dns.promises.lookup as unknown as jest.Mock).mockResolvedValueOnce([{ address: '10.50.1.2', family: 4 }]);
        const byHost = await validateExecutionTarget('https://staging.internal/api', {
            nodeEnv: 'production',
            allowedHostsEnv: ['staging.internal', '10.20.0.0/16'],
        });
        expect(byHost.hostname).toBe('staging.internal');
        expect(byHost.resolvedAddress).toBe('10.50.1.2');

        const byCidr = await validateExecutionTarget('http://10.20.4.55:8080/ping', {
            nodeEnv: 'production',
            allowedHostsEnv: ['staging.internal', '10.20.0.0/16'],
        });
        expect(byCidr.resolvedAddress).toBe('10.20.4.55');

        await expect(
            validateExecutionTarget('http://10.21.4.55:8080/ping', {
                nodeEnv: 'production',
                allowedHostsEnv: ['staging.internal', '10.20.0.0/16'],
            }),
        ).rejects.toMatchObject({ code: 'SSRF_PRIVATE_BLOCKED' });
    });

    it('returns DNS-pinned httpAgent and httpsAgent bound to the validated IP', async () => {
        (dns.promises.lookup as unknown as jest.Mock).mockResolvedValueOnce([{ address: '93.184.216.34', family: 4 }]);
        const target = await validateExecutionTarget('https://api.example.com/v1', { nodeEnv: 'production' });

        expect(target.httpAgent).toBeInstanceOf(http.Agent);
        expect(target.httpsAgent).toBeInstanceOf(https.Agent);
        expect(target.resolvedAddress).toBe('93.184.216.34');
        expect(target.resolvedFamily).toBe(4);

        const lookup = (target.httpsAgent as any).options.lookup;
        expect(typeof lookup).toBe('function');

        await new Promise<void>((resolve, reject) => {
            lookup('api.example.com', {}, (err: Error | null, address: string, family: number) => {
                try {
                    expect(err).toBeNull();
                    expect(address).toBe('93.184.216.34');
                    expect(family).toBe(4);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });

        await new Promise<void>((resolve, reject) => {
            lookup('api.example.com', { all: true }, (err: Error | null, list: Array<{ address: string; family: number }>) => {
                try {
                    expect(err).toBeNull();
                    expect(list).toEqual([{ address: '93.184.216.34', family: 4 }]);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });

        await new Promise<void>((resolve, reject) => {
            lookup('evil.example.com', {}, (err: Error | null) => {
                try {
                    expect(err).toBeInstanceOf(Error);
                    expect(err?.message).toMatch(/DNS pinning/i);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });

        await new Promise<void>((resolve, reject) => {
            lookup('evil.example.com', { all: true }, (err: Error | null, list: unknown) => {
                try {
                    expect(err).toBeInstanceOf(Error);
                    expect(err?.message).toMatch(/DNS pinning/i);
                    expect(Array.isArray(list)).toBe(true);
                    resolve();
                } catch (e) {
                    reject(e);
                }
            });
        });
    });

    it.each([
        'http://[64:ff9b::1]/internal', // NAT64
        'http://[2001:0000::1]/internal', // Teredo
        'http://192.0.2.1/test-net-1', // TEST-NET-1
        'http://198.51.100.1/test-net-2', // TEST-NET-2
        'http://203.0.113.1/test-net-3', // TEST-NET-3
    ])('always blocks reserved address %s even if allowLocalhostEnv is true', async (url) => {
        await expect(
            validateExecutionTarget(url, {
                allowLocalhostEnv: true,
                projectAllowLocal: true,
                nodeEnv: 'development',
            }),
        ).rejects.toMatchObject({
            name: 'ExecutionPolicyError',
            code: 'SSRF_PRIVATE_BLOCKED',
        });
    });
});

// ===========================================================================
// 2. api-secrets.ts (header sensitivity, mask-preserving merges, enc: envelope)
// ===========================================================================

describe('api-secrets', () => {
    it('isSensitiveHeader matches auth/api-key/cookie headers and excludes non-secret *-Key headers', () => {
        expect(isSensitiveHeader('Authorization')).toBe(true);
        expect(isSensitiveHeader('X-API-Key')).toBe(true);
        expect(isSensitiveHeader('Cookie')).toBe(true);
        expect(isSensitiveHeader('x-auth-token')).toBe(true);
        expect(isSensitiveHeader('Idempotency-Key')).toBe(false);
        expect(isSensitiveHeader('X-Sort-Key')).toBe(false);
        expect(isSensitiveHeader('Content-Type')).toBe(false);
    });

    it('mergeRequestHeaders preserves existing enc: ciphertext when incoming value is masked', () => {
        const existingCipher = encryptSecretValue('Bearer top-secret');
        expect(isEncryptedEnvelope(existingCipher)).toBe(true);

        const mergedArray = mergeRequestHeaders(
            [
                { key: 'Authorization', value: existingCipher, enabled: true },
                { key: 'X-Api-Key', value: encryptSecretValue('old-key'), enabled: true },
                { key: 'Content-Type', value: 'application/json', enabled: true },
            ],
            [
                { key: 'Authorization', value: AUTH_SECRET_MASK, enabled: true },
                { key: 'X-Api-Key', value: 'new-key', enabled: true },
                { key: 'Content-Type', value: 'text/plain', enabled: true },
            ],
        );

        expect(mergedArray[0].value).toBe(existingCipher);
        expect(isEncryptedEnvelope(mergedArray[1].value)).toBe(true);
        expect(decryptSecretValue(mergedArray[1].value)).toBe('new-key');
        expect(mergedArray[2].value).toBe('text/plain');

        const mergedObject = mergeRequestHeaders(
            { Authorization: existingCipher, 'X-Sort-Key': 'asc' },
            { Authorization: AUTH_SECRET_MASK, 'X-Sort-Key': 'desc' },
        );
        expect(mergedObject.Authorization).toBe(existingCipher);
        expect(mergedObject['X-Sort-Key']).toBe('desc');
    });

    it('mergeAuthSecrets preserves existing enc: ciphertext on masked value and encrypts replacements', () => {
        const existingCipher = encryptSecretValue('stored-bearer-token');
        const preserved = mergeAuthSecrets(
            { type: 'bearer', token: existingCipher },
            { type: 'bearer', token: AUTH_SECRET_MASK },
        );
        expect(preserved).toEqual({ type: 'bearer', token: existingCipher });

        const switchedType = mergeAuthSecrets(
            { type: 'bearer', token: existingCipher },
            { type: 'basic', username: 'alice', password: AUTH_SECRET_MASK },
        );
        expect(switchedType).toEqual({ type: 'basic', username: 'alice', password: '' });

        const replaced = mergeAuthSecrets(
            { type: 'bearer', token: existingCipher },
            { type: 'bearer', token: 'fresh-token' },
        );
        expect(isEncryptedEnvelope(replaced.token)).toBe(true);
        expect(decryptSecretValue(replaced.token)).toBe('fresh-token');
    });

    it('encryptSecretValue encrypts literal non-envelope "enc:not-a-cipher" and keeps real envelopes intact', () => {
        const encrypted = encryptSecretValue('enc:not-a-cipher');
        expect(encrypted).not.toBe('enc:not-a-cipher');
        expect(isEncryptedEnvelope(encrypted)).toBe(true);
        expect(decryptSecretValue(encrypted)).toBe('enc:not-a-cipher');

        // Calling again on a valid envelope must not double-encrypt.
        expect(encryptSecretValue(encrypted)).toBe(encrypted);
    });
});

// ===========================================================================
// 3. api-access.service.ts (strict Project.*Level, pre-creation, teams, batching)
// ===========================================================================

describe('api-access.service enterprise rules', () => {
    const setupProjectActorFixtures = (options: {
        rolePerms?: Array<{ module: string; updateLevel?: string; deleteLevel?: string }>;
        teamIds?: string[];
        workspacePerms?: Row[];
        projectMemberRole?: string | null;
        colGrants?: Row[];
        folderGrants?: Row[];
        docGrants?: Row[];
        collections?: Row[];
        folders?: Row[];
        docs?: Row[];
        environments?: Row[];
    }) => {
        const collections = options.collections ?? [{ id: 'col-1', projectId: PROJECT, name: 'API', order: 1, version: 1 }];
        const folders = options.folders ?? [{ id: 'f-1', collectionId: 'col-1', parentId: null, name: 'F1', order: 1, version: 1 }];
        const docs = options.docs ?? [{ id: 'd-1', projectId: PROJECT, parentId: null, title: 'Doc 1', order: 1, version: 1 }];
        const environments = options.environments ?? [];
        const colGrants = options.colGrants ?? [];
        const folderGrants = options.folderGrants ?? [];
        const docGrants = options.docGrants ?? [];

        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            id: PROJECT,
            companyId: COMPANY,
            clientId: 'client-1',
            clientMembers: [{ clientTeamMemberId: 'tm-1', role: 'member' }],
        });
        (prisma.userRole.findMany as jest.Mock).mockResolvedValue(
            options.rolePerms
                ? [{ role: { name: 'Custom', companyId: COMPANY, isSystem: false, permissions: options.rolePerms } }]
                : [],
        );
        (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-1', userId: 'u-1', companyId: COMPANY });
        (prisma.projectMember.findFirst as jest.Mock).mockResolvedValue(
            options.projectMemberRole === null
                ? null
                : { projectId: PROJECT, employeeId: 'emp-1', role: options.projectMemberRole ?? 'member', canManageTeam: false },
        );
        (prisma.employeeTeamMember.findMany as jest.Mock).mockResolvedValue(
            (options.teamIds ?? []).map((teamId) => ({ teamId })),
        );
        (prisma.apiWorkspacePermission.findMany as jest.Mock).mockImplementation(async (args: any) =>
            (options.workspacePerms ?? []).filter((row) => matchesWhere(row, args?.where)),
        );
        (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            collections.find((c) => matchesWhere(c, args?.where)) ?? null,
        );
        (prisma.apiCollection.findMany as jest.Mock).mockImplementation(async (args: any) =>
            collections.filter((c) => matchesWhere(c, args?.where)),
        );
        (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            folders.find((f) => matchesWhere(f, args?.where)) ?? null,
        );
        (prisma.apiFolder.findMany as jest.Mock).mockImplementation(async (args: any) =>
            folders.filter((f) => matchesWhere(f, args?.where)),
        );
        (prisma.apiDoc.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            docs.find((d) => matchesWhere(d, args?.where)) ?? null,
        );
        (prisma.apiEnvironment.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            environments.find((e) => matchesWhere(e, args?.where)) ?? null,
        );
        (prisma.apiCollectionAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            colGrants.find((g) => matchesWhere(g, args?.where)) ?? null,
        );
        (prisma.apiCollectionAccess.findMany as jest.Mock).mockImplementation(async (args: any) =>
            colGrants.filter((g) => matchesWhere(g, args?.where)),
        );
        (prisma.apiFolderAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            folderGrants.find((g) => matchesWhere(g, args?.where)) ?? null,
        );
        (prisma.apiFolderAccess.findMany as jest.Mock).mockImplementation(async (args: any) =>
            folderGrants.filter((g) => matchesWhere(g, args?.where)),
        );
        (prisma.apiDocAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            docGrants.find((g) => matchesWhere(g, args?.where)) ?? null,
        );
        (prisma.apiDocAccess.findMany as jest.Mock).mockImplementation(async (args: any) =>
            docGrants.filter((g) => matchesWhere(g, args?.where)),
        );
    };

    it('grants company-wide manage ONLY for Project.updateLevel/deleteLevel === "all", never "owned" or "added"', async () => {
        for (const level of ['owned', 'added']) {
            setupProjectActorFixtures({
                rolePerms: [{ module: 'Project', updateLevel: level, deleteLevel: level }],
                projectMemberRole: null,
            });
            await expect(roleGrantsFullProjectControl({ userId: 'u-1', companyId: COMPANY })).resolves.toBe(false);
            await expect(
                getApiAccessLevel({ kind: 'staff', userId: 'u-1', companyId: COMPANY }, { collectionId: 'col-1' }),
            ).resolves.toBeNull();
        }

        setupProjectActorFixtures({
            rolePerms: [{ module: 'Project', updateLevel: 'all' }],
            projectMemberRole: null,
        });
        await expect(roleGrantsFullProjectControl({ userId: 'u-1', companyId: COMPANY })).resolves.toBe(true);
        await expect(
            getApiAccessLevel({ kind: 'staff', userId: 'u-1', companyId: COMPANY }, { collectionId: 'col-1' }),
        ).resolves.toBe('manage');
    });

    it('supports pre-creation permissions: create collections (0 existing), create envs, and manage variables only', async () => {
        setupProjectActorFixtures({
            collections: [],
            workspacePerms: [{ projectId: PROJECT, userId: 'u-1', canCreateCollections: true }],
        });
        (prisma.apiCollection.create as jest.Mock).mockImplementation(async (args: any) => ({ id: 'col-new', ...args.data }));
        (prisma.apiCollectionAccess.create as jest.Mock).mockImplementation(async (args: any) => ({ id: 'g-new', ...args.data }));

        const colRes = await call(
            apiWorkspaceController.createProjectCollection,
            staffReq('u-1', { params: { id: PROJECT }, body: { name: 'First collection' } }),
        );
        expect(colRes.statusCode).toBe(201);
        expect(prisma.apiCollectionAccess.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ collectionId: 'col-new', userId: 'u-1', level: 'manage' }),
            }),
        );

        setupProjectActorFixtures({
            workspacePerms: [{ projectId: PROJECT, userId: 'u-1', canCreateEnvironments: true }],
        });
        (prisma.apiEnvironment.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.apiEnvironment.create as jest.Mock).mockImplementation(async (args: any) => ({ id: 'env-new', ...args.data }));

        const envRes = await call(
            apiWorkspaceController.createEnvironment,
            staffReq('u-1', { params: { id: PROJECT }, body: { name: 'QA', variables: [] } }),
        );
        expect(envRes.statusCode).toBe(201);

        const existingEnv = { id: 'env-1', projectId: PROJECT, name: 'Dev', scope: 'project', version: 1, variables: [] };
        setupProjectActorFixtures({
            environments: [existingEnv],
            workspacePerms: [{ projectId: PROJECT, userId: 'u-1', canManageVariables: true }],
        });
        (prisma.apiEnvironment.update as jest.Mock).mockImplementation(async (args: any) => ({ ...existingEnv, ...args.data }));

        const varEdit = await call(
            apiWorkspaceController.updateEnvironment,
            staffReq('u-1', {
                params: { envId: 'env-1' },
                body: { variables: [{ key: 'API_URL', value: 'https://qa.example.com', secret: false }] },
            }),
        );
        expect(varEdit.statusCode).toBe(200);

        const renameDenied = await call(
            apiWorkspaceController.updateEnvironment,
            staffReq('u-1', { params: { envId: 'env-1' }, body: { name: 'Renamed' } }),
        );
        expect(renameDenied.statusCode).toBe(403);

        const deleteDenied = await call(
            apiWorkspaceController.deleteEnvironment,
            staffReq('u-1', { params: { envId: 'env-1' } }),
        );
        expect(deleteDenied.statusCode).toBe(403);
    });

    it('merges direct + EmployeeTeam group grants (highest wins) and team ApiWorkspacePermission flags', async () => {
        const staffActor: ApiActor = { kind: 'staff', userId: 'u-1', companyId: COMPANY };

        setupProjectActorFixtures({
            teamIds: ['team-eng', 'team-qa'],
            colGrants: [
                { id: 'cg-direct', collectionId: 'col-1', userId: 'u-1', level: 'view' },
                { id: 'cg-team', collectionId: 'col-1', teamId: 'team-eng', level: 'edit' },
            ],
            folderGrants: [
                { id: 'fg-team-1', folderId: 'f-1', teamId: 'team-qa', level: 'view' },
                { id: 'fg-team-2', folderId: 'f-1', teamId: 'team-eng', level: 'manage' },
            ],
            docGrants: [
                { id: 'dg-team', docId: 'd-1', teamId: 'team-eng', level: 'edit' },
            ],
            workspacePerms: [
                {
                    projectId: PROJECT,
                    teamId: 'team-eng',
                    canCreateCollections: true,
                    canCreateEnvironments: true,
                    canCreateDocs: true,
                },
            ],
        });

        await expect(getApiAccessLevel(staffActor, { collectionId: 'col-1' })).resolves.toBe('edit');
        await expect(getApiAccessLevel(staffActor, { collectionId: 'col-1', folderId: 'f-1' })).resolves.toBe('manage');
        await expect(getDocAccessLevel(staffActor, 'd-1')).resolves.toBe('edit');

        const caps = await resolveWorkspaceCapabilities(staffActor, PROJECT);
        expect(caps.canCreateCollections).toBe(true);
        expect(caps.canCreateEnvironments).toBe(true);
        expect(caps.canCreateDocs).toBe(true);
        expect(caps.teamIds).toEqual(['team-eng', 'team-qa']);
    });

    it('resolveProjectTreeAccess computes 50 collections x 200 folders in <= 6 DB queries (no N+1)', async () => {
        const collections = Array.from({ length: 50 }, (_, i) => ({ id: `col-${i}`, projectId: PROJECT }));
        const folders = Array.from({ length: 200 }, (_, i) => ({
            id: `f-${i}`,
            collectionId: `col-${i % 50}`,
            parentId: i >= 50 ? `f-${i - 50}` : null,
        }));

        setupProjectActorFixtures({
            collections,
            folders,
            colGrants: [{ id: 'cg-1', collectionId: 'col-3', userId: 'u-1', level: 'edit' }],
            folderGrants: [{ id: 'fg-1', folderId: 'f-3', userId: 'u-1', level: 'manage' }],
        });

        const countDbCalls = () =>
            (prisma.apiWorkspaceSettings.findUnique as jest.Mock).mock.calls.length +
            (prisma.userRole.findMany as jest.Mock).mock.calls.length +
            (prisma.employee.findFirst as jest.Mock).mock.calls.length +
            (prisma.projectMember.findFirst as jest.Mock).mock.calls.length +
            (prisma.employeeTeamMember.findMany as jest.Mock).mock.calls.length +
            (prisma.apiWorkspacePermission.findMany as jest.Mock).mock.calls.length +
            (prisma.apiCollectionAccess.findMany as jest.Mock).mock.calls.length +
            (prisma.apiFolderAccess.findMany as jest.Mock).mock.calls.length +
            (prisma.apiCollectionAccess.findFirst as jest.Mock).mock.calls.length +
            (prisma.apiFolderAccess.findFirst as jest.Mock).mock.calls.length +
            (prisma.apiFolder.findFirst as jest.Mock).mock.calls.length;

        // With preloaded caps (controller pattern): exactly 2 batched queries for all 50x200 nodes.
        const staffActor: ApiActor = { kind: 'staff', userId: 'u-1', companyId: COMPANY };
        const preloadedCaps = await resolveWorkspaceCapabilities(staffActor, PROJECT);
        jest.clearAllMocks();
        setupProjectActorFixtures({
            collections,
            folders,
            colGrants: [{ id: 'cg-1', collectionId: 'col-3', userId: 'u-1', level: 'edit' }],
            folderGrants: [{ id: 'fg-1', folderId: 'f-3', userId: 'u-1', level: 'manage' }],
        });

        const result = await resolveProjectTreeAccess(staffActor, PROJECT, collections, folders, preloadedCaps);
        expect(countDbCalls()).toBeLessThanOrEqual(6);
        expect(countDbCalls()).toBe(2);
        expect(result.collectionLevels.size).toBe(50);
        expect(result.folderLevels.size).toBe(200);
        expect(result.collectionLevels.get('col-3')).toBe('edit');
        expect(result.collectionLevels.get('col-0')).toBe('execute');
        expect(result.folderLevels.get('f-3')).toBe('manage');
        // f-53 is a child of f-3 -> inherits manage
        expect(result.folderLevels.get('f-53')).toBe('manage');

        // Without preloaded caps for client_member (with clientApiEnabled): still <= 6 queries total (no N+1).
        jest.clearAllMocks();
        setupProjectActorFixtures({
            collections,
            folders,
            colGrants: [{ id: 'cg-cm', collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'view' }],
        });
        (prisma.apiWorkspaceSettings.findUnique as jest.Mock).mockResolvedValue({
            projectId: PROJECT,
            clientApiEnabled: true,
            clientDefaultCollectionLevel: 'none',
            clientDefaultDocLevel: 'none',
            clientMemberDefaultCollectionLevel: 'none',
            clientMemberDefaultDocLevel: 'none',
        });
        const clientMember: ApiActor = { kind: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: COMPANY };
        const cmResult = await resolveProjectTreeAccess(clientMember, PROJECT, collections, folders);
        expect(countDbCalls()).toBeLessThanOrEqual(6);
        expect(cmResult.collectionLevels.get('col-1')).toBe('view');
        expect(cmResult.collectionLevels.get('col-0')).toBeNull();
    });
});

// ===========================================================================
// 4. api-workspace.controller.ts security & integrity checks
// ===========================================================================

describe('api-workspace.controller enterprise security checks', () => {
    const setupControllerWorld = () => {
        const collection = { id: 'col-1', projectId: PROJECT, name: 'Main API', version: 2 };
        const folderParent = { id: 'f-1', collectionId: 'col-1', parentId: null, name: 'Parent', version: 2 };
        const folderChild = { id: 'f-2', collectionId: 'col-1', parentId: 'f-1', name: 'Child', version: 1 };
        const request = { id: 'r-1', collectionId: 'col-1', folderId: 'f-1', name: 'Req', method: 'GET', url: '/x', version: 3 };
        const docParent = { id: 'd-1', projectId: PROJECT, parentId: null, title: 'Root Doc', content: '', version: 2 };
        const docChild = { id: 'd-2', projectId: PROJECT, parentId: 'd-1', title: 'Child Doc', content: '', version: 1 };
        const env = { id: 'env-1', projectId: PROJECT, name: 'Dev', scope: 'project', version: 4, variables: [] };

        (prisma.project.findFirst as jest.Mock).mockResolvedValue({
            id: PROJECT,
            companyId: COMPANY,
            clientId: 'client-1',
            clientMembers: [{ clientTeamMemberId: 'tm-1', role: 'member' }],
        });
        (prisma.apiCollection.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            args?.where?.id === 'col-1' ? collection : null,
        );
        (prisma.apiFolder.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            if (args?.where?.id === 'f-1') return folderParent;
            if (args?.where?.id === 'f-2') return folderChild;
            return null;
        });
        (prisma.apiFolder.findMany as jest.Mock).mockResolvedValue([folderParent, folderChild]);
        (prisma.apiFolder.count as jest.Mock).mockResolvedValue(1);
        (prisma.apiRequest.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            args?.where?.id === 'r-1' ? request : null,
        );
        (prisma.apiRequest.count as jest.Mock).mockResolvedValue(2);
        (prisma.apiRequest.deleteMany as jest.Mock).mockResolvedValue({ count: 2 });
        (prisma.apiFolder.delete as jest.Mock).mockResolvedValue(folderParent);
        (prisma.apiDoc.findFirst as jest.Mock).mockImplementation(async (args: any) => {
            if (args?.where?.id === 'd-1') return docParent;
            if (args?.where?.id === 'd-2') return docChild;
            return null;
        });
        (prisma.apiEnvironment.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            args?.where?.id === 'env-1' ? env : null,
        );
    };

    it('blocks client_member with manage grant from list/revoke on collection and folder access', async () => {
        setupControllerWorld();
        (prisma.apiCollectionAccess.findFirst as jest.Mock).mockResolvedValue({ id: 'g-1', collectionId: 'col-1', clientTeamMemberId: 'tm-1', level: 'manage' });
        (prisma.apiFolderAccess.findFirst as jest.Mock).mockResolvedValue({ id: 'fg-1', folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'manage' });

        const colList = await call(
            apiWorkspaceController.listCollectionAccess,
            clientReq('client_member', 'tm-1', { params: { collectionId: 'col-1' } }),
        );
        const colRevoke = await call(
            apiWorkspaceController.revokeCollectionAccess,
            clientReq('client_member', 'tm-1', { params: { collectionId: 'col-1', grantId: 'g-1' } }),
        );
        const fldList = await call(
            apiWorkspaceController.listFolderAccess,
            clientReq('client_member', 'tm-1', { params: { folderId: 'f-1' } }),
        );
        const fldRevoke = await call(
            apiWorkspaceController.revokeFolderAccess,
            clientReq('client_member', 'tm-1', { params: { folderId: 'f-1', grantId: 'fg-1' } }),
        );

        expect(colList.statusCode).toBe(403);
        expect(colRevoke.statusCode).toBe(403);
        expect(fldList.statusCode).toBe(403);
        expect(fldRevoke.statusCode).toBe(403);
    });

    it('updateRequest moving folderId to null checks root edit (403 when only folder-level edit)', async () => {
        setupControllerWorld();
        (prisma.apiCollectionAccess.findFirst as jest.Mock).mockResolvedValue(null);
        (prisma.apiFolderAccess.findFirst as jest.Mock).mockResolvedValue({ id: 'fg-1', folderId: 'f-1', clientTeamMemberId: 'tm-1', level: 'edit' });

        const res = await call(
            apiWorkspaceController.updateRequest,
            clientReq('client_member', 'tm-1', { params: { requestId: 'r-1' }, body: { folderId: null } }),
        );
        expect(res.statusCode).toBe(403);
        expect(prisma.apiRequest.update).not.toHaveBeenCalled();
    });

    it('updateDoc moving parentId to null checks root doc create/manage (403 when only child edit)', async () => {
        setupControllerWorld();
        (prisma.apiDocAccess.findFirst as jest.Mock).mockImplementation(async (args: any) =>
            args?.where?.docId === 'd-2'
                ? { id: 'dg-2', docId: 'd-2', clientTeamMemberId: 'tm-1', level: 'edit' }
                : null,
        );

        const res = await call(
            apiWorkspaceController.updateDoc,
            clientReq('client_member', 'tm-1', { params: { docId: 'd-2' }, body: { parentId: null } }),
        );
        expect(res.statusCode).toBe(403);
        expect(prisma.apiDoc.update).not.toHaveBeenCalled();
    });

    it('deleteFolder?force=true deletes descendant requests via deleteMany instead of orphaning them to root', async () => {
        setupControllerWorld();
        (prisma.userRole.findMany as jest.Mock).mockResolvedValue([
            { role: { name: 'Admin', companyId: COMPANY, isSystem: true, permissions: [] } },
        ]);
        const res = await call(
            apiWorkspaceController.deleteFolder,
            staffReq('u-1', { params: { folderId: 'f-1' }, query: { force: 'true' } }),
        );

        expect(res.statusCode).toBe(200);
        expect(prisma.apiRequest.deleteMany).toHaveBeenCalledWith({
            where: {
                collectionId: 'col-1',
                folderId: { in: expect.arrayContaining(['f-1', 'f-2']) },
            },
        });
        expect(prisma.apiFolder.delete).toHaveBeenCalledWith({ where: { id: 'f-1' } });
    });

    it('enforces optimistic locking (expectedVersion mismatch returns 409 Conflict)', async () => {
        setupControllerWorld();
        (prisma.userRole.findMany as jest.Mock).mockResolvedValue([
            { role: { name: 'Admin', companyId: COMPANY, isSystem: true, permissions: [] } },
        ]);
        const manager = staffReq('u-1');

        const colRes = await call(
            apiWorkspaceController.updateCollection,
            { ...manager, params: { collectionId: 'col-1' }, body: { name: 'X', expectedVersion: 1 } },
        );
        const fldRes = await call(
            apiWorkspaceController.updateFolder,
            { ...manager, params: { folderId: 'f-1' }, body: { name: 'X', expectedVersion: 1 } },
        );
        const reqRes = await call(
            apiWorkspaceController.updateRequest,
            { ...manager, params: { requestId: 'r-1' }, body: { name: 'X', expectedVersion: 2 } },
        );
        const docRes = await call(
            apiWorkspaceController.updateDoc,
            { ...manager, params: { docId: 'd-1' }, body: { title: 'X', expectedVersion: 1 } },
        );
        const envRes = await call(
            apiWorkspaceController.updateEnvironment,
            { ...manager, params: { envId: 'env-1' }, body: { name: 'X', expectedVersion: 3 } },
        );

        for (const r of [colRes, fldRes, reqRes, docRes, envRes]) {
            expect(r.statusCode).toBe(409);
            expect(String(r.body.error)).toMatch(/Conflict/i);
        }

        // Matching version succeeds and increments version
        (prisma.apiRequest.update as jest.Mock).mockResolvedValue({ id: 'r-1', name: 'OK', version: 4 });
        const okRes = await call(
            apiWorkspaceController.updateRequest,
            { ...manager, params: { requestId: 'r-1' }, body: { name: 'OK', expectedVersion: 3 } },
        );
        expect(okRes.statusCode).toBe(200);
        expect(prisma.apiRequest.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ version: { increment: 1 } }),
            }),
        );
    });
});
