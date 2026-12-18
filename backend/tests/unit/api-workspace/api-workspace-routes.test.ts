import {
    portalApiWorkspaceRouter,
    projectApiCollectionRouter,
    requireClientAdmin,
} from '@/routes/api-workspace.routes';

// API Workspace route wiring: portal read/access surface aur project-scoped
// Postman import/export path parity. Handlers alag suites me tested hain;
// yahan sirf routes ka shape/gate verify hota hai.

jest.mock('@/prisma/client', () => ({
    project: { findFirst: jest.fn() },
    employee: { findFirst: jest.fn() },
    projectMember: { findFirst: jest.fn() },
    apiCollection: { findFirst: jest.fn() },
    apiFolder: { findFirst: jest.fn() },
    apiRequest: { findFirst: jest.fn() },
    apiCollectionAccess: { findFirst: jest.fn() },
    apiFolderAccess: { findFirst: jest.fn() },
    apiEnvironment: { findFirst: jest.fn() },
    apiRequestHistory: { findMany: jest.fn(), count: jest.fn() },
    auditLog: { create: jest.fn() },
}));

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

type AnyRouter = { stack: any[] };

/** `METHOD /path` keys (route declarations jaisi bhi grouped hon). */
const routeKeys = (router: AnyRouter): string[] =>
    router.stack.flatMap((layer: any) =>
        layer.route
            ? Object.keys(layer.route.methods)
                  .filter((method) => layer.route.methods[method])
                  .map((method) => `${method.toUpperCase()} ${layer.route.path}`)
            : [],
    );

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

describe('portal API workspace router', () => {
    it('exposes the read-only surface (tree, request, docs, environments, self history)', () => {
        const keys = routeKeys(portalApiWorkspaceRouter as unknown as AnyRouter);

        expect(keys).toEqual(
            expect.arrayContaining([
                'GET /collections',
                'GET /requests/:requestId',
                'GET /docs',
                'GET /docs/:docId',
                'GET /environments',
                'GET /history',
            ]),
        );
        // Billing surfaces portal router par kabhi nahi.
        expect(keys.some((key) => /invoice|quotation|contract|payment/i.test(key))).toBe(false);
    });

    it('exposes main-client access management for collections and folders', () => {
        const keys = routeKeys(portalApiWorkspaceRouter as unknown as AnyRouter);

        expect(keys).toEqual(
            expect.arrayContaining([
                'GET /collections/:collectionId/access',
                'PUT /collections/:collectionId/access',
                'DELETE /collections/:collectionId/access/:grantId',
                'GET /folders/:folderId/access',
                'PUT /folders/:folderId/access',
                'DELETE /folders/:folderId/access/:grantId',
            ]),
        );
    });

    it('exposes the ACL-gated write surface (folders, requests, docs, environments, doc grants)', () => {
        const keys = routeKeys(portalApiWorkspaceRouter as unknown as AnyRouter);

        expect(keys).toEqual(
            expect.arrayContaining([
                'POST /collections/:collectionId/folders',
                'PUT /folders/:folderId',
                'DELETE /folders/:folderId',
                'POST /collections/:collectionId/requests',
                'PUT /requests/:requestId',
                'DELETE /requests/:requestId',
                'POST /docs',
                'PUT /docs/:docId',
                'DELETE /docs/:docId',
                'POST /environments',
                'PUT /environments/:envId',
                'DELETE /environments/:envId',
                'POST /environments/:envId/activate',
                'GET /docs/:docId/access',
                'PUT /docs/:docId/access',
                'DELETE /docs/:docId/access/:grantId',
            ]),
        );
    });
});

describe('project-scoped Postman import/export parity', () => {
    it('registers the design-doc project-scoped paths', () => {
        const keys = routeKeys(projectApiCollectionRouter as unknown as AnyRouter);

        expect(keys).toEqual(
            expect.arrayContaining(['POST /:id/api/import-postman', 'GET /:id/api/export-postman']),
        );
    });
});

describe('requireClientAdmin', () => {
    it('403s a client team member', () => {
        const res = makeRes();
        const next = jest.fn();

        requireClientAdmin(
            { portalActor: { actorType: 'client_member', clientId: 'client-1', memberId: 'tm-1', companyId: 'co-1' } } as any,
            res as any,
            next as any,
        );

        expect(res.statusCode).toBe(403);
        expect(res.body).toEqual({ error: 'Only the client admin can manage API access' });
        expect(next).not.toHaveBeenCalled();
    });

    it('passes the main client', () => {
        const res = makeRes();
        const next = jest.fn();

        requireClientAdmin(
            { portalActor: { actorType: 'client', clientId: 'client-1', companyId: 'co-1' } } as any,
            res as any,
            next as any,
        );

        expect(next).toHaveBeenCalled();
        expect(res.statusCode).toBe(200);
    });
});
