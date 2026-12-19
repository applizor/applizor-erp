import { Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';

/**
 * D6-B9: knowledge base staff CRUD (spec §5.4, module `KnowledgeBase`).
 *
 * Slug rules (§3.7 / §6.5): create par slugify + `-2`, `-3`… suffix (max 80);
 * rename par slug stable rehta hai. Content plain text hai.
 */

const KB_MODULE = 'KnowledgeBase';
const MAX_SLUG_LENGTH = 80;
const ARTICLE_STATUSES = ['draft', 'published'];

const hasKbPermission = (user: any, action: 'create' | 'read' | 'update' | 'delete') =>
    PermissionService.hasBasicPermission(user, KB_MODULE, action);

const slugify = (value: string): string => {
    const slug = String(value || '')
        .toLowerCase()
        .normalize('NFKD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, MAX_SLUG_LENGTH);
    return slug || 'item';
};

/** Unique slug: base, base-2, base-3… (max 80 chars). */
const uniqueSlug = async (base: string, exists: (slug: string) => Promise<boolean>): Promise<string> => {
    let candidate = base;
    let suffix = 2;
    while (await exists(candidate)) {
        const suffixText = `-${suffix++}`;
        candidate = `${base.slice(0, MAX_SLUG_LENGTH - suffixText.length)}${suffixText}`;
    }
    return candidate;
};

const parsePagination = (query: any): { page: number; pageSize: number } | null => {
    const parse = (value: unknown, fallback: number): number | null => {
        if (value === undefined || value === '') return fallback;
        const parsed = Number(value);
        return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
    };
    const page = parse(query?.page, 1);
    const pageSize = parse(query?.pageSize, 20);
    if (page === null || pageSize === null || pageSize > 100) return null;
    return { page, pageSize };
};

const optionalString = (value: unknown): value is string | undefined | null =>
    value === undefined || value === null || typeof value === 'string';

// ---------------------------------------------------------------------------
// Categories
// ---------------------------------------------------------------------------

const categoryExistsByName = async (companyId: string, name: string, excludeId?: string) => {
    const existing = await prisma.kbCategory.findFirst({
        where: {
            companyId,
            name: { equals: name, mode: 'insensitive' },
            ...(excludeId ? { id: { not: excludeId } } : {}),
        },
        select: { id: true },
    });
    return Boolean(existing);
};

const validateCategoryInput = (body: any, { partial }: { partial: boolean }): string | null => {
    const { name, description, sortOrder, isActive } = body || {};

    if (!partial || name !== undefined) {
        if (typeof name !== 'string' || name.trim().length === 0) return 'Category name is required';
        if (name.length < 2 || name.length > 80) return 'Category name must be 2-80 characters';
    }
    if (description !== undefined && (!optionalString(description) || (description?.length ?? 0) > 300)) {
        return 'Category description must be at most 300 characters';
    }
    if (sortOrder !== undefined && (!Number.isInteger(sortOrder) || sortOrder < 0 || sortOrder > 9999)) {
        return 'Invalid sort order';
    }
    if (isActive !== undefined && typeof isActive !== 'boolean') return 'isActive must be a boolean';
    return null;
};

export const getKbCategories = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        if (!hasKbPermission(user, 'read')) return res.status(403).json({ error: 'Access denied' });

        const categories = await prisma.kbCategory.findMany({
            where: { companyId: user.companyId },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            include: { _count: { select: { articles: true } } },
        });

        res.json(categories.map(({ _count, ...category }: any) => ({
            ...category,
            articleCount: _count?.articles ?? 0,
        })));
    } catch (error) {
        console.error('Get KB Categories Error:', error);
        res.status(500).json({ error: 'Failed to fetch categories' });
    }
};

export const createKbCategory = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        if (!hasKbPermission(user, 'create')) return res.status(403).json({ error: 'Access denied' });

        const validationError = validateCategoryInput(req.body, { partial: false });
        if (validationError) return res.status(400).json({ error: validationError });

        const { name, description, sortOrder, isActive } = req.body;
        if (await categoryExistsByName(user.companyId, name)) {
            return res.status(400).json({ error: 'Category already exists' });
        }

        const slug = await uniqueSlug(slugify(name), (candidate) =>
            prisma.kbCategory
                .findUnique({ where: { companyId_slug: { companyId: user.companyId, slug: candidate } }, select: { id: true } })
                .then(Boolean)
        );

        const category = await prisma.kbCategory.create({
            data: {
                companyId: user.companyId,
                name,
                slug,
                description: description ?? null,
                sortOrder: sortOrder ?? 0,
                isActive: isActive ?? true,
            },
        });

        res.status(201).json(category);
    } catch (error) {
        console.error('Create KB Category Error:', error);
        res.status(500).json({ error: 'Failed to create category' });
    }
};

