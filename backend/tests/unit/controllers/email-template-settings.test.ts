import prisma from '@/prisma/client';
import {
    listEmailTemplates,
    getEmailTemplateTypes,
    getEmailTemplateById,
    createEmailTemplate,
    updateEmailTemplate,
    deleteEmailTemplate,
    previewEmailTemplate,
} from '@/controllers/email-template.controller';
import settingsRoutes from '@/routes/settings.routes';
import { EMAIL_TEMPLATE_TYPES } from '@/services/email-template.registry';

// D11-B3: settings-scoped email template API (spec §4).
// RBAC route middleware par hai; controller tenant scoping + validation test karte hain.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        emailTemplate: {
            findMany: jest.fn(),
            findFirst: jest.fn(),
            count: jest.fn(),
            groupBy: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            delete: jest.fn(),
        },
        company: { findUnique: jest.fn() },
        user: { findUnique: jest.fn() },
        candidate: { findUnique: jest.fn() },
    },
}));
jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/middleware/enforcePlanLimit', () => ({
    getPlanFeatures: jest.fn(),
    requireFeature: jest.fn(() => (_req: any, _res: any, next: any) => next()),
}));
jest.mock('@/middleware/auth', () => ({
    authenticate: (_req: any, _res: any, next: any) => next(),
    checkPermission: jest.fn((module: string, action: string) => {
        const middleware: any = (_req: any, _res: any, next: any) => next();
        middleware.permission = `${module}:${action}`;
        return middleware;
    }),
}));

const emailTemplate = prisma.emailTemplate as unknown as {
    findMany: jest.Mock;
    findFirst: jest.Mock;
    count: jest.Mock;
    groupBy: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
};
const companyFindUnique = prisma.company.findUnique as jest.Mock;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const mockReq = (overrides: any = {}) => ({
    params: {},
    query: {},
    body: {},
    user: { companyId: 'comp-1' },
    ...overrides,
});

const jsonBody = (res: any) => (res.json as jest.Mock).mock.calls[0][0];

const ROW = {
    id: 't1',
    companyId: 'comp-1',
    name: 'Standard Invoice Dispatch',
    subject: 'Invoice #{{invoiceNumber}}',
    body: '<p>Dear {{clientName}},</p>',
    type: 'invoice',
    isActive: true,
    createdAt: new Date('2026-12-18T09:00:00.000Z'),
    updatedAt: new Date('2026-12-18T09:00:00.000Z'),
};

beforeEach(() => {
    emailTemplate.findMany.mockResolvedValue([]);
    emailTemplate.findFirst.mockResolvedValue(null);
    emailTemplate.count.mockResolvedValue(0);
    emailTemplate.groupBy.mockResolvedValue([]);
    emailTemplate.create.mockImplementation(async ({ data }: any) => ({ id: 'new', ...data }));
    emailTemplate.update.mockImplementation(async ({ where, data }: any) => ({ ...ROW, ...data, id: where.id }));
    emailTemplate.delete.mockResolvedValue(ROW);
    companyFindUnique.mockResolvedValue({ name: 'Acme Corp' });
});

