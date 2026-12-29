import axios from 'axios';

/**
 * Shared Microsoft Graph HTTP client.
 *
 * - Fixed host: callers pass only a path, never a URL (no SSRF surface).
 * - 15s timeout, retry 429/5xx at most 2 times (Retry-After respected).
 * - Errors are normalized to `{ message, status?, code? }` without leaking
 *   tokens or raw gateway payloads.
 */
export const GRAPH_API_BASE = 'https://graph.microsoft.com/v1.0';
export const GRAPH_TIMEOUT_MS = 15000;
export const GRAPH_MAX_RETRIES = 2;

export interface GraphApiError extends Error {
    status?: number;
    code?: string;
    isGraphError?: boolean;
}

const isRetryableStatus = (status: number | undefined): boolean =>
    status === 429 || (typeof status === 'number' && status >= 500 && status <= 599);

const toGraphError = (error: any): GraphApiError => {
    const status = error?.response?.status;
    const code = error?.response?.data?.error?.code || error?.code;
    const message =
        error?.response?.data?.error?.message || error?.message || 'Microsoft Graph request failed';

    const graphError = new Error(String(message)) as GraphApiError;
    if (typeof status === 'number') graphError.status = status;
    if (typeof code === 'string') graphError.code = code;
    graphError.isGraphError = true;
    return graphError;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

const retryDelayMs = (error: any, attempt: number): number => {
    const retryAfter = Number(error?.response?.headers?.['retry-after']);
    if (Number.isFinite(retryAfter) && retryAfter >= 0) return Math.min(retryAfter * 1000, 30000);
    return 250 * 2 ** attempt; // 250ms, 500ms
};

type GraphMethod = 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';

interface GraphRequestOptions {
    params?: Record<string, any>;
    body?: any;
    headers?: Record<string, string>;
    responseType?: 'arraybuffer' | 'stream';
}

const graphRequest = async <T = any>(
    method: GraphMethod,
    path: string,
    accessToken: string,
    options: GraphRequestOptions = {}
): Promise<T> => {
    if (typeof accessToken !== 'string' || !accessToken.trim()) {
        throw new Error('Microsoft Graph access token is required');
    }
    if (typeof path !== 'string' || !path.trim()) {
        throw new Error('Microsoft Graph path is required');
    }

    const normalizedPath = path.startsWith('/') ? path : `/${path}`;
    const url = `${GRAPH_API_BASE}${normalizedPath}`;

    let attempt = 0;
    for (;;) {
        try {
            const response = await axios.request({
                method,
                url,
                params: options.params,
                data: options.body,
                headers: {
                    'Content-Type': 'application/json',
                    ...(options.headers || {}),
                    Authorization: `Bearer ${accessToken}`,
                },
                responseType: options.responseType,
                timeout: GRAPH_TIMEOUT_MS,
            });
            return response.data as T;
        } catch (error: any) {
            const status = error?.response?.status;
            if (attempt < GRAPH_MAX_RETRIES && isRetryableStatus(status)) {
                await sleep(retryDelayMs(error, attempt));
                attempt += 1;
                continue;
            }
            throw toGraphError(error);
        }
    }
};

export const graphGet = <T = any>(
    path: string,
    accessToken: string,
    params?: Record<string, any>
): Promise<T> => graphRequest<T>('GET', path, accessToken, { params });

export const graphPost = <T = any>(path: string, accessToken: string, body?: any): Promise<T> =>
    graphRequest<T>('POST', path, accessToken, { body });

export const graphPatch = <T = any>(path: string, accessToken: string, body?: any): Promise<T> =>
    graphRequest<T>('PATCH', path, accessToken, { body });

/** Binary PUT (file upload); contentType sets the request Content-Type. */
export const graphPut = <T = any>(
    path: string,
    accessToken: string,
    body: any,
    contentType?: string
): Promise<T> =>
    graphRequest<T>('PUT', path, accessToken, {
        body,
        headers: contentType ? { 'Content-Type': contentType } : undefined,
    });

export const graphDelete = <T = any>(path: string, accessToken: string): Promise<T> =>
    graphRequest<T>('DELETE', path, accessToken);

/** GET returning raw binary data or a stream (file downloads). */
export const graphGetBinary = <T = any>(
    path: string,
    accessToken: string,
    responseType: 'arraybuffer' | 'stream'
): Promise<T> => graphRequest<T>('GET', path, accessToken, { responseType });
