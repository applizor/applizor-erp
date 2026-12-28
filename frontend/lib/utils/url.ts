export const getBaseUrl = () => {
    const apiUrl = process.env.NEXT_PUBLIC_API_URL;

    // 1. Prioritize configured ENV var if it looks valid (strip trailing /api and slashes)
    if (apiUrl && apiUrl !== 'undefined' && apiUrl.length > 10 && (apiUrl.includes('.') || apiUrl.includes('localhost'))) {
        return apiUrl.trim().replace(/\/+$/, '').replace(/\/api$/i, '').replace(/\/+$/, '');
    }

    // 2. Fallback to browser origin if available
    if (typeof window !== 'undefined') {
        const origin = window.location.origin;
        if (origin && origin !== 'null' && origin.length > 5) {
            return origin;
        }
    }

    // 3. Last resort for SSR or missing config
    return 'http://localhost:5000';
};

/**
 * Safely resolves a path or absolute URL
 * Returns the URL unmodified if it already starts with http/https/data:
 * Otherwise prepends the backend base URL.
 */
export const resolveUrl = (path?: string | null): string => {
    if (!path) return '';
    if (path.startsWith('http://') || path.startsWith('https://') || path.startsWith('data:')) {
        return path;
    }
    const baseUrl = getBaseUrl();
    const separator = path.startsWith('/') ? '' : '/';
    return `${baseUrl}${separator}${path}`;
};