describe('GET /api/settings/email-templates', () => {
    it('list envelope + duplicateType compute hota hai', async () => {
        const second = { ...ROW, id: 't2' };
        const offer = { ...ROW, id: 't3', type: 'offer' };
        emailTemplate.findMany.mockResolvedValue([ROW, second, offer]);
        emailTemplate.count.mockResolvedValue(3);
        emailTemplate.groupBy.mockResolvedValue([
            { type: 'invoice', _count: { _all: 2 } },
            { type: 'offer', _count: { _all: 1 } },
        ]);

        const res = mockRes();
        await listEmailTemplates(mockReq() as any, res);

        expect(jsonBody(res)).toEqual({
            templates: [
                { ...ROW, duplicateType: true },
                { ...second, duplicateType: true },
                { ...offer, duplicateType: false },
            ],
            pagination: { page: 1, limit: 25, total: 3, totalPages: 1 },
        });
        expect(emailTemplate.groupBy).toHaveBeenCalledWith({
            by: ['type'],
            where: { companyId: 'comp-1' },
            _count: { _all: true },
        });
    });

    it('filters (search/type/isActive) + pagination + deterministic order', async () => {
        const res = mockRes();
        await listEmailTemplates(
            mockReq({ query: { page: '2', limit: '10', search: 'inv', type: 'invoice', isActive: 'false' } }) as any,
            res
        );

        const expectedWhere = {
            companyId: 'comp-1',
            type: 'invoice',
            isActive: false,
            OR: [
                { name: { contains: 'inv', mode: 'insensitive' } },
                { subject: { contains: 'inv', mode: 'insensitive' } },
                { type: { contains: 'inv', mode: 'insensitive' } },
            ],
        };
        expect(emailTemplate.findMany).toHaveBeenCalledWith({
            where: expectedWhere,
            orderBy: [{ type: 'asc' }, { updatedAt: 'desc' }],
            skip: 10,
            take: 10,
        });
        expect(emailTemplate.count).toHaveBeenCalledWith({ where: expectedWhere });
        expect(jsonBody(res).pagination).toEqual({ page: 2, limit: 10, total: 0, totalPages: 0 });
    });

    it('invalid page/limit defaults + caps par girte hain', async () => {
        const res = mockRes();
        await listEmailTemplates(mockReq({ query: { page: 'abc', limit: '999' } }) as any, res);

        expect(emailTemplate.findMany).toHaveBeenCalledWith(expect.objectContaining({ skip: 0, take: 100 }));
        expect(jsonBody(res).pagination.page).toBe(1);

        const res2 = mockRes();
        await listEmailTemplates(mockReq({ query: { page: '-5', limit: '0' } }) as any, res2);
        expect(jsonBody(res2).pagination).toMatchObject({ page: 1, limit: 1 });
    });

    it('isActive=true boolean filter lagata hai', async () => {
        const res = mockRes();
        await listEmailTemplates(mockReq({ query: { isActive: 'true' } }) as any, res);
        expect(emailTemplate.findMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { companyId: 'comp-1', isActive: true } })
        );
    });

    it('companyId missing → 400 User/Company not found', async () => {
        const res = mockRes();
        await listEmailTemplates(mockReq({ user: {} }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: 'User/Company not found' });
        expect(emailTemplate.findMany).not.toHaveBeenCalled();
    });

    it('prisma error → 500 with safe message', async () => {
        const err = jest.spyOn(console, 'error').mockImplementation(() => undefined);
        emailTemplate.findMany.mockRejectedValue(new Error('db down'));
        const res = mockRes();
        await listEmailTemplates(mockReq() as any, res);
        expect(res.status).toHaveBeenCalledWith(500);
        expect(jsonBody(res)).toEqual({ error: 'Failed to fetch templates' });
        err.mockRestore();
    });
});

describe('GET /api/settings/email-templates/types', () => {
    it('registry types return karta hai', async () => {
        const res = mockRes();
        await getEmailTemplateTypes(mockReq() as any, res);
        expect(jsonBody(res)).toEqual({ types: EMAIL_TEMPLATE_TYPES });
    });
});

describe('GET /api/settings/email-templates/:id', () => {
    it('tenant-scoped row return karta hai', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await getEmailTemplateById(mockReq({ params: { id: 't1' } }) as any, res);

        expect(emailTemplate.findFirst).toHaveBeenCalledWith({ where: { id: 't1', companyId: 'comp-1' } });
        expect(jsonBody(res)).toEqual(ROW);
    });

    it('dusri company ka id → 404 (existence leak nahi)', async () => {
        emailTemplate.findFirst.mockResolvedValue(null);
        const res = mockRes();
        await getEmailTemplateById(mockReq({ params: { id: 'other-tenant' } }) as any, res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(jsonBody(res)).toEqual({ error: 'Template not found' });
    });
});