export const updateKbCategory = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { id } = req.params;
        if (!hasKbPermission(user, 'update')) return res.status(403).json({ error: 'Access denied' });

        const existing = await prisma.kbCategory.findFirst({ where: { id, companyId: user.companyId } });
        if (!existing) return res.status(404).json({ error: 'Category not found' });

        const validationError = validateCategoryInput(req.body, { partial: true });
        if (validationError) return res.status(400).json({ error: validationError });

        const { name, description, sortOrder, isActive } = req.body || {};
        if (name !== undefined && await categoryExistsByName(user.companyId, name, id)) {
            return res.status(400).json({ error: 'Category already exists' });
        }

        // §3.7: rename par slug kabhi nahi badalta.
        const category = await prisma.kbCategory.update({
            where: { id },
            data: {
                ...(name !== undefined ? { name } : {}),
                ...(description !== undefined ? { description } : {}),
                ...(sortOrder !== undefined ? { sortOrder } : {}),
                ...(isActive !== undefined ? { isActive } : {}),
            },
        });

        res.json(category);
    } catch (error) {
        console.error('Update KB Category Error:', error);
        res.status(500).json({ error: 'Failed to update category' });
    }
};

export const deleteKbCategory = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { id } = req.params;
        if (!hasKbPermission(user, 'delete')) return res.status(403).json({ error: 'Access denied' });

        const existing = await prisma.kbCategory.findFirst({ where: { id, companyId: user.companyId } });
        if (!existing) return res.status(404).json({ error: 'Category not found' });

        // Articles rehte hain; FK (onDelete: SetNull) categoryId null kar deta hai.
        await prisma.kbCategory.delete({ where: { id } });

        res.status(204).send();
    } catch (error) {
        console.error('Delete KB Category Error:', error);
        res.status(500).json({ error: 'Failed to delete category' });
    }
};

// ---------------------------------------------------------------------------
// Articles
// ---------------------------------------------------------------------------

const validateArticleInput = (body: any, { partial }: { partial: boolean }): string | null => {
    const { title, excerpt, content, status } = body || {};

    if (!partial || title !== undefined) {
        if (typeof title !== 'string' || title.trim().length === 0) return 'Title is required';
        if (title.length < 3 || title.length > 200) return 'Title must be 3-200 characters';
    }
    if (excerpt !== undefined && (!optionalString(excerpt) || (excerpt?.length ?? 0) > 300)) {
        return 'Excerpt must be at most 300 characters';
    }
    if (!partial || content !== undefined) {
        if (typeof content !== 'string' || content.trim().length === 0) return 'Content is required';
        if (content.length > 50000) return 'Content must be at most 50000 characters';
    }
    if (status !== undefined && !ARTICLE_STATUSES.includes(status)) return 'Invalid status';
    return null;
};

export const getKbArticles = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        if (!hasKbPermission(user, 'read')) return res.status(403).json({ error: 'Access denied' });

        const pagination = parsePagination(req.query);
        if (!pagination) return res.status(400).json({ error: 'Invalid page or pageSize' });
        const { page, pageSize } = pagination;

        const { status, categoryId, q } = req.query as Record<string, unknown>;
        const where: any = { companyId: user.companyId };
        if (typeof status === 'string' && status) where.status = status;
        if (typeof categoryId === 'string' && categoryId) where.categoryId = categoryId;
        if (typeof q === 'string' && q.trim()) {
            const search = q.trim().slice(0, 100);
            where.OR = [
                { title: { contains: search, mode: 'insensitive' } },
                { excerpt: { contains: search, mode: 'insensitive' } },
            ];
        }

        const [total, data] = await Promise.all([
            prisma.kbArticle.count({ where }),
            prisma.kbArticle.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * pageSize,
                take: pageSize,
                // List me content nahi (payload heavy).
                select: {
                    id: true,
                    companyId: true,
                    categoryId: true,
                    title: true,
                    slug: true,
                    excerpt: true,
                    status: true,
                    isPublicForPortal: true,
                    authorId: true,
                    views: true,
                    publishedAt: true,
                    createdAt: true,
                    updatedAt: true,
                },
            }),
        ]);

        res.json({ data, total, page, pageSize });
    } catch (error) {
        console.error('Get KB Articles Error:', error);
        res.status(500).json({ error: 'Failed to fetch articles' });
    }
};

