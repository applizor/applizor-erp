import prisma from '@/prisma/client';
import { graphGet } from '@/services/graph.client';
import { getMicrosoftGraphToken } from '@/services/graph-token.service';
import {
    DIRECTORY_IMPORT_MAX_USERS,
    importDirectoryUsers,
    listDirectoryUsers,
} from '@/services/directory.service';
import { importDirectoryUsersFromGraph, previewDirectoryUsers } from '@/controllers/directory.controller';
import companyRoutes from '@/routes/company.routes';

// Wave 4A (Microsoft 365): Directory sync (preview + import into Employees).
// Graph token / Graph client / prisma mocked; koi real network ya DB nahi.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { $transaction: jest.fn() },
}));
jest.mock('@/services/graph-token.service', () => ({
    getMicrosoftGraphToken: jest.fn(),
    MICROSOFT_NOT_CONNECTED_MESSAGE: 'Microsoft 365 is not connected for this company',
}));
jest.mock('@/services/graph.client', () => ({ graphGet: jest.fn() }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/middleware/auth', () => ({
    authenticate: Object.assign((_req: any, _res: any, next: any) => next(), { __isAuth: true }),
    checkPermission: jest.fn((module: string, action: string) => {
        const middleware: any = (_req: any, _res: any, next: any) => next();
        middleware.permission = `${module}:${action}`;
        return middleware;
    }),
}));

const transaction = prisma.$transaction as jest.Mock;
const mockedToken = getMicrosoftGraphToken as jest.Mock;
const mockedGraphGet = graphGet as jest.Mock;

const NOT_CONNECTED = 'Microsoft 365 is not connected for this company';

let tx: any;

const graphUser = (overrides: Record<string, any> = {}) => ({
    id: 'g-1',
    displayName: 'Aarav Sharma',
    mail: 'Aarav.Sharma@Example.com',
    userPrincipalName: 'aarav@example.onmicrosoft.com',
    jobTitle: 'Engineer',
    department: 'Platform',
    ...overrides,
});

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

beforeEach(() => {
    tx = {
        employee: {
            findUnique: jest.fn(),
            findMany: jest.fn().mockResolvedValue([]),
            create: jest.fn().mockResolvedValue({ id: 'emp-new' }),
        },
        user: {
            findUnique: jest.fn(),
            create: jest.fn(),
        },
    };
    transaction.mockImplementation((callback: any) => callback(tx));
    mockedToken.mockResolvedValue('graph-token');
    mockedGraphGet.mockResolvedValue({ value: [] });
});

describe('listDirectoryUsers (preview)', () => {
    it('email lowercase (mail || userPrincipalName), no-mail users skip, $select/$top bhejta hai', async () => {
        mockedGraphGet.mockResolvedValue({
            value: [
                graphUser(),
                graphUser({
                    id: 'g-2',
                    displayName: 'UPN User',
                    mail: null,
                    userPrincipalName: 'UPN@Example.com',
                }),
                graphUser({ id: 'g-3', displayName: 'No Mail', mail: null, userPrincipalName: null }),
            ],
        });

        const users = await listDirectoryUsers('company-1');

        expect(mockedToken).toHaveBeenCalledWith('company-1');
        expect(mockedGraphGet).toHaveBeenCalledWith('/users', 'graph-token', expect.objectContaining({ $top: 100 }));
        const params = mockedGraphGet.mock.calls[0][2];
        expect(params.$select).toContain('displayName');
        expect(params.$select).toContain('mail');
        expect(params.$select).toContain('userPrincipalName');
        expect(params.$select).toContain('jobTitle');
        expect(params.$select).toContain('department');

        expect(users).toEqual([
            {
                id: 'g-1',
                name: 'Aarav Sharma',
                email: 'aarav.sharma@example.com',
                jobTitle: 'Engineer',
                department: 'Platform',
            },
            {
                id: 'g-2',
                name: 'UPN User',
                email: 'upn@example.com',
                jobTitle: 'Engineer',
                department: 'Platform',
            },
        ]);
    });

    it('search client-side filter karta hai (name/email)', async () => {
        mockedGraphGet.mockResolvedValue({
            value: [graphUser(), graphUser({ id: 'g-2', displayName: 'Rohan Verma', mail: 'rohan@example.com' })],
        });

        const users = await listDirectoryUsers('company-1', 'rohan');

        expect(users).toHaveLength(1);
        expect(users[0]).toEqual(expect.objectContaining({ id: 'g-2', email: 'rohan@example.com' }));
    });

    it('Graph connected na ho to clear not-connected error', async () => {
        mockedToken.mockRejectedValue(new Error(NOT_CONNECTED));

        await expect(listDirectoryUsers('company-1')).rejects.toThrow(NOT_CONNECTED);
        expect(mockedGraphGet).not.toHaveBeenCalled();
    });
});

