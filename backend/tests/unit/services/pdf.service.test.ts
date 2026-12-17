import axios from 'axios';
import { PDFService } from '@/services/pdf.service';

jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

describe('PDFService', () => {
    describe('getBackgroundCSS', () => {
        it('should return simple margins if useLetterhead is false', async () => {
            const css = await PDFService.getBackgroundCSS({}, false);
            expect(css).toContain('@page { margin: 40px; }');
            expect(css).not.toContain('background-image');
        });

        it('should generate correct margins for Letterhead mode and never embed external URLs', async () => {
            const company = {
                pdfMarginTop: 150,
                pdfContinuationTop: 100,
                pdfMarginBottom: 50,
                pdfMarginLeft: 20,
                pdfMarginRight: 20,
                letterhead: 'http://example.com/lh.jpg',
                continuationSheet: 'http://example.com/cs.jpg'
            };

            const css = await PDFService.getBackgroundCSS(company, true);

            // First Page margins
            expect(css).toContain('margin-top: 150px;');

            // Continuation Page margins
            expect(css).toContain('margin: 100px 20px 50px 20px;');

            // SSRF guard: external http(s) URLs kabhi embed nahi hote.
            expect(css).not.toContain('http://example.com/lh.jpg');
            expect(css).not.toContain('http://example.com/cs.jpg');
        });

        it('should handle undefined continuation sheet gracefully', async () => {
            const company = {
                letterhead: 'http://example.com/lh.jpg',
            };

            const css = await PDFService.getBackgroundCSS(company, true);

            // Continuation page (standard margins, no bg)
            // Default constants: Top 80, Right 40, Bottom 80, Left 40
            expect(css).toContain('margin: 80px 40px 80px 40px;');
            expect(css).not.toContain('http://example.com/lh.jpg');
        });

        it('should not embed a storage key when the file cannot be read (no raw fallback)', async () => {
            const css = await PDFService.getBackgroundCSS({ letterhead: 'letterheads/lh.png' }, true);
            // Storage read fail (S3 unconfigured) par koi raw path/URL embed nahi hota.
            expect(css).not.toContain('background-image');
        });
    });

    // Batch R1 item 2: signed quotation PDF par public token print nahi hota.
    describe('generateSignedQuotationPDF', () => {
        it('generated HTML me public token / ID line nahi hoti', async () => {
            (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('pdf') });

            await PDFService.generateSignedQuotationPDF({
                quotationNumber: 'QTN-2026-0001',
                quotationDate: new Date('2026-01-01'),
                validUntil: new Date('2026-02-01'),
                company: { id: 'comp-1', name: 'Applizor' },
                client: { name: 'Acme' },
                items: [],
                subtotal: 0,
                tax: 0,
                discount: 0,
                total: 0,
                currency: 'INR',
                clientName: 'Acme',
                clientSignature: 'data:image/png;base64,iVBORw0KGgo=',
                clientAcceptedAt: new Date('2026-01-02'),
                signatureToken: 'tok_public_secret_123',
            } as any);

            const formData = (axios.post as jest.Mock).mock.calls[0][1];
            const html = formData.getBuffer().toString('utf8');

            expect(html).toContain('Accepted & Agreed');
            expect(html).not.toContain('tok_public_secret_123');
            expect(html).not.toContain('font-family: monospace; color: #9ca3af');
        });
    });
});
