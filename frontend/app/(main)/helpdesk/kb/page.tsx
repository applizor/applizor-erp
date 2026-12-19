'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import {
    BookOpen,
    FileText,
    FolderOpen,
    Pencil,
    Plus,
    RotateCcw,
    Search,
    Trash2,
} from 'lucide-react';
import PageHeader from '@/components/ui/PageHeader';
import AccessDenied from '@/components/AccessDenied';
import { Pagination } from '@/components/ui/Pagination';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { TableRowSkeleton } from '@/components/ui/Skeleton';
import {
    MobileCard,
    MobileCardActions,
    MobileCardField,
    MobileCardFields,
    MobileCardHeader,
    MobileCardList,
    MobileCardSkeleton,
} from '@/components/ui/MobileCardList';
import { usePermission } from '@/hooks/usePermission';
import { useConfirm } from '@/hooks/useConfirm';
import { useToast } from '@/hooks/useToast';
import { formatDate } from '@/lib/format';
import api from '@/lib/api';
import { KbCategoryDialog, KbCategoryFormValues } from '@/components/helpdesk/KbCategoryDialog';
import { KbArticleDialog, KbArticleFormValues } from '@/components/helpdesk/KbArticleDialog';

/**
 * D6-U6: `/helpdesk/kb` staff knowledge-base management (spec §9.4).
 *
 * Two tabs share one page gate (`KnowledgeBase.read`); every mutating
 * control is additionally gated by `KnowledgeBase.create|update|delete`.
 * The backend (D6-B9) is the security boundary - these gates only shape the
 * UI. Shapes below mirror backend/src/controllers/kb.controller.ts.
 */

// ---------------------------------------------------------------------------
// API contract shapes (spec §5.4)
// ---------------------------------------------------------------------------

interface KbCategory {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    sortOrder: number;
    isActive: boolean;
    articleCount?: number;
    createdAt?: string;
    updatedAt?: string;
}

interface KbArticleSummary {
    id: string;
    categoryId: string | null;
    title: string;
    slug: string;
    excerpt: string | null;
    status: string;
    isPublicForPortal: boolean;
    views: number;
    publishedAt: string | null;
    createdAt: string;
    updatedAt: string;
}

interface KbArticleDetail extends KbArticleSummary {
    content: string;
    category?: { id: string; name: string; slug: string } | null;
}

interface KbArticleListResponse {
    data: KbArticleSummary[];
    total: number;
    page: number;
    pageSize: number;
}

interface KbArticleListParams {
    status?: string;
    categoryId?: string;
    q?: string;
    page?: number;
    pageSize?: number;
}

interface KbCategoryInput {
    name: string;
    description: string | null;
    sortOrder: number;
    isActive: boolean;
}

interface KbArticleInput {
    title: string;
    categoryId: string | null;
    excerpt: string | null;
    content: string;
    status: 'draft' | 'published';
    isPublicForPortal: boolean;
}

/** Same shared axios client as every other page (Bearer token + 401 handling). */
const kbApi = {
    listCategories: (): Promise<KbCategory[]> =>
        api.get<KbCategory[]>('/kb/categories').then((res) => res.data),
    createCategory: (input: KbCategoryInput): Promise<KbCategory> =>
        api.post<KbCategory>('/kb/categories', input).then((res) => res.data),
    updateCategory: (id: string, input: Partial<KbCategoryInput>): Promise<KbCategory> =>
        api.put<KbCategory>(`/kb/categories/${id}`, input).then((res) => res.data),
    deleteCategory: (id: string): Promise<void> =>
        api.delete(`/kb/categories/${id}`).then(() => undefined),
    listArticles: (params: KbArticleListParams): Promise<KbArticleListResponse> =>
        api.get<KbArticleListResponse>('/kb/articles', { params }).then((res) => res.data),
    getArticle: (id: string): Promise<KbArticleDetail> =>
        api.get<KbArticleDetail>(`/kb/articles/${id}`).then((res) => res.data),
    createArticle: (input: KbArticleInput): Promise<KbArticleDetail> =>
        api.post<KbArticleDetail>('/kb/articles', input).then((res) => res.data),
    updateArticle: (id: string, input: Partial<KbArticleInput>): Promise<KbArticleDetail> =>
        api.put<KbArticleDetail>(`/kb/articles/${id}`, input).then((res) => res.data),
    deleteArticle: (id: string): Promise<void> =>
        api.delete(`/kb/articles/${id}`).then(() => undefined),
};