describe('importDirectoryUsers', () => {
    it('existing Employee/User email skip, naya Employee create (EMP-{max+1}), koi User account nahi', async () => {
        mockedGraphGet
            .mockResolvedValueOnce(
                graphUser({ id: 'g-1', displayName: 'Existing Emp', mail: 'existing.employee@example.com' })
            )
            .mockResolvedValueOnce(
                graphUser({ id: 'g-2', displayName: 'Existing User', mail: 'existing.user@example.com' })
            )
            .mockResolvedValueOnce(graphUser({ id: 'g-3', displayName: 'New Person', mail: 'New.Person@Example.com' }));

        tx.employee.findUnique
            .mockResolvedValueOnce({ id: 'emp-1' })
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce(null);
        tx.user.findUnique
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({ id: 'user-1' })
            .mockResolvedValueOnce(null);
        tx.employee.findMany.mockResolvedValue([{ employeeId: 'EMP-0001' }, { employeeId: 'EMP-0007' }, { employeeId: 'X-1' }]);

        const result = await importDirectoryUsers('company-1', ['g-1', 'g-2', 'g-3']);

        expect(result).toEqual({ imported: 1, skipped: 2, failed: [] });
        expect(mockedGraphGet).toHaveBeenNthCalledWith(
            3,
            '/users/g-3',
            'graph-token',
            expect.objectContaining({ $select: expect.stringContaining('displayName') })
        );
        expect(tx.employee.create).toHaveBeenCalledTimes(1);
        expect(tx.employee.create).toHaveBeenCalledWith({
            data: {
                companyId: 'company-1',
                firstName: 'New',
                lastName: 'Person',
                email: 'new.person@example.com',
                employeeId: 'EMP-0008',
                dateOfJoining: expect.any(Date),
                status: 'active',
            },
        });
        expect(tx.user.create).not.toHaveBeenCalled();
    });

    it('per-user Graph failure baaki users ko rollback nahi karta', async () => {
        mockedGraphGet
            .mockRejectedValueOnce(new Error('Graph user not found'))
            .mockResolvedValueOnce(graphUser({ id: 'g-2', displayName: 'Ok User', mail: 'ok@example.com' }));
        tx.employee.findUnique.mockResolvedValue(null);
        tx.user.findUnique.mockResolvedValue(null);

        const result = await importDirectoryUsers('company-1', ['missing-1', 'g-2']);

        expect(result.imported).toBe(1);
        expect(result.skipped).toBe(0);
        expect(result.failed).toEqual([{ email: 'missing-1', reason: 'Graph user not found' }]);
        expect(tx.employee.create).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ employeeId: 'EMP-0001', email: 'ok@example.com' }),
            })
        );
    });

    it('per-user DB failure collect hota hai, agla user phir bhi import hota hai', async () => {
        mockedGraphGet
            .mockResolvedValueOnce(graphUser({ id: 'g-1', mail: 'fail@example.com' }))
            .mockResolvedValueOnce(graphUser({ id: 'g-2', displayName: 'Next User', mail: 'next@example.com' }));
        tx.employee.findUnique.mockResolvedValue(null);
        tx.user.findUnique.mockResolvedValue(null);
        tx.employee.create.mockRejectedValueOnce(new Error('db down')).mockResolvedValueOnce({ id: 'emp-2' });

        const result = await importDirectoryUsers('company-1', ['g-1', 'g-2']);

        expect(result.imported).toBe(1);
        expect(result.failed).toEqual([{ email: 'fail@example.com', reason: 'db down' }]);
        expect(tx.employee.create).toHaveBeenCalledTimes(2);
    });

    it('email unique race (P2002 email) skip count hota hai', async () => {
        mockedGraphGet.mockResolvedValue(graphUser({ id: 'g-1', mail: 'race@example.com' }));
        tx.employee.findUnique.mockResolvedValue(null);
        tx.user.findUnique.mockResolvedValue(null);
        tx.employee.create.mockRejectedValue({ code: 'P2002', meta: { target: ['email'] } });

        const result = await importDirectoryUsers('company-1', ['g-1']);

        expect(result).toEqual({ imported: 0, skipped: 1, failed: [] });
    });

    it('max 100 se zyada userIds reject (Graph call nahi)', async () => {
        const ids = Array.from({ length: DIRECTORY_IMPORT_MAX_USERS + 1 }, (_, index) => `g-${index}`);

        await expect(importDirectoryUsers('company-1', ids)).rejects.toThrow('At most 100 users');
        expect(mockedToken).not.toHaveBeenCalled();
        expect(mockedGraphGet).not.toHaveBeenCalled();
    });

    it('empty/invalid userIds reject', async () => {
        await expect(importDirectoryUsers('company-1', [])).rejects.toThrow('userIds');
        await expect(importDirectoryUsers('company-1', 'not-an-array' as any)).rejects.toThrow('userIds');
        expect(mockedToken).not.toHaveBeenCalled();
    });
});

