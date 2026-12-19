'use client';

import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import Link from 'next/link';
import {
    ArrowLeft,
    BookOpen,
    ChevronRight,
    Clock,
    Eye,
    FolderOpen,
    Search,
} from 'lucide-react';
import { EmptyState } from '@/components/ui/EmptyState';
import { ErrorState } from '@/components/ui/ErrorState';
import { Pagination } from '@/components/ui/Pagination';
import { Skeleton } from '@/components/ui/Skeleton';
import { formatDate } from '@/lib/format';
import api from '@/lib/api';

/**
 * D6-U7: shared public knowledge-base UI for the portal Help Center
 * (`/portal/help`) and the public help center (`/help/[companyId]`).
 *
 * Data comes from the public KB endpoints (D6-B10, spec §5.4):
 *   GET /kb/public/:companyId/categories
 *   GET /kb/public/:companyId/articles?category=&q=&page=&pageSize=
 *   GET /kb/public/:companyId/articles/:slug
 *
 * Those routes need no auth; the shared axios client only attaches a Bearer
 * token when a session happens to exist in localStorage. `companyId` always
 * comes from the caller's context (route param on public pages, the portal
 * login user on portal pages) - it is never hardcoded.
 *
 * Article content is plain text and is rendered as text only (§3.10): no
 * `dangerouslySetInnerHTML` anywhere in this file.
 */

// ---------------------------------------------------------------------------
// API contract shapes (spec §5.4)
// ---------------------------------------------------------------------------

export interface PublicKbCategory {
    id: string;
    name: string;
    slug: string;
    description: string | null;
    sortOrder: number;
}

export interface PublicKbArticleSummary {
    id: string;
    title: string;
    slug: string;
    excerpt: string | null;
    categoryId: string | null;
    views: number;
    publishedAt: string | null;
}

export interface PublicKbArticleDetail {
    id: string;
    title: string;
    slug: string;
    excerpt: string | null;
    content: string;
    category: { id: string; name: string; slug: string } | null;
    views: number;
    publishedAt: string | null;
}

export interface PublicKbArticleListResponse {
    data: PublicKbArticleSummary[];
    total: number;
    page: number;
    pageSize: number;
}

interface PublicKbArticleListParams {
    category?: string;
    q?: string;
    page?: number;
    pageSize?: number;
}

const kbPublicApi = {
    listCategories: (companyId: string): Promise<PublicKbCategory[]> =>
        api.get<PublicKbCategory[]>(`/kb/public/${companyId}/categories`).then((res) => res.data),
    listArticles: (
        companyId: string,
        params: PublicKbArticleListParams
    ): Promise<PublicKbArticleListResponse> =>
        api
            .get<PublicKbArticleListResponse>(`/kb/public/${companyId}/articles`, { params })
            .then((res) => res.data),
    getArticle: (companyId: string, slug: string): Promise<PublicKbArticleDetail> =>
        api
            .get<PublicKbArticleDetail>(`/kb/public/${companyId}/articles/${encodeURIComponent(slug)}`)
            .then((res) => res.data),
};

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const PAGE_SIZE_OPTIONS = [10, 20, 50];

function apiErrorMessage(err: unknown, fallback: string): string {
    const message = (err as { response?: { data?: { error?: unknown } } })?.response?.data?.error;
    return typeof message === 'string' && message ? message : fallback;
}

function isNotFound(err: unknown): boolean {
    return (err as { response?: { status?: number } })?.response?.status === 404;
}

/**
 * Portal context helper: the client portal stores the `POST /portal/login`
 * user object in localStorage (same source as `lib/portal-access.ts`). The
 * public KB routes are keyed by companyId, so it is read from that context.
 * Returns `ready: false` until mount so SSR and the first client render match.
 */
export function usePortalCompanyId(): { companyId: string | null; ready: boolean } {
    const [state, setState] = useState<{ companyId: string | null; ready: boolean }>({
        companyId: null,
        ready: false,
    });

    useEffect(() => {
        try {
            const raw = localStorage.getItem('user');
            const user = raw && raw !== 'undefined' ? JSON.parse(raw) : null;
            const companyId =
                typeof user?.companyId === 'string' && user.companyId ? user.companyId : null;
            setState({ companyId, ready: true });
        } catch {
            setState({ companyId: null, ready: true });
        }
    }, []);

    return state;
}

