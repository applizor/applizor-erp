export function buildContentDisposition(
    filename: string,
    type: 'attachment' | 'inline' = 'attachment'
): string {
    const safeName = (filename || 'download').replace(/[\r\n]/g, '');

    // ASCII fallback for legacy clients and Node header safety.
    const asciiFallback = safeName
        .replace(/[^\x20-\x7E]/g, '_')
        .replace(/["\\;]/g, '_');

    // RFC 5987 filename* for UTF-8 names.
    const encoded = encodeURIComponent(safeName)
        .replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);

    return `${type}; filename="${asciiFallback}"; filename*=UTF-8''${encoded}`;
}