export const createKbArticle = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        if (!hasKbPermission(user, 'create')) return res.status(403).json({ error: 'Access denied' });

        const validationError = validateArticleInput(req.body, { partial: false });
        if (validationError) return res.status(400).json({ error: validationError });

        const { title, categoryId, excerpt, content, status, isPublicForPortal } = req.body;
        if (categoryId !== undefined && categoryId !== null) {
            const category = await prisma.kbCategory.findFirst({
                where: { id: String(categoryId), companyId: user.companyId },
                select: { id: true },
            });
            if (!category) return res.status(400).json({ error: 'Category not found' });
        }
        if (isPublicForPortal !== undefined && typeof isPublicForPortal !== 'boolean') {
            return res.status(400).json({ error: 'isPublicForPortal must be a boolean' });
        }

        const articleStatus = status || 'draft';
        const slug = await uniqueSlug(slugify(title), (candidate) =>
            prisma.kbArticle
                .findUnique({ where: { companyId_slug: { companyId: user.companyId, slug: candidate } }, select: { id: true } })
                .then(Boolean)
        );

        const article = await prisma.kbArticle.create({
            data: {
                companyId: user.companyId,
                categoryId: categoryId ?? null,
                title,
                slug,
                excerpt: excerpt ?? null,
                content,
                status: articleStatus,
                isPublicForPortal: isPublicForPortal ?? true,
                authorId: user.id,
                publishedAt: articleStatus === 'published' ? new Date() : null,
            },
        });

        res.status(201).json(article);
    } catch (error) {
        console.error('Create KB Article Error:', error);
        res.status(500).json({ error: 'Failed to create article' });
    }
};

export const getKbArticleById = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        if (!hasKbPermission(user, 'read')) return res.status(403).json({ error: 'Access denied' });

        const article = await prisma.kbArticle.findFirst({
            where: { id: req.params.id, companyId: user.companyId },
            include: { category: { select: { id: true, name: true, slug: true } } },
        });
        if (!article) return res.status(404).json({ error: 'Article not found' });

        res.json(article);
    } catch (error) {
        console.error('Get KB Article Error:', error);
        res.status(500).json({ error: 'Failed to fetch article' });
    }
};

export const updateKbArticle = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { id } = req.params;
        if (!hasKbPermission(user, 'update')) return res.status(403).json({ error: 'Access denied' });

        const existing = await prisma.kbArticle.findFirst({ where: { id, companyId: user.companyId } });
        if (!existing) return res.status(404).json({ error: 'Article not found' });

        const validationError = validateArticleInput(req.body, { partial: true });
        if (validationError) return res.status(400).json({ error: validationError });

        const { title, categoryId, excerpt, content, status, isPublicForPortal } = req.body || {};
        if (categoryId !== undefined && categoryId !== null) {
            const category = await prisma.kbCategory.findFirst({
                where: { id: String(categoryId), companyId: user.companyId },
                select: { id: true },
            });
            if (!category) return res.status(400).json({ error: 'Category not found' });
        }
        if (isPublicForPortal !== undefined && typeof isPublicForPortal !== 'boolean') {
            return res.status(400).json({ error: 'isPublicForPortal must be a boolean' });
        }

        // §6.5: publish/unpublish publishedAt history preserve karta hai (sirf pehli publish set karti hai).
        const publishedAt = status === 'published' && !existing.publishedAt ? new Date() : undefined;

        // slug kabhi nahi badalta (rename par bhi stable).
        const article = await prisma.kbArticle.update({
            where: { id },
            data: {
                ...(title !== undefined ? { title } : {}),
                ...(categoryId !== undefined ? { categoryId } : {}),
                ...(excerpt !== undefined ? { excerpt } : {}),
                ...(content !== undefined ? { content } : {}),
                ...(status !== undefined ? { status } : {}),
                ...(isPublicForPortal !== undefined ? { isPublicForPortal } : {}),
                ...(publishedAt !== undefined ? { publishedAt } : {}),
            },
        });

        res.json(article);
    } catch (error) {
        console.error('Update KB Article Error:', error);
        res.status(500).json({ error: 'Failed to update article' });
    }
};

