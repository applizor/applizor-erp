import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import {
    createKbArticle,
    createKbCategory,
    deleteKbArticle,
    deleteKbCategory,
    getKbArticleById,
    getKbArticles,
    getKbCategories,
    updateKbArticle,
    updateKbCategory,
} from '@/controllers/kb.controller';

// D6-B9: KnowledgeBase staff CRUD (§5.4) - permissions, company scope,
// slug rules (§3.7), validation aur publishedAt history.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        kbCategory: {
            findMany: jest.fn(),
            findFirst: jest.fn(),
            findUnique: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            delete: jest.fn(),
        },
        kbArticle: {
            findMany: jest.fn(),
            findFirst: jest.fn(),
            findUnique: jest.fn(),
            count: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            delete: jest.fn(),
        },
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const USER = { id: 'user-1', companyId: 'comp-1', roles: [] };
const req = (overrides: any = {}) => ({ user: USER, params: {}, body: {}, query: {}, ...overrides } as any);

const allow = (...actions: string[]) => {
    (PermissionService.hasBasicPermission as jest.Mock).mockImplementation(
        (_user: any, _module: string, action: string) => actions.includes(action)
    );
};

beforeEach(() => {
    allow('create', 'read', 'update', 'delete');
    (prisma.kbCategory.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.kbCategory.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.kbCategory.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.kbCategory.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'cat-1', ...data }));
    (prisma.kbCategory.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'cat-1', ...data }));
    (prisma.kbCategory.delete as jest.Mock).mockResolvedValue({ id: 'cat-1' });
    (prisma.kbArticle.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.kbArticle.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.kbArticle.count as jest.Mock).mockResolvedValue(0);
    (prisma.kbArticle.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'art-1', ...data }));
    (prisma.kbArticle.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'art-1', ...data }));
    (prisma.kbArticle.delete as jest.Mock).mockResolvedValue({ id: 'art-1' });
});

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