// ---------------------------------------------------------------------------
// Small presentational pieces
// ---------------------------------------------------------------------------

function CategoryPill({
    active,
    onClick,
    children,
}: {
    active: boolean;
    onClick: () => void;
    children: ReactNode;
}) {
    return (
        <button
            type="button"
            aria-pressed={active}
            onClick={onClick}
            className={`inline-flex min-h-[32px] items-center rounded-full border px-3 py-1 text-[9px] font-black uppercase tracking-widest transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1 ${
                active
                    ? 'border-primary-600 bg-primary-600 text-white'
                    : 'border-slate-200 bg-white text-slate-600 hover:border-primary-200 hover:text-primary-700'
            }`}
        >
            {children}
        </button>
    );
}

function CategoryBadge({ name }: { name: string }) {
    return (
        <span className="ent-badge ent-badge-info inline-flex items-center gap-1.5">
            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-sky-500" aria-hidden="true" />
            {name}
        </span>
    );
}

function ArticleMeta({ article }: { article: PublicKbArticleSummary | PublicKbArticleDetail }) {
    return (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] font-bold uppercase tracking-widest text-slate-400">
            <span className="inline-flex items-center gap-1">
                <Eye size={10} aria-hidden="true" />
                {article.views} {article.views === 1 ? 'view' : 'views'}
            </span>
            {article.publishedAt && (
                <span className="inline-flex items-center gap-1">
                    <Clock size={10} aria-hidden="true" />
                    {formatDate(article.publishedAt)}
                </span>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Browser: search + category filter + paginated article list
// ---------------------------------------------------------------------------

interface HelpCenterBrowserProps {
    companyId: string;
    /** Route prefix for article links, e.g. `/help/<companyId>` or `/portal/help`. */
    articleBasePath: string;
}

export function HelpCenterBrowser({ companyId, articleBasePath }: HelpCenterBrowserProps) {
    // Categories (also used for the filter pills and article category names).
    const [categories, setCategories] = useState<PublicKbCategory[]>([]);
    const [categoriesLoading, setCategoriesLoading] = useState(true);
    const [categoriesError, setCategoriesError] = useState('');
    const [categoriesReloadKey, setCategoriesReloadKey] = useState(0);

    // Article list (server-side search/filter/pagination envelope).
    const [category, setCategory] = useState('');
    const [search, setSearch] = useState('');
    const [q, setQ] = useState('');
    const [page, setPage] = useState(1);
    const [pageSize, setPageSize] = useState(20);
    const [articlesResult, setArticlesResult] = useState<PublicKbArticleListResponse | null>(null);
    const [articlesLoading, setArticlesLoading] = useState(true);
    const [articlesError, setArticlesError] = useState('');
    const [articlesReloadKey, setArticlesReloadKey] = useState(0);

    // A 404 from either endpoint means the company is missing or inactive
    // ("Help center not found"); retrying would not change that.
    const [helpCenterMissing, setHelpCenterMissing] = useState(false);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            setCategoriesLoading(true);
            setCategoriesError('');
            try {
                const rows = await kbPublicApi.listCategories(companyId);
                if (!cancelled) setCategories(rows);
            } catch (err) {
                if (cancelled) return;
                setCategories([]);
                if (isNotFound(err)) setHelpCenterMissing(true);
                else setCategoriesError(apiErrorMessage(err, 'Failed to load categories'));
            } finally {
                if (!cancelled) setCategoriesLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [companyId, categoriesReloadKey]);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            setArticlesLoading(true);
            setArticlesError('');
            try {
                const response = await kbPublicApi.listArticles(companyId, {
                    category: category || undefined,
                    q: q || undefined,
                    page,
                    pageSize,
                });
                if (cancelled) return;
                setArticlesResult(response);
                // A filter change can leave the page past the last result page.
                if (response.data.length === 0 && response.page > 1) setPage(1);
            } catch (err) {
                if (cancelled) return;
                setArticlesResult(null);
                if (isNotFound(err)) setHelpCenterMissing(true);
                else setArticlesError(apiErrorMessage(err, 'Failed to load articles'));
            } finally {
                if (!cancelled) setArticlesLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [companyId, category, q, page, pageSize, articlesReloadKey]);

    // Debounce the search: the input stays responsive, the request waits for a pause.
    useEffect(() => {
        const trimmed = search.trim();
        if (trimmed === q) return;
        const timeoutId = setTimeout(() => {
            setQ(trimmed);
            setPage(1);
        }, 300);
        return () => clearTimeout(timeoutId);
    }, [search, q]);

    const categoryNames = useMemo(() => {
        const map = new Map<string, string>();
        categories.forEach((row) => map.set(row.id, row.name));
        return map;
    }, [categories]);

    const selectCategory = (slug: string) => {
        setCategory(slug);
        setPage(1);
    };

    const hasFilters = Boolean(category) || Boolean(q);
    const clearFilters = () => {
        setSearch('');
        setQ('');
        setCategory('');
        setPage(1);
    };

    if (helpCenterMissing) {
        return (
            <EmptyState
                icon={BookOpen}
                title="Help center not found"
                description="This help center doesn't exist or is no longer available."
            />
        );
    }

    const articles = articlesResult?.data ?? [];

    return (
        <div className="space-y-4">
            {/* Search + category filter */}
            <div className="ent-card p-4">
                <div className="min-w-0">
                    <label htmlFor="help-center-search" className="ent-label">
                        Search articles
                    </label>
                    <div className="relative">
                        <Search
                            size={13}
                            aria-hidden="true"
                            className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-slate-400"
                        />
                        <input
                            id="help-center-search"
                            type="search"
                            maxLength={100}
                            className="ent-input w-full pl-8"
                            placeholder="Search guides and answers"
                            value={search}
                            onChange={(event) => setSearch(event.target.value)}
                        />
                    </div>
                </div>

                <div
                    className="mt-3 flex flex-wrap items-center gap-1.5"
                    role="group"
                    aria-label="Filter articles by category"
                >
                    <CategoryPill active={!category} onClick={() => selectCategory('')}>
                        All
                    </CategoryPill>
                    {categoriesLoading ? (
                        <>
                            <Skeleton className="h-7 w-20 rounded-full" />
                            <Skeleton className="h-7 w-16 rounded-full" />
                        </>
                    ) : (
                        categories.map((row) => (
                            <CategoryPill
                                key={row.id}
                                active={category === row.slug}
                                onClick={() => selectCategory(row.slug)}
                            >
                                {row.name}
                            </CategoryPill>
                        ))
                    )}
                </div>

                {categoriesError && (
                    <p role="alert" className="mt-2 flex items-center gap-2 text-[10px] font-bold text-rose-600">
                        {categoriesError}
                        <button
                            type="button"
                            onClick={() => setCategoriesReloadKey((key) => key + 1)}
                            className="rounded underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                        >
                            Retry
                        </button>
                    </p>
                )}
            </div>

            {/* Article list */}
            {articlesError ? (
                <ErrorState
                    title="Couldn't load articles"
                    message={articlesError}
                    onRetry={() => setArticlesReloadKey((key) => key + 1)}
                />
            ) : !articlesLoading && articles.length === 0 ? (
                <EmptyState
                    icon={BookOpen}
                    title={hasFilters ? 'No matching articles' : 'No articles yet'}
                    description={
                        hasFilters
                            ? 'Try a different search term or category.'
                            : 'Published help articles will appear here once they are available.'
                    }
                    action={
                        hasFilters ? (
                            <button
                                type="button"
                                onClick={clearFilters}
                                className="ent-button-secondary"
                            >
                                Clear filters
                            </button>
                        ) : undefined
                    }
                />
            ) : (
                <div className="ent-card overflow-hidden">
                    <div className="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-2.5">
                        <p
                            aria-live="polite"
                            className="text-[10px] font-black uppercase tracking-widest text-slate-500"
                        >
                            {articlesLoading ? (
                                'Loading articles…'
                            ) : (
                                <>
                                    <span className="text-slate-900">{articlesResult?.total ?? 0}</span>{' '}
                                    {(articlesResult?.total ?? 0) === 1 ? 'article' : 'articles'}
                                    {hasFilters ? ' matched' : ''}
                                </>
                            )}
                        </p>
                        {hasFilters && !articlesLoading && (
                            <button
                                type="button"
                                onClick={clearFilters}
                                className="rounded text-[9px] font-black uppercase tracking-widest text-slate-400 underline underline-offset-2 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500"
                            >
                                Clear
                            </button>
                        )}
                    </div>

                    {articlesLoading ? (
                        <div role="status" aria-label="Loading help articles">
                            {Array.from({ length: 4 }).map((_, index) => (
                                <div key={index} className="space-y-2 border-b border-slate-100 p-4 last:border-b-0">
                                    <Skeleton className="h-4 w-2/3" />
                                    <Skeleton className="h-3 w-full" />
                                    <Skeleton className="h-3 w-1/3" />
                                </div>
                            ))}
                        </div>
                    ) : (
                        <ul aria-label="Help articles" className="divide-y divide-slate-100">
                            {articles.map((article) => {
                                const categoryName = article.categoryId
                                    ? categoryNames.get(article.categoryId)
                                    : undefined;
                                return (
                                    <li key={article.id}>
                                        <Link
                                            href={`${articleBasePath}/${article.slug}`}
                                            className="group flex items-start justify-between gap-3 px-4 py-3.5 transition-colors hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
                                        >
                                            <div className="min-w-0">
                                                <h3 className="truncate text-[12px] font-black text-slate-900 transition-colors group-hover:text-primary-600">
                                                    {article.title}
                                                </h3>
                                                {article.excerpt && (
                                                    <p className="mt-1 line-clamp-2 text-[11px] font-medium text-slate-500">
                                                        {article.excerpt}
                                                    </p>
                                                )}
                                                <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[9px] font-bold uppercase tracking-widest text-slate-400">
                                                    {categoryName && (
                                                        <span className="inline-flex items-center gap-1">
                                                            <FolderOpen size={10} aria-hidden="true" />
                                                            {categoryName}
                                                        </span>
                                                    )}
                                                    <ArticleMeta article={article} />
                                                </div>
                                            </div>
                                            <ChevronRight
                                                size={16}
                                                aria-hidden="true"
                                                className="mt-0.5 shrink-0 text-slate-300 transition-transform group-hover:translate-x-0.5 group-hover:text-primary-500"
                                            />
                                        </Link>
                                    </li>
                                );
                            })}
                        </ul>
                    )}

                    {articlesResult && articlesResult.total > 0 && (
                        <Pagination
                            page={articlesResult.page}
                            pageSize={articlesResult.pageSize}
                            total={articlesResult.total}
                            onPageChange={setPage}
                            onPageSizeChange={(size) => {
                                setPageSize(size);
                                setPage(1);
                            }}
                            pageSizeOptions={PAGE_SIZE_OPTIONS}
                            disabled={articlesLoading}
                        />
                    )}
                </div>
            )}
        </div>
    );
}

// ---------------------------------------------------------------------------
// Article detail
// ---------------------------------------------------------------------------

interface HelpCenterArticleViewProps {
    companyId: string;
    slug: string;
    backHref: string;
    backLabel?: string;
}

export function HelpCenterArticleView({
    companyId,
    slug,
    backHref,
    backLabel = 'Back to help center',
}: HelpCenterArticleViewProps) {
    const [article, setArticle] = useState<PublicKbArticleDetail | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    /** Non-empty = a 404 surface (either the help center or the article is gone). */
    const [notFoundTitle, setNotFoundTitle] = useState('');
    const [reloadKey, setReloadKey] = useState(0);

    useEffect(() => {
        let cancelled = false;

        const load = async () => {
            setLoading(true);
            setError('');
            setNotFoundTitle('');
            try {
                const data = await kbPublicApi.getArticle(companyId, slug);
                if (!cancelled) setArticle(data);
            } catch (err) {
                if (cancelled) return;
                setArticle(null);
                if (isNotFound(err)) {
                    const message = apiErrorMessage(err, 'Article not found');
                    setNotFoundTitle(
                        message === 'Help center not found' ? 'Help center not found' : 'Article not found'
                    );
                } else {
                    setError(apiErrorMessage(err, 'Failed to load article'));
                }
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        load();
        return () => {
            cancelled = true;
        };
    }, [companyId, slug, reloadKey]);

    const backLink = (
        <Link
            href={backHref}
            className="inline-flex items-center gap-1.5 rounded text-[10px] font-black uppercase tracking-widest text-slate-500 transition-colors hover:text-primary-600 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary-500 focus-visible:ring-offset-1"
        >
            <ArrowLeft size={12} aria-hidden="true" />
            {backLabel}
        </Link>
    );

    if (loading) {
        return (
            <div className="space-y-4">
                {backLink}
                <div className="ent-card space-y-3 p-5 md:p-8" role="status" aria-label="Loading article">
                    <Skeleton className="h-3 w-20" />
                    <Skeleton className="h-6 w-2/3" />
                    <Skeleton className="h-3 w-1/3" />
                    <div className="space-y-2 pt-4">
                        <Skeleton className="h-3 w-full" />
                        <Skeleton className="h-3 w-full" />
                        <Skeleton className="h-3 w-5/6" />
                        <Skeleton className="h-3 w-3/4" />
                    </div>
                </div>
            </div>
        );
    }

    if (notFoundTitle) {
        return (
            <div className="space-y-4">
                {backLink}
                <EmptyState
                    icon={BookOpen}
                    title={notFoundTitle}
                    description={
                        notFoundTitle === 'Help center not found'
                            ? "This help center doesn't exist or is no longer available."
                            : 'This article may have been removed or is no longer published.'
                    }
                    action={
                        <Link href={backHref} className="ent-button-secondary">
                            {backLabel}
                        </Link>
                    }
                />
            </div>
        );
    }

    if (error || !article) {
        return (
            <div className="space-y-4">
                {backLink}
                <ErrorState
                    title="Couldn't load article"
                    message={error || 'Failed to load article'}
                    onRetry={() => setReloadKey((key) => key + 1)}
                />
            </div>
        );
    }

    return (
        <article className="space-y-4">
            {backLink}
            <div className="ent-card p-5 md:p-8">
                <header className="border-b border-slate-100 pb-4">
                    {article.category && <CategoryBadge name={article.category.name} />}
                    <h1 className="mt-2 text-lg font-black leading-tight tracking-tight text-slate-900 md:text-2xl">
                        {article.title}
                    </h1>
                    {article.excerpt && (
                        <p className="mt-1.5 text-xs font-medium text-slate-500">{article.excerpt}</p>
                    )}
                    <div className="mt-3">
                        <ArticleMeta article={article} />
                    </div>
                </header>
                {/* Plain text only (§3.10) - never rendered as HTML. */}
                <div className="mt-4 whitespace-pre-wrap break-words text-[13px] font-medium leading-relaxed text-slate-700">
                    {article.content}
                </div>
            </div>
        </article>
    );
}

// ---------------------------------------------------------------------------
// Public page shell (mirrors the /careers/[companyId] chrome)
// ---------------------------------------------------------------------------

export function PublicHelpCenterShell({ children }: { children: ReactNode }) {
    return (
        <div className="min-h-screen bg-slate-50">
            <header className="sticky top-0 z-40 border-b border-slate-200 bg-white">
                <div className="mx-auto flex h-16 max-w-4xl items-center justify-between gap-3 px-4">
                    <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-primary-600 text-white">
                            <BookOpen size={16} aria-hidden="true" />
                        </div>
                        <span className="truncate text-sm font-black uppercase tracking-tight text-slate-900">
                            Help Center
                        </span>
                    </div>
                    <span className="hidden shrink-0 text-[10px] font-bold uppercase tracking-[0.2em] text-slate-400 sm:inline">
                        Self-service support
                    </span>
                </div>
            </header>

            <main className="mx-auto max-w-4xl px-4 py-8">{children}</main>

            <footer className="mx-auto mt-16 max-w-4xl border-t border-slate-200 px-4 py-6">
                <p className="text-[9px] font-bold uppercase tracking-widest text-slate-400">
                    Powered by Applizor ERP
                </p>
            </footer>
        </div>
    );
}
