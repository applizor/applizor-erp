const HTML_ENTITIES: Record<string, string> = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
};

/**
 * Escape a data value before interpolating it into an HTML template.
 * Template HTML stays untouched; only dynamic values pass through here.
 */
export function escapeHtml(value: unknown): string {
    if (value === null || value === undefined) return '';
    return String(value).replace(/[&<>"']/g, (char) => HTML_ENTITIES[char]);
}

/** Inline raster image data URI - client signature jaise values ke liye. */
export const SAFE_IMAGE_DATA_URI = /^data:image\/(png|jpe?g|webp);base64,[A-Za-z0-9+/=]+$/;

/**
 * Client-supplied image (signature) sirf inline raster data URI ho sakta hai.
 * Kuch bhi aur (http URL, svg, text/html data URI, script) -> ''.
 */
export function sanitizeImageDataUri(value: unknown): string {
    if (typeof value !== 'string') return '';
    const trimmed = value.trim();
    return SAFE_IMAGE_DATA_URI.test(trimmed) ? trimmed : '';
}

/**
 * Sanitize rich HTML content (e.g. Lexical editor output in quotation descriptions)
 * while preserving safe formatting tags and blocking script/handler/unsafe URL vectors.
 */
export function sanitizeRichHtml(value: unknown): string {
    if (value === null || value === undefined) return '';
    let html = String(value);

    // Strip executable/embedded blocks entirely (with contents)
    html = html.replace(/<\s*(script|style|iframe|object|embed|applet|svg|math)[^>]*>[\s\S]*?<\s*\/\s*\1\s*>/gi, '');
    // Strip standalone/self-closing dangerous tags
    html = html.replace(/<\s*\/?\s*(script|style|iframe|object|embed|applet|meta|link|base|form|input|button|textarea|select|svg|math)\b[^>]*>/gi, '');

    // Remove inline event handlers (onClick, onError, etc.)
    html = html.replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');

    // Neutralize dangerous URI schemes inside href/src/xlink:href/action/formaction
    html = html.replace(
        /(\s(?:href|src|xlink:href|action|formaction)\s*=\s*)(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi,
        (full, prefix, dq, sq, bare) => {
            const rawUrl = (dq ?? sq ?? bare ?? '').trim();
            const normalized = rawUrl.replace(/[\u0000-\u0020]+/g, '').toLowerCase();
            const isSafeDataImage = /^data:image\/(png|jpe?g|gif|webp);base64,/i.test(rawUrl);
            if (
                normalized.startsWith('javascript:') ||
                normalized.startsWith('vbscript:') ||
                (normalized.startsWith('data:') && !isSafeDataImage)
            ) {
                return `${prefix}""`;
            }
            return full;
        }
    );

    return html;
}