describe('POST /api/settings/email-templates', () => {
    it('create companyId token se leta hai, name trim, isActive default true', async () => {
        const res = mockRes();
        await createEmailTemplate(
            mockReq({ body: { type: 'invoice', name: '  Invoice Dispatch  ', subject: 'S', body: '<p>B</p>' } }) as any,
            res
        );

        expect(emailTemplate.create).toHaveBeenCalledWith({
            data: {
                companyId: 'comp-1',
                name: 'Invoice Dispatch',
                subject: 'S',
                body: '<p>B</p>',
                type: 'invoice',
                isActive: true,
            },
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('duplicate (companyId, type) → 409 exact message', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await createEmailTemplate(
            mockReq({ body: { type: 'invoice', name: 'N', subject: 'S', body: 'B' } }) as any,
            res
        );

        expect(res.status).toHaveBeenCalledWith(409);
        expect(jsonBody(res)).toEqual({ error: "A template for type 'invoice' already exists" });
        expect(emailTemplate.create).not.toHaveBeenCalled();
    });

    it('isActive=false persist hota hai', async () => {
        const res = mockRes();
        await createEmailTemplate(
            mockReq({ body: { type: 'invoice', name: 'N', subject: 'S', body: 'B', isActive: false } }) as any,
            res
        );
        expect(emailTemplate.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ isActive: false }) })
        );
    });

    it.each([
        [{ name: '', subject: 'S', body: 'B', type: 'invoice' }, 'name is required'],
        [{ name: '   ', subject: 'S', body: 'B', type: 'invoice' }, 'name is required'],
        [{ name: 'x'.repeat(121), subject: 'S', body: 'B', type: 'invoice' }, 'name must be at most 120 characters'],
        [{ name: 'N', subject: '', body: 'B', type: 'invoice' }, 'subject is required'],
        [{ name: 'N', subject: 'x'.repeat(256), body: 'B', type: 'invoice' }, 'subject must be at most 255 characters'],
        [{ name: 'N', subject: 'a\nb', body: 'B', type: 'invoice' }, 'subject must be a single line'],
        [{ name: 'N', subject: 'S', body: '', type: 'invoice' }, 'body is required'],
        [{ name: 'N', subject: 'S', body: 'x'.repeat(100001), type: 'invoice' }, 'body must be at most 100000 characters'],
        [{ name: 'N', subject: 'S', body: 'B', type: 'other' }, `type must be one of: ${EMAIL_TEMPLATE_TYPES.map((t) => t.key).join(', ')}`],
        [{ name: 'N', subject: 'S', body: 'B' }, `type must be one of: ${EMAIL_TEMPLATE_TYPES.map((t) => t.key).join(', ')}`],
        [{ name: 'N', subject: 'S', body: 'B', type: 'invoice', isActive: 'yes' }, 'isActive must be a boolean'],
    ])('validation %#: %j → %s', async (body, message) => {
        const res = mockRes();
        await createEmailTemplate(mockReq({ body }) as any, res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: message });
        expect(emailTemplate.create).not.toHaveBeenCalled();
    });
});

