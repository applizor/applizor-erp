import axios from 'axios';
import { Readable } from 'stream';
import prisma from '@/prisma/client';
import { PDFService } from '@/services/pdf.service';
import { StorageService } from '@/services/storage.service';

jest.mock('@/prisma/client', () => ({
    payroll: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { getFileBuffer: jest.fn(), extractKey: jest.fn() },
}));
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));
// Real StorageService (tenant-prefix test) ke liye S3 client network-free rakho.
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn(() => ({ send: jest.fn() })),
    PutObjectCommand: jest.fn(),
    DeleteObjectCommand: jest.fn(),
    GetObjectCommand: jest.fn(),
}));
jest.mock('@aws-sdk/lib-storage', () => ({ Upload: jest.fn() }));
jest.mock('@aws-sdk/s3-request-presigner', () => ({ getSignedUrl: jest.fn() }));
jest.mock('@/services/graph-token.service', () => ({ getMicrosoftGraphToken: jest.fn() }));
jest.mock('@/services/graph.client', () => ({
    graphDelete: jest.fn(),
    graphGetBinary: jest.fn(),
    graphPost: jest.fn(),
    graphPut: jest.fn(),
}));

const sentHtml = () => {
    const formData = (axios.post as jest.Mock).mock.calls[0][1];
    return formData.getBuffer().toString('utf8');
};

// PM-5c item 1: interpolated DATA values HTML-escaped, template HTML untouched.
describe('PDFService.generateGenericPDF HTML escaping', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('pdf') });
    });

    it('employee name escape karke Gotenberg ko bhejta hai', async () => {
        await PDFService.generateGenericPDF('<html><body>[EMPLOYEE_NAME]</body></html>', {
            employee: { firstName: '<script>x</script>', lastName: '' },
            company: {},
        });

        const html = sentHtml();
        expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
        expect(html).not.toContain('<script>x</script>');
    });

    it('$& wala value function replacer se bina corruption ke jata hai', async () => {
        await PDFService.generateGenericPDF('<html><body>[EMPLOYEE_NAME]</body></html>', {
            employee: { firstName: 'A$&B', lastName: '' },
            company: {},
        });

        const html = sentHtml();
        expect(html).toContain('A$&amp;B');
        // String replacement hoti to $& match text se expand ho jata.
        expect(html).not.toContain('[EMPLOYEE_NAME]');
        expect(html).not.toContain('A[EMPLOYEE_NAME]amp;B');
    });
});

// Fix pass: clientSignature sirf valid image data URI ho to emit hota hai.
describe('PDFService client signature validation', () => {
    const baseQuotation = () => ({
        company: { id: 'comp1', name: 'Applizor', invoiceSettings: {} },
        items: [],
        subtotal: 0,
        tax: 0,
        discount: 0,
        total: 0,
        currency: 'INR',
        clientName: 'Client',
        useLetterhead: false,
    });

    beforeEach(() => {
        jest.clearAllMocks();
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('pdf') });
    });

    it('invalid signature HTML me emit nahi hoti', async () => {
        await PDFService.generateQuotationPDF({
            ...baseQuotation(),
            clientSignature: 'javascript:alert(1)',
        });

        const html = sentHtml();
        expect(html).not.toContain('javascript:alert(1)');
        expect(html).not.toContain('<img src="javascript');
    });

    it('valid png data URI emit hoti hai', async () => {
        const signature = 'data:image/png;base64,iVBORw0KGgo=';
        await PDFService.generateQuotationPDF({ ...baseQuotation(), clientSignature: signature });

        expect(sentHtml()).toContain(`<img src="${signature}"`);
    });

    it('svg/text data URI reject hoti hai', async () => {
        await PDFService.generateQuotationPDF({
            ...baseQuotation(),
            clientSignature: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=',
        });

        expect(sentHtml()).not.toContain('data:image/svg+xml');
    });
});