describe('KB categories', () => {
    it('read permission ke bina 403', async () => {
        allow('create', 'update', 'delete');
        const res = mockRes();

        await getKbCategories(req(), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.kbCategory.findMany).not.toHaveBeenCalled();
    });

    it('company-scoped list articleCount ke saath deta hai', async () => {
        (prisma.kbCategory.findMany as jest.Mock).mockResolvedValue([
            { id: 'cat-1', name: 'FAQ', slug: 'faq', _count: { articles: 3 } },
        ]);
        const res = mockRes();

        await getKbCategories(req(), res);

        expect(prisma.kbCategory.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'comp-1' },
            include: { _count: { select: { articles: true } } },
        }));
        expect(res.json).toHaveBeenCalledWith([
            { id: 'cat-1', name: 'FAQ', slug: 'faq', articleCount: 3 },
        ]);
    });

    it('name validation: missing aur length', async () => {
        const res = mockRes();

        await createKbCategory(req({ body: {} }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Category name is required' });

        await createKbCategory(req({ body: { name: 'a' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Category name must be 2-80 characters' });

        await createKbCategory(req({ body: { name: 'a'.repeat(81) } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Category name must be 2-80 characters' });
    });

    it('duplicate name Category already exists deta hai', async () => {
        (prisma.kbCategory.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-existing' });
        const res = mockRes();

        await createKbCategory(req({ body: { name: 'FAQ' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Category already exists' });
        expect(prisma.kbCategory.create).not.toHaveBeenCalled();
    });

    it('slug auto-generate hota hai aur collision par -2 lagta hai', async () => {
        (prisma.kbCategory.findUnique as jest.Mock)
            .mockResolvedValueOnce({ id: 'cat-existing' })
            .mockResolvedValueOnce(null);
        const res = mockRes();

        await createKbCategory(req({ body: { name: 'FAQ!' } }), res);

        expect(prisma.kbCategory.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ companyId: 'comp-1', name: 'FAQ!', slug: 'faq-2' }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('update slug ko touch nahi karta aur duplicate name exclude id se check hota hai', async () => {
        (prisma.kbCategory.findFirst as jest.Mock)
            .mockResolvedValueOnce({ id: 'cat-1', name: 'Old', slug: 'old' })
            .mockResolvedValueOnce(null);
        const res = mockRes();

        await updateKbCategory(req({ params: { id: 'cat-1' }, body: { name: 'Renamed' } }), res);

        expect(prisma.kbCategory.findFirst).toHaveBeenCalledWith({
            where: { companyId: 'comp-1', name: { equals: 'Renamed', mode: 'insensitive' }, id: { not: 'cat-1' } },
            select: { id: true },
        });
        const data = (prisma.kbCategory.update as jest.Mock).mock.calls[0][0].data;
        expect(data).toEqual({ name: 'Renamed' });
        expect(data.slug).toBeUndefined();
    });

    it('cross-tenant category update 404', async () => {
        const res = mockRes();

        await updateKbCategory(req({ params: { id: 'cat-x' }, body: { name: 'Renamed' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.kbCategory.update).not.toHaveBeenCalled();
    });

    it('delete company-scoped hai aur 204 deta hai', async () => {
        (prisma.kbCategory.findFirst as jest.Mock).mockResolvedValue({ id: 'cat-1' });
        const res = mockRes();

        await deleteKbCategory(req({ params: { id: 'cat-1' } }), res);

        expect(prisma.kbCategory.delete).toHaveBeenCalledWith({ where: { id: 'cat-1' } });
        expect(res.status).toHaveBeenCalledWith(204);
    });
});

// ---------------------------------------------------------------------------
// Articles
// ---------------------------------------------------------------------------

describe('KB articles', () => {
    it('create validation: title aur content required', async () => {
        const res = mockRes();

        await createKbArticle(req({ body: { content: 'Body' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Title is required' });

        await createKbArticle(req({ body: { title: 'Setup guide' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Content is required' });

        await createKbArticle(req({ body: { title: 'Setup guide', content: 'a'.repeat(50001) } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Content must be at most 50000 characters' });
    });

    it('dusri company ka categoryId 400 Category not found deta hai', async () => {
        const res = mockRes();

        await createKbArticle(req({ body: { title: 'Setup guide', content: 'Body', categoryId: 'cat-foreign' } }), res);

        expect(prisma.kbCategory.findFirst).toHaveBeenCalledWith({
            where: { id: 'cat-foreign', companyId: 'comp-1' },
            select: { id: true },
        });
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Category not found' });
        expect(prisma.kbArticle.create).not.toHaveBeenCalled();
    });

    it('published article publishedAt set karta hai, draft null', async () => {
        const res = mockRes();

        await createKbArticle(req({ body: { title: 'Setup guide', content: 'Body', status: 'published' } }), res);
        let data = (prisma.kbArticle.create as jest.Mock).mock.calls[0][0].data;
        expect(data.publishedAt).toBeInstanceOf(Date);
        expect(data.authorId).toBe('user-1');

        await createKbArticle(req({ body: { title: 'Draft guide', content: 'Body' } }), res);
        data = (prisma.kbArticle.create as jest.Mock).mock.calls[1][0].data;
        expect(data.status).toBe('draft');
        expect(data.publishedAt).toBeNull();
    });

    it('article slug collision par -2 suffix hota hai', async () => {
        (prisma.kbArticle.findUnique as jest.Mock)
            .mockResolvedValueOnce({ id: 'art-existing' })
            .mockResolvedValueOnce(null);
        const res = mockRes();

        await createKbArticle(req({ body: { title: 'Setup guide', content: 'Body' } }), res);

        expect(prisma.kbArticle.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ slug: 'setup-guide-2' }),
        });
    });

    it('list filters + pagination + envelope deta hai aur content select nahi karta', async () => {
        (prisma.kbArticle.findMany as jest.Mock).mockResolvedValue([{ id: 'art-1', title: 'T' }]);
        (prisma.kbArticle.count as jest.Mock).mockResolvedValue(11);
        const res = mockRes();

        await getKbArticles(req({
            query: { status: 'published', categoryId: 'cat-1', q: '  setup  ', page: '2', pageSize: '5' },
        }), res);

        const call = (prisma.kbArticle.findMany as jest.Mock).mock.calls[0][0];
        expect(call.where.companyId).toBe('comp-1');
        expect(call.where.status).toBe('published');
        expect(call.where.categoryId).toBe('cat-1');
        expect(call.where.OR).toEqual([
            { title: { contains: 'setup', mode: 'insensitive' } },
            { excerpt: { contains: 'setup', mode: 'insensitive' } },
        ]);
        expect(call.skip).toBe(5);
        expect(call.take).toBe(5);
        expect(call.select.content).toBeUndefined();
        expect(res.json).toHaveBeenCalledWith({ data: [{ id: 'art-1', title: 'T' }], total: 11, page: 2, pageSize: 5 });
    });

    it('invalid pageSize 400 deta hai', async () => {
        const res = mockRes();

        await getKbArticles(req({ query: { pageSize: '0' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid page or pageSize' });
    });

    it('cross-tenant article detail 404 Article not found', async () => {
        const res = mockRes();

        await getKbArticleById(req({ params: { id: 'art-x' } }), res);

        expect(prisma.kbArticle.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'art-x', companyId: 'comp-1' },
        }));
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Article not found' });
    });

    it('update: slug stable, pehli publish publishedAt set, dobara publish history preserve', async () => {
        (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue({ id: 'art-1', publishedAt: null });
        const res = mockRes();

        await updateKbArticle(req({ params: { id: 'art-1' }, body: { title: 'Renamed', status: 'published' } }), res);

        const firstData = (prisma.kbArticle.update as jest.Mock).mock.calls[0][0].data;
        expect(firstData.publishedAt).toBeInstanceOf(Date);
        expect(firstData.slug).toBeUndefined();

        (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue({ id: 'art-1', publishedAt: new Date('2026-12-01') });
        await updateKbArticle(req({ params: { id: 'art-1' }, body: { status: 'published' } }), res);

        const secondData = (prisma.kbArticle.update as jest.Mock).mock.calls[1][0].data;
        expect(secondData.publishedAt).toBeUndefined();
    });

    it('unpublish publishedAt clear nahi karta', async () => {
        const publishedAt = new Date('2026-12-01');
        (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue({ id: 'art-1', publishedAt });
        const res = mockRes();

        await updateKbArticle(req({ params: { id: 'art-1' }, body: { status: 'draft' } }), res);

        const data = (prisma.kbArticle.update as jest.Mock).mock.calls[0][0].data;
        expect(data.status).toBe('draft');
        expect(data.publishedAt).toBeUndefined();
    });

    it('delete 204 aur cross-tenant 404', async () => {
        const res = mockRes();

        await deleteKbArticle(req({ params: { id: 'art-x' } }), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.kbArticle.delete).not.toHaveBeenCalled();

        (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue({ id: 'art-1' });
        await deleteKbArticle(req({ params: { id: 'art-1' } }), res);
        expect(prisma.kbArticle.delete).toHaveBeenCalledWith({ where: { id: 'art-1' } });
        expect(res.status).toHaveBeenCalledWith(204);
    });

    it('har action apni permission maangta hai', async () => {
        allow('read');
        const res = mockRes();

        await createKbArticle(req({ body: { title: 'Setup guide', content: 'Body' } }), res);
        expect(res.status).toHaveBeenCalledWith(403);

        await updateKbArticle(req({ params: { id: 'art-1' }, body: {} }), res);
        expect(res.status).toHaveBeenCalledWith(403);

        await deleteKbArticle(req({ params: { id: 'art-1' } }), res);
        expect(res.status).toHaveBeenCalledWith(403);
    });
});