describe('PUT /api/settings/email-templates/:id', () => {
    it('cross-tenant/unknown id → 404', async () => {
        emailTemplate.findFirst.mockResolvedValue(null);
        const res = mockRes();
        await updateEmailTemplate(mockReq({ params: { id: 'x' }, body: { name: 'N' } }) as any, res);

        expect(emailTemplate.findFirst).toHaveBeenCalledWith({ where: { id: 'x', companyId: 'comp-1' } });
        expect(res.status).toHaveBeenCalledWith(404);
        expect(emailTemplate.update).not.toHaveBeenCalled();
    });

    it('type change → 400 type cannot be changed', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await updateEmailTemplate(mockReq({ params: { id: 't1' }, body: { type: 'offer' } }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: 'type cannot be changed' });
        expect(emailTemplate.update).not.toHaveBeenCalled();
    });

    it('type same ho to ignore hota hai aur baaki update chalta hai', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await updateEmailTemplate(
            mockReq({ params: { id: 't1' }, body: { type: 'invoice', name: '  Renamed  ' } }) as any,
            res
        );

        expect(emailTemplate.update).toHaveBeenCalledWith({
            where: { id: 't1', companyId: 'comp-1' },
            data: { name: 'Renamed' },
        });
        expect(jsonBody(res).name).toBe('Renamed');
    });

    it('koi editable field nahi → 400', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await updateEmailTemplate(mockReq({ params: { id: 't1' }, body: {} }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: 'At least one field is required' });
    });

    it('invalid subject → 400', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await updateEmailTemplate(mockReq({ params: { id: 't1' }, body: { subject: 'a\nb' } }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: 'subject must be a single line' });
    });

    it('isActive toggle persist hota hai', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await updateEmailTemplate(mockReq({ params: { id: 't1' }, body: { isActive: false } }) as any, res);
        expect(emailTemplate.update).toHaveBeenCalledWith({
            where: { id: 't1', companyId: 'comp-1' },
            data: { isActive: false },
        });
    });
});

