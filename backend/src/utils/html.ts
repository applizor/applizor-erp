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

