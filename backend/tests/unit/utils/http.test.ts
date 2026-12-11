import { buildContentDisposition } from '@/utils/http';

// TC-DOC-09 (Auto): download filenames ke liye RFC5987 Content-Disposition (latest commit wala fix).
describe('buildContentDisposition', () => {
    it('simple ascii filename: fallback + filename* dono sahi', () => {
        expect(buildContentDisposition('invoice.pdf')).toBe(
            `attachment; filename="invoice.pdf"; filename*=UTF-8''invoice.pdf`,
        );
    });

    it('unicode filename: fallback me underscore, filename* me percent-encoded asal naam', () => {
        const name = 'बिल.pdf';
        const header = buildContentDisposition(name);
        expect(header).toContain(`filename*=UTF-8''${encodeURIComponent(name)}`);
        const fallback = header.split(';')[1];
        expect(fallback).not.toContain('बिल');
        expect(fallback).toContain('.pdf');
    });

    it('CR/LF strip hote hain (header injection guard)', () => {
        const header = buildContentDisposition('a\r\nb.pdf');
        expect(header).not.toContain('\r');
        expect(header).not.toContain('\n');
        expect(header).toContain('ab.pdf');
    });

    it('inline type respect hota hai', () => {
        expect(buildContentDisposition('x.pdf', 'inline')).toContain('inline;');
    });

    it('quotes/semicolons fallback me underscore ban jate hain', () => {
        const header = buildContentDisposition('a";b.pdf');
        expect(header.split(';')[1]).toBe(' filename="a__b.pdf"');
    });
});