describe('DELETE /api/settings/email-templates/:id', () => {
    it('missing/cross-tenant → 404', async () => {
        emailTemplate.findFirst.mockResolvedValue(null);
        const res = mockRes();
        await deleteEmailTemplate(mockReq({ params: { id: 'x' } }) as any, res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(emailTemplate.delete).not.toHaveBeenCalled();
    });

    it('scoped delete + message', async () => {
        emailTemplate.findFirst.mockResolvedValue(ROW);
        const res = mockRes();
        await deleteEmailTemplate(mockReq({ params: { id: 't1' } }) as any, res);

        expect(emailTemplate.delete).toHaveBeenCalledWith({ where: { id: 't1', companyId: 'comp-1' } });
        expect(jsonBody(res)).toEqual({ message: 'Template deleted' });
    });
});

describe('POST /api/settings/email-templates/preview', () => {
    it('draft ko render karta hai: subject, base template html, sample defaults + company name', async () => {
        const res = mockRes();
        await previewEmailTemplate(
            mockReq({
                body: {
                    type: 'invoice',
                    subject: 'Invoice #{{invoiceNumber}}',
                    body: '<p>Dear {{clientName}},</p>',
                    variables: { clientName: 'A&B Traders' },
                },
            }) as any,
            res
        );

        const payload = jsonBody(res);
        expect(payload.subject).toBe('Invoice #INV-2026-0042');
        expect(payload.html.startsWith('<!DOCTYPE html>')).toBe(true);
        expect(payload.html).toContain('<p>Dear A&amp;B Traders,</p>');
        expect(payload.html).toContain('Acme Corp');
        expect(payload.html).toContain('Invoice Received');
        expect(payload.unknownPlaceholders).toEqual([]);
    });

    it('unknown placeholder literal rehta hai aur report hota hai', async () => {
        const res = mockRes();
        await previewEmailTemplate(
            mockReq({ body: { type: 'invoice', subject: 'S', body: '<p>{{jobTitle}}</p>' } }) as any,
            res
        );

        const payload = jsonBody(res);
        expect(payload.html).toContain('{{jobTitle}}');
        expect(payload.unknownPlaceholders).toEqual(['jobTitle']);
    });

    it("unknown type 'other' → 400 Unknown template type", async () => {
        const res = mockRes();
        await previewEmailTemplate(mockReq({ body: { type: 'other' } }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: 'Unknown template type: other' });
    });

    it('type missing → 400', async () => {
        const res = mockRes();
        await previewEmailTemplate(mockReq({ body: {} }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it("undeclared variable key → 400 exact message", async () => {
        const res = mockRes();
        await previewEmailTemplate(
            mockReq({ body: { type: 'invoice', variables: { foo: 'x' } } }) as any,
            res
        );
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: "Unknown variable(s) for type 'invoice': foo" });
    });

    it('50 se zyada variables → 400', async () => {
        const variables: Record<string, string> = {};
        for (let i = 0; i < 51; i += 1) variables[`v${i}`] = 'x';
        const res = mockRes();
        await previewEmailTemplate(mockReq({ body: { type: 'invoice', variables } }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('variable value > 2000 chars → 400', async () => {
        const res = mockRes();
        await previewEmailTemplate(
            mockReq({ body: { type: 'invoice', variables: { clientName: 'x'.repeat(2001) } } }) as any,
            res
        );
        expect(res.status).toHaveBeenCalledWith(400);
    });

    it('subject > 255 ya body > 100000 → 400', async () => {
        const res1 = mockRes();
        await previewEmailTemplate(
            mockReq({ body: { type: 'invoice', subject: 'x'.repeat(256) } }) as any,
            res1
        );
        expect(res1.status).toHaveBeenCalledWith(400);

        const res2 = mockRes();
        await previewEmailTemplate(
            mockReq({ body: { type: 'invoice', body: 'x'.repeat(100001) } }) as any,
            res2
        );
        expect(res2.status).toHaveBeenCalledWith(400);
    });

    it('companyId missing → 400 User/Company not found', async () => {
        const res = mockRes();
        await previewEmailTemplate(mockReq({ user: {} }) as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(jsonBody(res)).toEqual({ error: 'User/Company not found' });
    });
});

describe('settings routes wiring (§4.1 permission matrix)', () => {
    const routeLayer = (path: string, method: string) =>
        (settingsRoutes as any).stack.find(
            (layer: any) => layer.route?.path === path && layer.route.methods[method]
        );

    const permissionsOf = (path: string, method: string) =>
        routeLayer(path, method).route.stack
            .map((entry: any) => entry.handle?.permission)
            .filter(Boolean);

    it.each([
        ['/email-templates', 'get', 'Company:read'],
        ['/email-templates/types', 'get', 'Company:read'],
        ['/email-templates/:id', 'get', 'Company:read'],
        ['/email-templates/preview', 'post', 'Company:read'],
        ['/email-templates', 'post', 'Company:update'],
        ['/email-templates/:id', 'put', 'Company:update'],
        ['/email-templates/:id', 'delete', 'Company:update'],
    ])('%s %s → %s', (path, method, permission) => {
        expect(permissionsOf(path, method)).toContain(permission);
    });

    it('/types /:id se pehle register hai (shadowing nahi)', () => {
        const stack = (settingsRoutes as any).stack;
        const indexOf = (path: string, method: string) =>
            stack.findIndex((layer: any) => layer.route?.path === path && layer.route.methods[method]);

        expect(indexOf('/email-templates/types', 'get')).toBeGreaterThanOrEqual(0);
        expect(indexOf('/email-templates/types', 'get')).toBeLessThan(indexOf('/email-templates/:id', 'get'));
    });

    it('bina Company.read permission 403 (real checkPermission)', async () => {
        const { checkPermission } = jest.requireActual('@/middleware/auth');
        const middleware = checkPermission('Company', 'read');
        const req: any = {
            user: {
                roles: [
                    {
                        role: {
                            name: 'Employee',
                            isSystem: false,
                            permissions: [{ module: 'Company', readLevel: 'none' }],
                        },
                    },
                ],
            },
        };
        const res = mockRes();
        const next = jest.fn();

        await middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(next).not.toHaveBeenCalled();
    });

    it('bina Company.update permission 403 (real checkPermission)', async () => {
        const { checkPermission } = jest.requireActual('@/middleware/auth');
        const middleware = checkPermission('Company', 'update');
        const req: any = {
            user: {
                roles: [
                    {
                        role: {
                            name: 'Employee',
                            isSystem: false,
                            permissions: [{ module: 'Company', readLevel: 'all', updateLevel: 'none' }],
                        },
                    },
                ],
            },
        };
        const res = mockRes();
        const next = jest.fn();

        await middleware(req, res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(next).not.toHaveBeenCalled();
    });
});