describe('directory controllers', () => {
    it('GET preview: not connected par 400 clear message', async () => {
        mockedToken.mockRejectedValue(new Error(NOT_CONNECTED));
        const res = mockRes();

        await previewDirectoryUsers({ user: { companyId: 'company-1' }, query: {} } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: NOT_CONNECTED });
    });

    it('GET preview: search query service tak pahunchta hai', async () => {
        mockedGraphGet.mockResolvedValue({ value: [graphUser()] });
        const res = mockRes();

        await previewDirectoryUsers({ user: { companyId: 'company-1' }, query: { search: ' aarav ' } } as any, res);

        expect(mockedGraphGet).toHaveBeenCalledWith('/users', 'graph-token', expect.any(Object));
        const body = res.json.mock.calls[0][0];
        expect(body.users).toHaveLength(1);
        expect(body.users[0].email).toBe('aarav.sharma@example.com');
    });

    it('POST import: 101 ids par 400, koi Graph call nahi', async () => {
        const res = mockRes();
        const userIds = Array.from({ length: 101 }, (_, index) => `g-${index}`);

        await importDirectoryUsersFromGraph({ user: { companyId: 'company-1' }, body: { userIds } } as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockedToken).not.toHaveBeenCalled();
    });

    it('POST import: array na ho to 400', async () => {
        const res = mockRes();

        await importDirectoryUsersFromGraph(
            { user: { companyId: 'company-1' }, body: { userIds: 'g-1' } } as any,
            res
        );

        expect(res.status).toHaveBeenCalledWith(400);
        expect(mockedToken).not.toHaveBeenCalled();
    });

    it('POST import: not connected par 400 clear message', async () => {
        mockedToken.mockRejectedValue(new Error(NOT_CONNECTED));
        const res = mockRes();

        await importDirectoryUsersFromGraph(
            { user: { companyId: 'company-1' }, body: { userIds: ['g-1'] } } as any,
            res
        );

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: NOT_CONNECTED });
    });

    it('POST import: valid ids par result return hota hai', async () => {
        mockedGraphGet.mockResolvedValue(graphUser({ id: 'g-1' }));
        tx.employee.findUnique.mockResolvedValue(null);
        tx.user.findUnique.mockResolvedValue(null);
        const res = mockRes();

        await importDirectoryUsersFromGraph(
            { user: { companyId: 'company-1' }, body: { userIds: ['g-1'] } } as any,
            res
        );

        expect(res.json).toHaveBeenCalledWith({ imported: 1, skipped: 0, failed: [] });
    });
});

describe('company directory routes', () => {
    const routeLayer = (path: string, method: 'get' | 'post') =>
        (companyRoutes as any).stack.find(
            (layer: any) => layer.route?.path === path && layer.route.methods[method]
        );

    const permissionsOf = (path: string, method: 'get' | 'post') =>
        routeLayer(path, method)
            .route.stack.map((entry: any) => entry.handle?.permission)
            .filter(Boolean);

    it('preview aur import dono Company:update permission se guarded hain', () => {
        expect(permissionsOf('/directory/preview', 'get')).toContain('Company:update');
        expect(permissionsOf('/directory/import', 'post')).toContain('Company:update');
    });
});