// PM-5c item 2: getImageBase64 SSRF guard.
describe('PDFService.getImageBase64 SSRF guard', () => {
    beforeEach(() => {
        jest.clearAllMocks();
    });

    it('external http(s) URL reject hota hai aur axios call nahi hota', async () => {
        (StorageService.extractKey as jest.Mock).mockReturnValue('latest/meta-data/iam/security-credentials/');
        (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(null);

        const result = await PDFService.getImageBase64('http://169.254.169.254/latest/meta-data/iam/security-credentials/');

        expect(result).toBe('');
        expect(axios.get).not.toHaveBeenCalled();
    });

    it('data URI as-is return hota hai', async () => {
        await expect(PDFService.getImageBase64('data:image/png;base64,AAA')).resolves.toBe('data:image/png;base64,AAA');
        expect(axios.get).not.toHaveBeenCalled();
    });

    it('/uploads path StorageService se allowed hai (companyId pass hota hai)', async () => {
        (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(Buffer.from('img'));

        const result = await PDFService.getImageBase64('/uploads/logo.png', 'comp1');

        expect(StorageService.getFileBuffer).toHaveBeenCalledWith('/uploads/logo.png', 'comp1');
        expect(result).toBe(`data:image/png;base64,${Buffer.from('img').toString('base64')}`);
    });

    it('storage URL (S3 key) StorageService se fetch hota hai, axios se nahi', async () => {
        (StorageService.extractKey as jest.Mock).mockReturnValue('comp1/logo.png');
        (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(Buffer.from('img'));

        const result = await PDFService.getImageBase64('https://s3.example.com/bucket/comp1/logo.png', 'comp1');

        expect(StorageService.getFileBuffer).toHaveBeenCalledWith('comp1/logo.png', 'comp1');
        expect(axios.get).not.toHaveBeenCalled();
        expect(result).toBe(`data:image/png;base64,${Buffer.from('img').toString('base64')}`);
    });

    it('storage fetch fail ho to http URL fallback nahi (empty)', async () => {
        (StorageService.extractKey as jest.Mock).mockReturnValue('comp1/missing.png');
        (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(null);

        const result = await PDFService.getImageBase64('https://s3.example.com/bucket/comp1/missing.png');

        expect(result).toBe('');
        expect(axios.get).not.toHaveBeenCalled();
    });

    it('non-http storage lookup fail ho to bhi raw filePath fallback nahi (empty)', async () => {
        (StorageService.getFileBuffer as jest.Mock).mockResolvedValue(null);

        const result = await PDFService.getImageBase64('comp1/missing.png', 'comp1');

        expect(result).toBe('');
    });
});

// Fix pass: storage read tenant prefix ke andar hi allowed.
describe('StorageService tenant prefix', () => {
    const { StorageService: RealStorageService, isStorageKeyAllowedForCompany } =
        jest.requireActual('@/services/storage.service');

    it('prefix helper: apni company true, dusri false, /uploads allowed', () => {
        expect(isStorageKeyAllowedForCompany('comp-a/doc.pdf', 'comp-a')).toBe(true);
        expect(isStorageKeyAllowedForCompany('comp-b/doc.pdf', 'comp-a')).toBe(false);
        expect(isStorageKeyAllowedForCompany('/uploads/logo.png', 'comp-a')).toBe(true);
        expect(isStorageKeyAllowedForCompany('comp-a/doc.pdf', undefined)).toBe(false);
    });

    it('dusri company ka key getFileBuffer se reject hota hai (null, S3 read nahi)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsRegion: 'us-east-1',
                awsBucketName: 'bucket-1',
            },
        });

        // Pre-warm: same config → memoized S3Client; phir send ko real body do.
        const { S3Client } = jest.requireMock('@aws-sdk/client-s3');
        (S3Client as jest.Mock).mockImplementation(() => ({ send: jest.fn() }));
        await RealStorageService.getFileBuffer('comp-a/warm.pdf', 'comp-a');
        const client = (S3Client as jest.Mock).mock.results[0].value;
        client.send.mockResolvedValue({ Body: Readable.from([Buffer.from('secret')]) });

        const result = await RealStorageService.getFileBuffer('comp-b/secret.pdf', 'comp-a');

        expect(result).toBeNull();
        // Prefix check S3 request se pehle lagta hai: send sirf warm-up call par hua.
        expect(client.send).toHaveBeenCalledTimes(1);
    });
});
