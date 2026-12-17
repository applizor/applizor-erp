import { escapeHtml, sanitizeImageDataUri } from '@/utils/html';

// PM-5c item 1: shared HTML escape helper (pdf.service + certificate.controller).
describe('escapeHtml', () => {
    it('script tags ko entities me badalta hai', () => {
        expect(escapeHtml('<script>x</script>')).toBe('&lt;script&gt;x&lt;/script&gt;');
    });

    it('ampersand, quotes dono escape hote hain', () => {
        expect(escapeHtml(`A & B "c" 'd'`)).toBe('A &amp; B &quot;c&quot; &#39;d&#39;');
    });

    it('already-escaped text ko double-escape karta hai (single pass)', () => {
        expect(escapeHtml('&lt;')).toBe('&amp;lt;');
    });

    it('null/undefined empty string, number string ban jata hai', () => {
        expect(escapeHtml(null)).toBe('');
        expect(escapeHtml(undefined)).toBe('');
        expect(escapeHtml(5)).toBe('5');
    });
});

// QA fix pass: signature values sirf inline raster image data URI.
describe('sanitizeImageDataUri', () => {
    it('valid png/jpeg/webp data URI allowed', () => {
        expect(sanitizeImageDataUri('data:image/png;base64,AAAA')).toBe('data:image/png;base64,AAAA');
        expect(sanitizeImageDataUri('data:image/jpeg;base64,AA==')).toBe('data:image/jpeg;base64,AA==');
        expect(sanitizeImageDataUri('data:image/webp;base64,AA==')).toBe('data:image/webp;base64,AA==');
    });

    it('http URL, svg, text/html data URI, script reject', () => {
        expect(sanitizeImageDataUri('https://evil.example/x.png')).toBe('');
        expect(sanitizeImageDataUri('data:image/svg+xml;base64,PHN2Zz4=')).toBe('');
        expect(sanitizeImageDataUri('data:text/html;base64,PHNjcmlwdD4=')).toBe('');
        expect(sanitizeImageDataUri('<script>alert(1)</script>')).toBe('');
        expect(sanitizeImageDataUri(undefined)).toBe('');
    });
});