// ---------------------------------------------------------------------------
// Badges: token background + dot + text label (never color-only).
// ---------------------------------------------------------------------------

function ArticleStatusBadge({ status }: { status: string }) {
    const published = status === 'published';
    return (
        <span
            className={`ent-badge inline-flex items-center gap-1.5 ${
                published ? 'ent-badge-success' : 'ent-badge-neutral'
            }`}
        >
            <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                    published ? 'bg-emerald-500' : 'bg-slate-400'
                }`}
                aria-hidden="true"
            />
            {published ? 'Published' : 'Draft'}
        </span>
    );
}

function CategoryStatusBadge({ active }: { active: boolean }) {
    return (
        <span
            className={`ent-badge inline-flex items-center gap-1.5 ${
                active ? 'ent-badge-success' : 'ent-badge-neutral'
            }`}
        >
            <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${active ? 'bg-emerald-500' : 'bg-slate-400'}`}
                aria-hidden="true"
            />
            {active ? 'Active' : 'Inactive'}
        </span>
    );
}

function VisibilityBadge({ isPublic }: { isPublic: boolean }) {
    return (
        <span
            className={`ent-badge inline-flex items-center gap-1.5 ${
                isPublic ? 'ent-badge-info' : 'ent-badge-neutral'
            }`}
        >
            <span
                className={`h-1.5 w-1.5 shrink-0 rounded-full ${isPublic ? 'bg-sky-500' : 'bg-slate-400'}`}
                aria-hidden="true"
            />
            {isPublic ? 'Portal' : 'Staff only'}
        </span>
    );
}

// ---------------------------------------------------------------------------
// Page constants
// ---------------------------------------------------------------------------

const PAGE_SIZE_OPTIONS = [10, 20, 50, 100];

const TABS = [
    { key: 'categories', label: 'Categories', icon: FolderOpen },
    { key: 'articles', label: 'Articles', icon: FileText },
] as const;

type TabKey = (typeof TABS)[number]['key'];

interface ArticleFilters {
    status: string;
    categoryId: string;
    q: string;
}

const DEFAULT_ARTICLE_FILTERS: ArticleFilters = { status: '', categoryId: '', q: '' };

const iconButtonClass =
    'inline-flex rounded-md p-1.5 text-slate-400 transition-colors disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1';

