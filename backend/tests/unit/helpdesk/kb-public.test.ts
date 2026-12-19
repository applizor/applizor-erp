import prisma from '@/prisma/client';
import {
    getPublicKbArticleBySlug,
    getPublicKbArticles,
    getPublicKbCategories,
} from '@/controllers/kb.controller';

// D6-B10: public help center read (§5.4) - sirf published + isPublicForPortal,
// active company/categories, views best-effort.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findFirst: jest.fn() },
        kbCategory: { findMany: jest.fn() },
        kbArticle: {
            findMany: jest.fn(),
            findFirst: jest.fn(),
            count: jest.fn(),
            update: jest.fn(),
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
    return res;
};

const req = (overrides: any = {}) => ({
    params: { companyId: 'comp-1' },
    query: {},
    ...overrides,
} as any);

beforeEach(() => {
    (prisma.company.findFirst as jest.Mock).mockResolvedValue({ id: 'comp-1' });
    (prisma.kbCategory.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.kbArticle.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.kbArticle.count as jest.Mock).mockResolvedValue(0);
    (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.kbArticle.update as jest.Mock).mockResolvedValue({ views: 6 });
});

describe('public help center', () => {
    it('missing/inactive company par 404 Help center not found', async () => {
        (prisma.company.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await getPublicKbCategories(req(), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Help center not found' });

        await getPublicKbArticles(req(), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Help center not found' });

        await getPublicKbArticleBySlug(req({ params: { companyId: 'comp-1', slug: 'x' } }), res);
        expect(res.json).toHaveBeenLastCalledWith({ error: 'Help center not found' });
        expect(prisma.kbCategory.findMany).not.toHaveBeenCalled();
    });

    it('categories sirf active ones, exact select ke saath deta hai', async () => {
        (prisma.kbCategory.findMany as jest.Mock).mockResolvedValue([
            { id: 'cat-1', name: 'FAQ', slug: 'faq', description: null, sortOrder: 0 },
        ]);
        const res = mockRes();

        await getPublicKbCategories(req(), res);

        expect(prisma.company.findFirst).toHaveBeenCalledWith({ where: { id: 'comp-1', isActive: true }, select: { id: true } });
        expect(prisma.kbCategory.findMany).toHaveBeenCalledWith({
            where: { companyId: 'comp-1', isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            select: { id: true, name: true, slug: true, description: true, sortOrder: true },
        });
        expect(res.json).toHaveBeenCalledWith([expect.objectContaining({ id: 'cat-1' })]);
    });

    it('article list sirf published + isPublicForPortal fetch karta hai (envelope)', async () => {
        (prisma.kbArticle.findMany as jest.Mock).mockResolvedValue([{ id: 'art-1', title: 'Setup' }]);
        (prisma.kbArticle.count as jest.Mock).mockResolvedValue(1);
        const res = mockRes();

        await getPublicKbArticles(req({ query: { page: '1', pageSize: '10' } }), res);

        const call = (prisma.kbArticle.findMany as jest.Mock).mock.calls[0][0];
        expect(call.where).toEqual({ companyId: 'comp-1', status: 'published', isPublicForPortal: true });
        expect(call.select.content).toBeUndefined();
        expect(res.json).toHaveBeenCalledWith({
            data: [{ id: 'art-1', title: 'Setup' }], total: 1, page: 1, pageSize: 10,
        });
    });

    it('category aur q filters AND ke andar lagte hain', async () => {
        const res = mockRes();

        await getPublicKbArticles(req({ query: { category: 'faq', q: '  printer  ' } }), res);

        const where = (prisma.kbArticle.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.AND).toEqual([
            { OR: [{ categoryId: 'faq' }, { category: { slug: 'faq' } }] },
            {
                OR: [
                    { title: { contains: 'printer', mode: 'insensitive' } },
                    { excerpt: { contains: 'printer', mode: 'insensitive' } },
                ],
            },
        ]);
    });

    it('invalid pageSize 400 deta hai', async () => {
        const res = mockRes();

        await getPublicKbArticles(req({ query: { pageSize: '101' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid page or pageSize' });
    });

    it('draft/non-public article 404 Article not found (existence leak nahi)', async () => {
        const res = mockRes();

        await getPublicKbArticleBySlug(req({ params: { companyId: 'comp-1', slug: 'draft' } }), res);

        expect(prisma.kbArticle.findFirst).toHaveBeenCalledWith({
            where: { companyId: 'comp-1', slug: 'draft', status: 'published', isPublicForPortal: true },
            include: { category: { select: { id: true, name: true, slug: true } } },
        });
        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Article not found' });
    });

    it('detail views increment karta hai aur frozen fields deta hai', async () => {
        (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue({
            id: 'art-1',
            title: 'Setup',
            slug: 'setup',
            excerpt: 'E',
            content: 'Body',
            views: 5,
            publishedAt: new Date('2026-12-01'),
            category: { id: 'cat-1', name: 'FAQ', slug: 'faq' },
        });
        const res = mockRes();

        await getPublicKbArticleBySlug(req({ params: { companyId: 'comp-1', slug: 'setup' } }), res);

        expect(prisma.kbArticle.update).toHaveBeenCalledWith({
            where: { id: 'art-1' },
            data: { views: { increment: 1 } },
            select: { views: true },
        });
        expect(res.json).toHaveBeenCalledWith({
            id: 'art-1',
            title: 'Setup',
            slug: 'setup',
            excerpt: 'E',
            content: 'Body',
            category: { id: 'cat-1', name: 'FAQ', slug: 'faq' },
            views: 6,
            publishedAt: new Date('2026-12-01'),
        });
    });

    it('views increment fail ho to bhi request succeed hoti hai (best-effort)', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        (prisma.kbArticle.findFirst as jest.Mock).mockResolvedValue({
            id: 'art-1', title: 'Setup', slug: 'setup', excerpt: null, content: 'Body',
            views: 5, publishedAt: null, category: null,
        });
        (prisma.kbArticle.update as jest.Mock).mockRejectedValue(new Error('db down'));
        const res = mockRes();

        await getPublicKbArticleBySlug(req({ params: { companyId: 'comp-1', slug: 'setup' } }), res);

        expect(res.status).not.toHaveBeenCalled();
        expect((res.json as jest.Mock).mock.calls[0][0].views).toBe(5);
        expect(warn).toHaveBeenCalled();
        warn.mockRestore();
    });
});
