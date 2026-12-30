/**
 * Cross-surface URL helpers between Staff ERP routes and Client Portal routes.
 *
 * Keeps staff share links (e.g. `/projects/:id/api?requestId=...`) unchanged while
 * letting Client Portal users open them directly at `/portal/projects/:id/api?requestId=...`
 * (and vice versa for staff users).
 */

const KNOWN_APP_HOSTS = new Set([
    'iam.applizor.com',
    'app.applizor.com',
    'applizor-erp.vercel.app',
]);

const appendMergedSearch = (basePath: string, rawSearch: string = '', forcedParams?: Record<string, string>): string => {
    const [pathOnly, inlineQuery = ''] = basePath.split('?');
    const merged = new URLSearchParams(inlineQuery);
    const incoming = new URLSearchParams(rawSearch.startsWith('?') ? rawSearch.slice(1) : rawSearch);
    incoming.forEach((value, key) => {
        if (!merged.has(key)) merged.set(key, value);
    });
    if (forcedParams) {
        for (const [k, v] of Object.entries(forcedParams)) {
            merged.set(k, v);
        }
    }
    const qs = merged.toString();
    return qs ? `${pathOnly}?${qs}` : pathOnly;
};

/**
 * Maps a staff ERP pathname (+ query string) to the closest Client Portal URL.
 * Falls back to `/portal/dashboard` for staff-only routes (HRMS, Payroll, etc.).
 */
export function mapStaffPathToPortalPath(pathname: string, search: string = ''): string {
    const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';

    if (cleanPath === '/projects') {
        return appendMergedSearch('/portal/projects', search);
    }

    const projectMatch = /^\/projects\/([^/]+)(?:\/(.*))?$/.exec(cleanPath);
    if (projectMatch) {
        const projectId = projectMatch[1];
        const sub = (projectMatch[2] || '').toLowerCase();
        if (sub === 'api') {
            return appendMergedSearch(`/portal/projects/${projectId}/api`, search);
        }
        if (sub === 'settings') {
            return appendMergedSearch(`/portal/projects/${projectId}/settings`, search);
        }
        if (sub === 'files') {
            return appendMergedSearch(`/portal/projects/${projectId}`, search, { tab: 'files' });
        }
        if (sub === 'roadmap' || sub === 'milestones') {
            return appendMergedSearch(`/portal/projects/${projectId}`, search, { tab: 'roadmap' });
        }
        if (sub === 'members') {
            return appendMergedSearch(`/portal/projects/${projectId}`, search, { tab: 'team' });
        }
        // `/projects/:id`, `/projects/:id/tasks?taskId=...`, etc.
        return appendMergedSearch(`/portal/projects/${projectId}`, search);
    }

    const invoiceMatch = /^\/invoices\/([^/]+)$/.exec(cleanPath);
    if (invoiceMatch) return appendMergedSearch(`/portal/invoices/${invoiceMatch[1]}`, search);
    if (cleanPath === '/invoices') return appendMergedSearch('/portal/invoices', search);

    const quotationMatch = /^\/quotations\/([^/]+)$/.exec(cleanPath);
    if (quotationMatch) return appendMergedSearch(`/portal/quotations/${quotationMatch[1]}`, search);
    if (cleanPath === '/quotations') return appendMergedSearch('/portal/quotations', search);

    const contractMatch = /^\/contracts\/([^/]+)$/.exec(cleanPath);
    if (contractMatch) return appendMergedSearch(`/portal/contracts/${contractMatch[1]}`, search);
    if (cleanPath === '/contracts') return appendMergedSearch('/portal/contracts', search);

    if (cleanPath === '/documents') return appendMergedSearch('/portal/documents', search);

    const ticketMatch = /^\/helpdesk\/([^/]+)$/.exec(cleanPath);
    if (ticketMatch) return appendMergedSearch(`/portal/tickets/${ticketMatch[1]}`, search);
    if (cleanPath === '/helpdesk') return appendMergedSearch('/portal/tickets', search);

    return '/portal/dashboard';
}

/**
 * Maps a Client Portal pathname (+ query string) back to the Staff ERP equivalent,
 * or `null` when there is no 1:1 staff route.
 */