const mobileActionClass =
    'rounded-md border px-2.5 py-1.5 text-[9px] font-black uppercase tracking-widest disabled:cursor-not-allowed disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1';

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export default function KnowledgeBasePage() {
    const { can } = usePermission();
    const canRead = can('KnowledgeBase', 'read');
    const canCreate = can('KnowledgeBase', 'create');
    const canUpdate = can('KnowledgeBase', 'update');
    const canDelete = can('KnowledgeBase', 'delete');
    const toast = useToast();
    const { confirm } = useConfirm();

    const [activeTab, setActiveTab] = useState<TabKey>('categories');

    // Categories are shared by both tabs: article filter, dialog select,
    // and the category-name lookup on article rows.
    const [categories, setCategories] = useState<KbCategory[]>([]);
    const [categoriesLoading, setCategoriesLoading] = useState(true);
    const [categoriesError, setCategoriesError] = useState('');
    const [categoriesReloadKey, setCategoriesReloadKey] = useState(0);

    // Articles (paginated envelope).
    const [articleFilters, setArticleFilters] = useState<ArticleFilters>(DEFAULT_ARTICLE_FILTERS);
    const [articleSearch, setArticleSearch] = useState('');
    const [articlesPage, setArticlesPage] = useState(1);
    const [articlesPageSize, setArticlesPageSize] = useState(20);
    const [articlesResult, setArticlesResult] = useState<KbArticleListResponse | null>(null);
    const [articlesLoading, setArticlesLoading] = useState(true);
    const [articlesError, setArticlesError] = useState('');
    const [articlesReloadKey, setArticlesReloadKey] = useState(0);

    // Dialogs + per-row pending states.
    const [categoryDialogOpen, setCategoryDialogOpen] = useState(false);
    const [editingCategory, setEditingCategory] = useState<KbCategory | null>(null);
    const [articleDialogOpen, setArticleDialogOpen] = useState(false);
    const [editingArticle, setEditingArticle] = useState<KbArticleDetail | null>(null);
    const [loadingArticleId, setLoadingArticleId] = useState<string | null>(null);
    const [deletingId, setDeletingId] = useState<string | null>(null);

    const reloadCategories = useCallback(() => setCategoriesReloadKey((key) => key + 1), []);
    const reloadArticles = useCallback(() => setArticlesReloadKey((key) => key + 1), []);

    // Categories load (staff endpoint, company-scoped server-side).
    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;

        const load = async () => {
            setCategoriesLoading(true);
            setCategoriesError('');
            try {
                const rows = await kbApi.listCategories();
                if (!cancelled) setCategories(rows);
            } catch (err: any) {
                if (!cancelled) {
                    setCategories([]);
                    setCategoriesError(err?.response?.data?.error || 'Failed to load categories');
                }
            } finally {
                if (!cancelled) setCategoriesLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [categoriesReloadKey, canRead]);

    // Articles load: envelope `{ data, total, page, pageSize }`.
    useEffect(() => {
        if (!canRead) return;
        let cancelled = false;

        const load = async () => {
            setArticlesLoading(true);
            setArticlesError('');
            try {
                const response = await kbApi.listArticles({
                    status: articleFilters.status || undefined,
                    categoryId: articleFilters.categoryId || undefined,
                    q: articleFilters.q.trim() || undefined,
                    page: articlesPage,
                    pageSize: articlesPageSize,
                });
                if (!cancelled) {
                    setArticlesResult(response);
                    // Filters can leave the page past the last result page.
                    if (response.data.length === 0 && response.page > 1) setArticlesPage(1);
                }
            } catch (err: any) {
                if (!cancelled) {
                    setArticlesResult(null);
                    setArticlesError(err?.response?.data?.error || 'Failed to load articles');
                }
            } finally {
                if (!cancelled) setArticlesLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [articleFilters, articlesPage, articlesPageSize, articlesReloadKey, canRead]);

    // Debounce the article search: input stays responsive, request waits for a pause.
    useEffect(() => {
        const trimmed = articleSearch.trim();
        if (trimmed === articleFilters.q) return;
        const timeoutId = setTimeout(() => {
            setArticleFilters((prev) => ({ ...prev, q: trimmed }));
            setArticlesPage(1);
        }, 300);
        return () => clearTimeout(timeoutId);
    }, [articleSearch, articleFilters.q]);

    const categoryNames = useMemo(() => {
        const map = new Map<string, string>();
        categories.forEach((category) => map.set(category.id, category.name));
        return map;
    }, [categories]);

    const categoryName = (categoryId: string | null): string =>
        categoryId ? categoryNames.get(categoryId) ?? '—' : 'Uncategorized';

    const handleFilterChange = (patch: Partial<ArticleFilters>) => {
        setArticleFilters((prev) => ({ ...prev, ...patch }));
        setArticlesPage(1);
    };

    const handleClearFilters = () => {
        setArticleSearch('');
        setArticleFilters({ ...DEFAULT_ARTICLE_FILTERS });
        setArticlesPage(1);
    };

    // --- Categories ---------------------------------------------------------

    const openCreateCategory = () => {
        setEditingCategory(null);
        setCategoryDialogOpen(true);
    };

    const openEditCategory = (category: KbCategory) => {
        setEditingCategory(category);
        setCategoryDialogOpen(true);
    };

    const handleCategorySubmit = async (values: KbCategoryFormValues) => {
        const payload: KbCategoryInput = {
            name: values.name,
            description: values.description || null,
            sortOrder: values.sortOrder,
            isActive: values.isActive,
        };
        if (editingCategory) {
            await kbApi.updateCategory(editingCategory.id, payload);
            toast.success('Category updated');
        } else {
            await kbApi.createCategory(payload);
            toast.success('Category created');
        }
        setCategoryDialogOpen(false);
        reloadCategories();
    };

    const handleDeleteCategory = async (category: KbCategory) => {
        const ok = await confirm({
            title: 'Delete category',
            message: `Delete "${category.name}"? Its articles are kept and become uncategorized.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;

        setDeletingId(category.id);
        try {
            await kbApi.deleteCategory(category.id);
            toast.success('Category deleted');
            if (articleFilters.categoryId === category.id) {
                setArticleFilters((prev) => ({ ...prev, categoryId: '' }));
            }
            reloadCategories();
            reloadArticles();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to delete category');
        } finally {
            setDeletingId(null);
        }
    };

    // --- Articles -----------------------------------------------------------

    const openCreateArticle = () => {
        setEditingArticle(null);
        setArticleDialogOpen(true);
    };

    const openEditArticle = async (article: KbArticleSummary) => {
        setLoadingArticleId(article.id);
        try {
            // The list omits `content`; the dialog edits the full article.
            const full = await kbApi.getArticle(article.id);
            setEditingArticle(full);
            setArticleDialogOpen(true);
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to load article');
        } finally {
            setLoadingArticleId(null);
        }
    };

    const handleArticleSubmit = async (values: KbArticleFormValues) => {
        const payload: KbArticleInput = {
            title: values.title,
            categoryId: values.categoryId || null,
            excerpt: values.excerpt || null,
            content: values.content,
            status: values.status,
            isPublicForPortal: values.isPublicForPortal,
        };
        if (editingArticle) {
            await kbApi.updateArticle(editingArticle.id, payload);
            toast.success('Article updated');
        } else {
            await kbApi.createArticle(payload);
            toast.success('Article created');
            setArticlesPage(1);
        }
        setArticleDialogOpen(false);
        reloadArticles();
        reloadCategories(); // articleCount on the categories tab
    };

    const handleDeleteArticle = async (article: KbArticleSummary) => {
        const ok = await confirm({
            title: 'Delete article',
            message: `Delete "${article.title}"? This cannot be undone.`,
            type: 'danger',
            confirmText: 'Delete',
        });
        if (!ok) return;

        setDeletingId(article.id);
        try {
            await kbApi.deleteArticle(article.id);
            toast.success('Article deleted');
            reloadArticles();
            reloadCategories();
        } catch (err: any) {
            toast.error(err?.response?.data?.error || 'Failed to delete article');
        } finally {
            setDeletingId(null);
        }
    };

    // Page-level gate first: no data UI before this (§9.4).
    if (!canRead) return <AccessDenied />;

    const articles = articlesResult?.data ?? [];
    const hasActiveArticleFilters =
        Boolean(articleFilters.status) || Boolean(articleFilters.categoryId) || Boolean(articleFilters.q);

    return (
        <div className="space-y-4">
            <PageHeader
                title="Knowledge Base"
                subtitle="Help center categories and articles"
                icon={BookOpen}
                actions={
                    activeTab === 'categories' ? (
                        canCreate ? (
                            <button
                                type="button"
                                onClick={openCreateCategory}
                                className="ent-button-primary inline-flex items-center gap-1.5"
                            >
                                <Plus size={14} aria-hidden="true" />
                                New Category
                            </button>
                        ) : undefined
                    ) : canCreate ? (
                        <button
                            type="button"
                            onClick={openCreateArticle}
                            className="ent-button-primary inline-flex items-center gap-1.5"
                        >
                            <Plus size={14} aria-hidden="true" />
                            New Article
                        </button>
                    ) : undefined
                }
            />

            <div
                role="tablist"
                aria-label="Knowledge base sections"
                className="flex flex-wrap gap-1 border-b border-slate-200"
            >
                {TABS.map((tab) => {
                    const Icon = tab.icon;
                    const selected = activeTab === tab.key;
                    return (
                        <button
                            key={tab.key}
                            type="button"
                            role="tab"
                            id={`kb-tab-${tab.key}`}
                            aria-selected={selected}
                            aria-controls={`kb-panel-${tab.key}`}
                            onClick={() => setActiveTab(tab.key)}
                            className={`-mb-px inline-flex items-center gap-1.5 border-b-2 px-4 py-2.5 text-[10px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 ${
                                selected
                                    ? 'border-primary-600 text-primary-700'
                                    : 'border-transparent text-slate-400 hover:text-slate-600'
                            }`}
                        >
                            <Icon size={13} aria-hidden="true" />
                            {tab.label}
                        </button>
                    );
                })}
            </div>

            {/* ------------------------------ Categories ------------------------------ */}
            <div
                id="kb-panel-categories"
                role="tabpanel"
                aria-labelledby="kb-tab-categories"
                hidden={activeTab !== 'categories'}
                className="space-y-3"
            >
                {categoriesError ? (
                    <ErrorState
                        title="Couldn't load categories"
                        message={categoriesError}
                        onRetry={reloadCategories}
                    />
                ) : !categoriesLoading && categories.length === 0 ? (
                    <EmptyState
                        icon={FolderOpen}
                        title="No categories yet"
                        description="Create a category to group knowledge base articles. Articles stay even when their category is deleted."
                        action={
                            canCreate ? (
                                <button
                                    type="button"
                                    onClick={openCreateCategory}
                                    className="ent-button-primary inline-flex items-center gap-1.5"
                                >
                                    <Plus size={14} aria-hidden="true" />
                                    New Category
                                </button>
                            ) : undefined
                        }
                    />
                ) : (
                    <div className="ent-card overflow-hidden">
                        <div className="ent-table-container hidden md:block">
                            <table className="ent-table">
                                <caption className="sr-only">Knowledge base categories</caption>
                                <thead>
                                    <tr>
                                        <th scope="col" className="text-left">Category</th>
                                        <th scope="col" className="text-left">Description</th>
                                        <th scope="col" className="text-right">Articles</th>
                                        <th scope="col" className="text-right">Sort</th>
                                        <th scope="col" className="text-left">Status</th>
                                        <th scope="col" className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {categoriesLoading ? (
                                        <TableRowSkeleton columns={6} rows={5} />
                                    ) : (
                                        categories.map((category) => (
                                            <tr key={category.id}>
                                                <td>
                                                    <span className="block max-w-[220px] truncate text-[11px] font-bold text-slate-900">
                                                        {category.name}
                                                    </span>
                                                    <span className="font-mono text-[9px] font-bold text-slate-500">
                                                        /{category.slug}
                                                    </span>
                                                </td>
                                                <td
                                                    className="max-w-[260px] truncate text-slate-600"
                                                    title={category.description ?? undefined}
                                                >
                                                    {category.description || (
                                                        <span className="text-slate-400">—</span>
                                                    )}
                                                </td>
                                                <td className="text-right font-mono tabular-nums text-slate-600">
                                                    {category.articleCount ?? 0}
                                                </td>
                                                <td className="text-right font-mono tabular-nums text-slate-600">
                                                    {category.sortOrder}
                                                </td>
                                                <td>
                                                    <CategoryStatusBadge active={category.isActive} />
                                                </td>
                                                <td className="text-right">
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        {canUpdate && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openEditCategory(category)}
                                                                disabled={deletingId === category.id}
                                                                className={`${iconButtonClass} hover:bg-amber-50 hover:text-amber-600`}
                                                                aria-label={`Edit ${category.name}`}
                                                            >
                                                                <Pencil size={14} aria-hidden="true" />
                                                            </button>
                                                        )}
                                                        {canDelete && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDeleteCategory(category)}
                                                                disabled={deletingId === category.id}
                                                                className={`${iconButtonClass} hover:bg-rose-50 hover:text-rose-600`}
                                                                aria-label={`Delete ${category.name}`}
                                                            >
                                                                <Trash2 size={14} aria-hidden="true" />
                                                            </button>
                                                        )}
                                                        {!canUpdate && !canDelete && (
                                                            <span className="text-slate-400">—</span>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {categoriesLoading ? (
                            <MobileCardSkeleton label="Loading categories" rows={4} />
                        ) : (
                            <MobileCardList label="Knowledge base categories">
                                {categories.map((category) => (
                                    <MobileCard key={category.id}>
                                        <MobileCardHeader
                                            primary={category.name}
                                            secondary={`/${category.slug}`}
                                            right={<CategoryStatusBadge active={category.isActive} />}
                                        />
                                        <MobileCardFields>
                                            <MobileCardField
                                                label="Description"
                                                value={category.description || '—'}
                                                className="col-span-2"
                                            />
                                            <MobileCardField
                                                label="Articles"
                                                value={category.articleCount ?? 0}
                                                mono
                                                align="right"
                                            />
                                            <MobileCardField
                                                label="Sort"
                                                value={category.sortOrder}
                                                mono
                                                align="right"
                                            />
                                        </MobileCardFields>
                                        {(canUpdate || canDelete) && (
                                            <MobileCardActions label={`Actions for ${category.name}`}>
                                                {canUpdate && (
                                                    <button
                                                        type="button"
                                                        onClick={() => openEditCategory(category)}
                                                        disabled={deletingId === category.id}
                                                        className={`${mobileActionClass} border-amber-200 text-amber-700`}
                                                        aria-label={`Edit ${category.name}`}
                                                    >
                                                        Edit
                                                    </button>
                                                )}
                                                {canDelete && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteCategory(category)}
                                                        disabled={deletingId === category.id}
                                                        className={`${mobileActionClass} border-rose-200 text-rose-600`}
                                                        aria-label={`Delete ${category.name}`}
                                                    >
                                                        Delete
                                                    </button>
                                                )}
                                            </MobileCardActions>
                                        )}
                                    </MobileCard>
                                ))}
                            </MobileCardList>
                        )}
                    </div>
                )}
            </div>

            {/* ------------------------------ Articles ------------------------------- */}
            <div
                id="kb-panel-articles"
                role="tabpanel"
                aria-labelledby="kb-tab-articles"
                hidden={activeTab !== 'articles'}
                className="space-y-3"
            >
                <div className="ent-card p-3">
                    <div className="flex flex-col gap-3 md:flex-row md:flex-wrap md:items-end">
                        <div className="min-w-0 md:w-40">
                            <label htmlFor="kb-article-status-filter" className="ent-label">
                                Status
                            </label>
                            <select
                                id="kb-article-status-filter"
                                className="ent-select"
                                value={articleFilters.status}
                                onChange={(e) => handleFilterChange({ status: e.target.value })}
                            >
                                <option value="">All statuses</option>
                                <option value="published">Published</option>
                                <option value="draft">Draft</option>
                            </select>
                        </div>

                        <div className="min-w-0 md:w-48">
                            <label htmlFor="kb-article-category-filter" className="ent-label">
                                Category
                            </label>
                            <select
                                id="kb-article-category-filter"
                                className="ent-select"
                                value={articleFilters.categoryId}
                                onChange={(e) => handleFilterChange({ categoryId: e.target.value })}
                            >
                                <option value="">All categories</option>
                                {categories.map((category) => (
                                    <option key={category.id} value={category.id}>
                                        {category.name}
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="min-w-0 md:min-w-[200px] md:flex-1">
                            <label htmlFor="kb-article-search" className="ent-label">
                                Search
                            </label>
                            <div className="relative">
                                <Search
                                    size={13}
                                    aria-hidden="true"
                                    className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                                />
                                <input
                                    id="kb-article-search"
                                    type="search"
                                    maxLength={100}
                                    placeholder="Title or excerpt"
                                    className="ent-input w-full pl-8"
                                    value={articleSearch}
                                    onChange={(e) => setArticleSearch(e.target.value)}
                                />
                            </div>
                        </div>

                        {hasActiveArticleFilters && (
                            <button
                                type="button"
                                onClick={handleClearFilters}
                                className="ent-button-secondary inline-flex items-center gap-1.5"
                            >
                                <RotateCcw size={13} aria-hidden="true" />
                                Clear
                            </button>
                        )}
                    </div>
                </div>

                {articlesError ? (
                    <ErrorState
                        title="Couldn't load articles"
                        message={articlesError}
                        onRetry={reloadArticles}
                    />
                ) : !articlesLoading && articles.length === 0 ? (
                    <EmptyState
                        icon={FileText}
                        title={hasActiveArticleFilters ? 'No matching articles' : 'No articles yet'}
                        description={
                            hasActiveArticleFilters
                                ? 'No articles match these filters. Adjust the filters or clear them.'
                                : 'Create your first knowledge base article to help staff and clients self-serve.'
                        }
                        action={
                            canCreate ? (
                                <button
                                    type="button"
                                    onClick={openCreateArticle}
                                    className="ent-button-primary inline-flex items-center gap-1.5"
                                >
                                    <Plus size={14} aria-hidden="true" />
                                    New Article
                                </button>
                            ) : undefined
                        }
                    />
                ) : (
                    <div className="ent-card overflow-hidden">
                        <div className="ent-table-container hidden md:block">
                            <table className="ent-table">
                                <caption className="sr-only">Knowledge base articles</caption>
                                <thead>
                                    <tr>
                                        <th scope="col" className="text-left">Article</th>
                                        <th scope="col" className="text-left">Status</th>
                                        <th scope="col" className="text-left">Category</th>
                                        <th scope="col" className="text-left">Visibility</th>
                                        <th scope="col" className="text-right">Views</th>
                                        <th scope="col" className="text-left">Updated</th>
                                        <th scope="col" className="text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {articlesLoading ? (
                                        <TableRowSkeleton columns={7} rows={6} />
                                    ) : (
                                        articles.map((article) => (
                                            <tr key={article.id}>
                                                <td>
                                                    <span
                                                        className="block max-w-[260px] truncate text-[11px] font-bold text-slate-900"
                                                        title={article.title}
                                                    >
                                                        {article.title}
                                                    </span>
                                                    <span className="font-mono text-[9px] font-bold text-slate-500">
                                                        /{article.slug}
                                                    </span>
                                                </td>
                                                <td>
                                                    <ArticleStatusBadge status={article.status} />
                                                </td>
                                                <td className="max-w-[160px] truncate text-slate-600">
                                                    {categoryName(article.categoryId)}
                                                </td>
                                                <td>
                                                    <VisibilityBadge isPublic={article.isPublicForPortal} />
                                                </td>
                                                <td className="text-right font-mono tabular-nums text-slate-600">
                                                    {article.views}
                                                </td>
                                                <td className="whitespace-nowrap font-mono text-[10px] tabular-nums text-slate-500">
                                                    {formatDate(article.updatedAt)}
                                                </td>
                                                <td className="text-right">
                                                    <div className="flex items-center justify-end gap-1.5">
                                                        {canUpdate && (
                                                            <button
                                                                type="button"
                                                                onClick={() => openEditArticle(article)}
                                                                disabled={
                                                                    loadingArticleId !== null ||
                                                                    deletingId === article.id
                                                                }
                                                                className={`${iconButtonClass} hover:bg-amber-50 hover:text-amber-600`}
                                                                aria-label={`Edit ${article.title}`}
                                                            >
                                                                <Pencil size={14} aria-hidden="true" />
                                                            </button>
                                                        )}
                                                        {canDelete && (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleDeleteArticle(article)}
                                                                disabled={deletingId === article.id}
                                                                className={`${iconButtonClass} hover:bg-rose-50 hover:text-rose-600`}
                                                                aria-label={`Delete ${article.title}`}
                                                            >
                                                                <Trash2 size={14} aria-hidden="true" />
                                                            </button>
                                                        )}
                                                        {!canUpdate && !canDelete && (
                                                            <span className="text-slate-400">—</span>
                                                        )}
                                                    </div>
                                                </td>
                                            </tr>
                                        ))
                                    )}
                                </tbody>
                            </table>
                        </div>

                        {articlesLoading ? (
                            <MobileCardSkeleton label="Loading articles" rows={4} />
                        ) : (
                            <MobileCardList label="Knowledge base articles">
                                {articles.map((article) => (
                                    <MobileCard key={article.id}>
                                        <MobileCardHeader
                                            primary={article.title}
                                            secondary={`/${article.slug} · ${formatDate(article.updatedAt)}`}
                                            right={<ArticleStatusBadge status={article.status} />}
                                        />
                                        <MobileCardFields>
                                            <MobileCardField
                                                label="Category"
                                                value={categoryName(article.categoryId)}
                                            />
                                            <MobileCardField
                                                label="Visibility"
                                                value={
                                                    <VisibilityBadge
                                                        isPublic={article.isPublicForPortal}
                                                    />
                                                }
                                            />
                                            <MobileCardField
                                                label="Views"
                                                value={article.views}
                                                mono
                                                align="right"
                                            />
                                        </MobileCardFields>
                                        {(canUpdate || canDelete) && (
                                            <MobileCardActions label={`Actions for ${article.title}`}>
                                                {canUpdate && (
                                                    <button
                                                        type="button"
                                                        onClick={() => openEditArticle(article)}
                                                        disabled={
                                                            loadingArticleId !== null ||
                                                            deletingId === article.id
                                                        }
                                                        className={`${mobileActionClass} border-amber-200 text-amber-700`}
                                                        aria-label={`Edit ${article.title}`}
                                                    >
                                                        Edit
                                                    </button>
                                                )}
                                                {canDelete && (
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteArticle(article)}
                                                        disabled={deletingId === article.id}
                                                        className={`${mobileActionClass} border-rose-200 text-rose-600`}
                                                        aria-label={`Delete ${article.title}`}
                                                    >
                                                        Delete
                                                    </button>
                                                )}
                                            </MobileCardActions>
                                        )}
                                    </MobileCard>
                                ))}
                            </MobileCardList>
                        )}

                        {articlesResult && articlesResult.total > 0 && (
                            <Pagination
                                page={articlesResult.page}
                                pageSize={articlesResult.pageSize}
                                total={articlesResult.total}
                                onPageChange={setArticlesPage}
                                onPageSizeChange={(size) => {
                                    setArticlesPageSize(size);
                                    setArticlesPage(1);
                                }}
                                pageSizeOptions={PAGE_SIZE_OPTIONS}
                                disabled={articlesLoading}
                            />
                        )}
                    </div>
                )}
            </div>

            <KbCategoryDialog
                isOpen={categoryDialogOpen}
                onClose={() => setCategoryDialogOpen(false)}
                category={editingCategory}
                onSubmit={handleCategorySubmit}
            />

            <KbArticleDialog
                isOpen={articleDialogOpen}
                onClose={() => setArticleDialogOpen(false)}
                article={editingArticle}
                categories={categories}
                onSubmit={handleArticleSubmit}
            />
        </div>
    );
}