export const deleteKbArticle = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { id } = req.params;
        if (!hasKbPermission(user, 'delete')) return res.status(403).json({ error: 'Access denied' });

        const existing = await prisma.kbArticle.findFirst({ where: { id, companyId: user.companyId } });
        if (!existing) return res.status(404).json({ error: 'Article not found' });

        await prisma.kbArticle.delete({ where: { id } });

        res.status(204).send();
    } catch (error) {
        console.error('Delete KB Article Error:', error);
        res.status(500).json({ error: 'Failed to delete article' });
    }
};

// ---------------------------------------------------------------------------
// Public help center (D6-B10, spec §5.4) - no auth, rate-limited in routes.
// Sirf published + isPublicForPortal articles, active company/categories.
// ---------------------------------------------------------------------------

const PUBLIC_ARTICLE_LIST_SELECT = {
    id: true,
    title: true,
    slug: true,
    excerpt: true,
    categoryId: true,
    views: true,
    publishedAt: true,
} as const;

const findActiveCompany = async (companyId: string) =>
    prisma.company.findFirst({ where: { id: companyId, isActive: true }, select: { id: true } });

export const getPublicKbCategories = async (req: AuthRequest, res: Response) => {
    try {
        const { companyId } = req.params;

        if (!await findActiveCompany(companyId)) {
            return res.status(404).json({ error: 'Help center not found' });
        }

        const categories = await prisma.kbCategory.findMany({
            where: { companyId, isActive: true },
            orderBy: [{ sortOrder: 'asc' }, { name: 'asc' }],
            select: { id: true, name: true, slug: true, description: true, sortOrder: true },
        });

        res.json(categories);
    } catch (error) {
        console.error('Get Public KB Categories Error:', error);
        res.status(500).json({ error: 'Failed to fetch categories' });
    }
};

export const getPublicKbArticles = async (req: AuthRequest, res: Response) => {
    try {
        const { companyId } = req.params;

        if (!await findActiveCompany(companyId)) {
            return res.status(404).json({ error: 'Help center not found' });
        }

        const pagination = parsePagination(req.query);
        if (!pagination) return res.status(400).json({ error: 'Invalid page or pageSize' });
        const { page, pageSize } = pagination;

        const { category, q } = req.query as Record<string, unknown>;
        const where: any = { companyId, status: 'published', isPublicForPortal: true };

        const andConditions: any[] = [];
        if (typeof category === 'string' && category) {
            // Slug public identifier hai; id bhi accept (dono company-scoped where ke andar).
            andConditions.push({ OR: [{ categoryId: category }, { category: { slug: category } }] });
        }
        if (typeof q === 'string' && q.trim()) {
            const search = q.trim().slice(0, 100);
            andConditions.push({
                OR: [
                    { title: { contains: search, mode: 'insensitive' } },
                    { excerpt: { contains: search, mode: 'insensitive' } },
                ],
            });
        }
        if (andConditions.length) where.AND = andConditions;

        const [total, data] = await Promise.all([
            prisma.kbArticle.count({ where }),
            prisma.kbArticle.findMany({
                where,
                orderBy: { publishedAt: 'desc' },
                skip: (page - 1) * pageSize,
                take: pageSize,
                select: PUBLIC_ARTICLE_LIST_SELECT,
            }),
        ]);

        res.json({ data, total, page, pageSize });
    } catch (error) {
        console.error('Get Public KB Articles Error:', error);
        res.status(500).json({ error: 'Failed to fetch articles' });
    }
};

export const getPublicKbArticleBySlug = async (req: AuthRequest, res: Response) => {
    try {
        const { companyId, slug } = req.params;

        if (!await findActiveCompany(companyId)) {
            return res.status(404).json({ error: 'Help center not found' });
        }

        const article = await prisma.kbArticle.findFirst({
            where: { companyId, slug, status: 'published', isPublicForPortal: true },
            include: { category: { select: { id: true, name: true, slug: true } } },
        });
        if (!article) return res.status(404).json({ error: 'Article not found' });

        // views best-effort: failure request ko kabhi fail nahi karta (§6.5).
        let views = article.views;
        try {
            const updated = await prisma.kbArticle.update({
                where: { id: article.id },
                data: { views: { increment: 1 } },
                select: { views: true },
            });
            views = updated.views;
        } catch (viewError) {
            console.warn('KB view increment failed:', viewError);
        }

        res.json({
            id: article.id,
            title: article.title,
            slug: article.slug,
            excerpt: article.excerpt,
            content: article.content,
            category: article.category,
            views,
            publishedAt: article.publishedAt,
        });
    } catch (error) {
        console.error('Get Public KB Article Error:', error);
        res.status(500).json({ error: 'Failed to fetch article' });
    }
};