export function mapPortalPathToStaffPath(pathname: string, search: string = ''): string | null {
    const cleanPath = (pathname || '/').replace(/\/+$/, '') || '/';
    if (!cleanPath.startsWith('/portal')) return null;

    if (cleanPath === '/portal' || cleanPath === '/portal/dashboard') return '/dashboard';
    if (cleanPath === '/portal/projects') return appendMergedSearch('/projects', search);

    const projectMatch = /^\/portal\/projects\/([^/]+)(?:\/(.*))?$/.exec(cleanPath);
    if (projectMatch) {
        const projectId = projectMatch[1];
        const sub = (projectMatch[2] || '').toLowerCase();
        if (sub === 'api') return appendMergedSearch(`/projects/${projectId}/api`, search);
        if (sub === 'settings') return appendMergedSearch(`/projects/${projectId}/settings`, search);
        if (!sub) {
            const params = new URLSearchParams(search.startsWith('?') ? search.slice(1) : search);
            const tab = params.get('tab');
            if (params.get('taskId')) {
                return appendMergedSearch(`/projects/${projectId}/tasks`, search);
            }
            if (tab === 'files') return `/projects/${projectId}/files`;
            if (tab === 'roadmap') return `/projects/${projectId}/roadmap`;
            if (tab === 'team') return `/projects/${projectId}/members`;
            if (tab === 'financials') return `/projects/${projectId}/financials`;
            return appendMergedSearch(`/projects/${projectId}/tasks`, search);
        }
    }

    const invoiceMatch = /^\/portal\/invoices\/([^/]+)$/.exec(cleanPath);
    if (invoiceMatch) return appendMergedSearch(`/invoices/${invoiceMatch[1]}`, search);
    if (cleanPath === '/portal/invoices') return appendMergedSearch('/invoices', search);

    const quotationMatch = /^\/portal\/quotations\/([^/]+)$/.exec(cleanPath);
    if (quotationMatch) return appendMergedSearch(`/quotations/${quotationMatch[1]}`, search);
    if (cleanPath === '/portal/quotations') return appendMergedSearch('/quotations', search);

    const contractMatch = /^\/portal\/contracts\/([^/]+)$/.exec(cleanPath);
    if (contractMatch) return appendMergedSearch(`/contracts/${contractMatch[1]}`, search);
    if (cleanPath === '/portal/contracts') return appendMergedSearch('/contracts', search);

    if (cleanPath === '/portal/documents') return appendMergedSearch('/documents', search);

    const ticketMatch = /^\/portal\/tickets\/([^/]+)$/.exec(cleanPath);
    if (ticketMatch) return appendMergedSearch(`/helpdesk/${ticketMatch[1]}`, search);
    if (cleanPath === '/portal/tickets') return appendMergedSearch('/helpdesk', search);

    return null;
}

/**
 * Rewrites same-app `<a href>` links inside rendered comments/descriptions for the
 * active surface so staff share links open directly inside `/portal/...` on Client Portal.
 */
export function rewriteHrefForSurface(
    rawHref: string,
    surface: 'staff' | 'portal',
    currentOrigin?: string
): string {
    if (!rawHref) return rawHref;
    const trimmed = rawHref.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('mailto:') || trimmed.startsWith('tel:')) {
        return rawHref;
    }

    const origin = currentOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '');
    let pathname = '';
    let search = '';
    let hash = '';
    let isKnownAppUrl = false;

    if (trimmed.startsWith('/') && !trimmed.startsWith('//')) {
        try {
            const parsed = new URL(trimmed, 'http://local.invalid');
            pathname = parsed.pathname;
            search = parsed.search;
            hash = parsed.hash;
            isKnownAppUrl = true;
        } catch {
            return rawHref;
        }
    } else if (/^https?:\/\//i.test(trimmed)) {
        try {
            const parsed = new URL(trimmed);
            if ((origin && parsed.origin === origin) || KNOWN_APP_HOSTS.has(parsed.hostname.toLowerCase())) {
                pathname = parsed.pathname;
                search = parsed.search;
                hash = parsed.hash;
                isKnownAppUrl = true;
            }
        } catch {
            return rawHref;
        }
    }

    if (!isKnownAppUrl) return rawHref;

    if (surface === 'portal') {
        if (pathname.startsWith('/portal')) {
            return `${pathname}${search}${hash}`;
        }
        const mapped = mapStaffPathToPortalPath(pathname, search);
        // Only rewrite when the link maps to a concrete portal view (avoid turning
        // unrelated internal links into `/portal/dashboard` silently).
        if (mapped !== '/portal/dashboard') {
            return `${mapped}${hash}`;
        }
        return rawHref;
    }

    if (pathname.startsWith('/portal')) {
        const mapped = mapPortalPathToStaffPath(pathname, search);
        if (mapped) return `${mapped}${hash}`;
    }

    return rawHref;
}
