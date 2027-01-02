import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import { Readable } from 'stream';
import prisma from '@/prisma/client';
import { S3Client, GetObjectCommand } from '@aws-sdk/client-s3';
import { PDFService } from '@/services/pdf.service';
import { StorageService, isStorageKeyAllowedForCompany } from '@/services/storage.service';
import { invalidate } from '@/utils/config-cache';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        company: { findUnique: jest.fn() },
        payroll: { findMany: jest.fn() },
    },
}));

const mockS3Send = jest.fn();
jest.mock('@aws-sdk/client-s3', () => ({
    S3Client: jest.fn(),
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
jest.mock('axios', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

const sentGotenbergHtml = () => {
    const formData = (axios.post as jest.Mock).mock.calls[0][1];
    return formData.getBuffer().toString('utf8');
};

describe('PDF & Storage root-cause fixes', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        invalidate('');
        (S3Client as unknown as jest.Mock).mockImplementation(() => ({ send: mockS3Send }));
        (GetObjectCommand as unknown as jest.Mock).mockImplementation((input: any) => ({ input }));
    });

    it('extracts custom S3 bucket key and loads digitalSignature in PDFService.getImageBase64', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsRegion: 'ap-south-1',
                awsBucketName: 'custom-prod-bucket',
            },
        });
        mockS3Send.mockResolvedValue({ Body: Readable.from([Buffer.from('png-bytes')]) });

        const url = 'https://s3.ap-south-1.amazonaws.com/custom-prod-bucket/comp-custom-1/signatures/sig_comp-custom-1_1700000000.png';
        const dataUri = await PDFService.getImageBase64(url, 'comp-custom-1');

        expect(dataUri).toBe(`data:image/png;base64,${Buffer.from('png-bytes').toString('base64')}`);
    });

    it('allows legacy pre-prefix company asset keys while blocking other tenants', () => {
        expect(isStorageKeyAllowedForCompany('signatures/sig_comp1_1700000000.png', 'comp1')).toBe(true);
        expect(isStorageKeyAllowedForCompany('logos/logo_comp1_1700000000.png', 'comp1')).toBe(true);
        expect(isStorageKeyAllowedForCompany('letterheads/letterhead_comp1_1700000000.pdf', 'comp1')).toBe(true);
        expect(isStorageKeyAllowedForCompany('letterheads/continuationSheet_comp1_1700000000.pdf', 'comp1')).toBe(true);

        expect(isStorageKeyAllowedForCompany('signatures/sig_comp2_1700000000.png', 'comp1')).toBe(false);
        expect(isStorageKeyAllowedForCompany('documents/doc_comp1_1700000000.pdf', 'comp1')).toBe(false);
    });

    it('falls back to local uploads directory for legacy /uploads paths when S3 misses', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsRegion: 'ap-south-1',
                awsBucketName: 'applizor-erp',
            },
        });
        mockS3Send.mockRejectedValue(new Error('NoSuchKey'));

        const uploadsDir = path.join(process.cwd(), 'uploads', 'signatures');
        fs.mkdirSync(uploadsDir, { recursive: true });
        const tempFile = path.join(uploadsDir, 'test_sig_fallback.png');
        fs.writeFileSync(tempFile, Buffer.from('local-sig-bytes'));

        try {
            const buf = await StorageService.getFileBuffer('/uploads/signatures/test_sig_fallback.png', 'comp1');
            expect(buf?.toString()).toBe('local-sig-bytes');
        } finally {
            if (fs.existsSync(tempFile)) fs.unlinkSync(tempFile);
        }
    });

    it('uses image/webp MIME type for .webp images', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsRegion: 'ap-south-1',
                awsBucketName: 'applizor-erp',
            },
        });
        mockS3Send.mockResolvedValue({ Body: Readable.from([Buffer.from('webp-bytes')]) });

        const dataUri = await PDFService.getImageBase64('comp-webp/signatures/sig_comp-webp_1.webp', 'comp-webp');
        expect(dataUri).toBe(`data:image/webp;base64,${Buffer.from('webp-bytes').toString('base64')}`);
    });

    it('renders rich HTML quotation description cleanly while stripping unsafe scripts', async () => {
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('%PDF-1.4') });

        await PDFService.generateQuotationPDF({
            quotationNumber: 'QTN-2027-001',
            quotationDate: new Date('2027-01-01'),
            company: { id: 'comp-q1', name: 'Applizor' },
            description: '<p><strong>Scope:</strong> Build ERP</p><script>alert(1)</script>',
            items: [],
            subtotal: 0,
            tax: 0,
            discount: 0,
            total: 0,
            currency: 'INR',
            useLetterhead: false,
        });

        const html = sentGotenbergHtml();
        expect(html).toContain('<p><strong>Scope:</strong> Build ERP</p>');
        expect(html).not.toContain('&lt;p&gt;');
        expect(html).not.toContain('<script>');
    });

    it('reads signatoryName and signatoryDesignation from top-level invoiceSettings as well as company.invoiceSettings', async () => {
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('%PDF-1.4') });

        await PDFService.generateInvoicePDF({
            invoiceNumber: 'INV-2027-001',
            invoiceDate: new Date('2027-01-01'),
            company: {
                id: 'comp-sig-1',
                name: 'Acme Corp',
                digitalSignature: 'data:image/png;base64,iVBORw0KGgo=',
            },
            invoiceSettings: {
                signatoryName: 'Jane Director',
                signatoryDesignation: 'Chief Financial Officer',
                showSignature: true,
            },
            items: [],
            subtotal: 100,
            tax: 0,
            discount: 0,
            total: 100,
            currency: 'INR',
            useLetterhead: false,
        });

        const html = sentGotenbergHtml();
        expect(html).toContain('Jane Director');
        expect(html).toContain('Chief Financial Officer');
        expect(html).not.toContain('Arun Kumar Vishwakarma');
    });

    it('applies letterhead only on page 1 when contract letterheadMode is MODE_B and both pages in MODE_A', async () => {
        const contentDoc = await PDFDocument.create();
        const cp1 = contentDoc.addPage([595, 842]);
        cp1.drawText('Page 1 body', { x: 40, y: 700 });
        const cp2 = contentDoc.addPage([595, 842]);
        cp2.drawText('Page 2 body', { x: 40, y: 700 });
        const contentBytes = Buffer.from(await contentDoc.save());

        const letterheadDoc = await PDFDocument.create();
        const lhPage = letterheadDoc.addPage([600, 850]);
        lhPage.drawText('LETTERHEAD_PAGE_1', { x: 40, y: 780 });
        const letterheadBytes = Buffer.from(await letterheadDoc.save());

        const contDoc = await PDFDocument.create();
        const cPage = contDoc.addPage([610, 860]);
        cPage.drawText('CONTINUATION_PAGE', { x: 40, y: 780 });
        const contBytes = Buffer.from(await contDoc.save());

        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsRegion: 'ap-south-1',
                awsBucketName: 'applizor-erp',
            },
        });
        mockS3Send.mockImplementation(({ input }: any) => {
            if (input.Key.includes('letterhead')) {
                return Promise.resolve({ Body: Readable.from([letterheadBytes]) });
            }
            if (input.Key.includes('continuation')) {
                return Promise.resolve({ Body: Readable.from([contBytes]) });
            }
            return Promise.reject(new Error('Not found'));
        });
        (axios.post as jest.Mock).mockResolvedValue({ data: contentBytes });

        const outModeB = await PDFService.generateContractPDF({
            id: 'ct-1',
            title: 'MSA',
            content: '<p>Contract body</p>',
            date: new Date('2027-01-01'),
            company: {
                id: 'comp-ct',
                name: 'Applizor',
                letterhead: 'comp-ct/letterhead.pdf?X-Amz-Signature=abc',
                continuationSheet: 'comp-ct/continuation.pdf?X-Amz-Signature=abc',
            },
            client: { name: 'Client' },
            useLetterhead: true,
            letterheadMode: 'MODE_B',
        });

        const html = sentGotenbergHtml();
        expect(html).toContain('@page {\n            margin: 40px;');

        const parsedB = await PDFDocument.load(outModeB);
        expect(parsedB.getPageCount()).toBe(2);
        expect(parsedB.getPage(0).getSize()).toEqual({ width: 600, height: 850 });
        expect(parsedB.getPage(1).getSize()).toEqual({ width: 595, height: 842 });
        const requestedKeysB = mockS3Send.mock.calls.map((c: any) => c[0].input.Key);
        expect(requestedKeysB.some((k: string) => k.includes('letterhead'))).toBe(true);
        expect(requestedKeysB.some((k: string) => k.includes('continuation'))).toBe(false);

        const outModeA = await PDFService.generateContractPDF({
            id: 'ct-1',
            title: 'MSA',
            content: '<p>Contract body</p>',
            date: new Date('2027-01-01'),
            company: {
                id: 'comp-ct',
                name: 'Applizor',
                letterhead: 'comp-ct/letterhead.pdf?X-Amz-Signature=abc',
                continuationSheet: 'comp-ct/continuation.pdf?X-Amz-Signature=abc',
            },
            client: { name: 'Client' },
            useLetterhead: true,
            letterheadMode: 'MODE_A',
        });

        const parsedA = await PDFDocument.load(outModeA);
        expect(parsedA.getPage(0).getSize()).toEqual({ width: 600, height: 850 });
        expect(parsedA.getPage(1).getSize()).toEqual({ width: 610, height: 860 });
    });

    it('replaces client, employee code, company phone tokens and uses template margin overrides in generateGenericPDF', async () => {
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('%PDF-1.4') });

        await PDFService.generateGenericPDF(
            '<p>Client: [CLIENT_NAME] ([CLIENT_EMAIL]) | Emp: [EMPLOYEE_CODE] | Tel: [COMPANY_PHONE]</p>',
            {
                useLetterhead: true,
                pdfMarginTop: 225,
                pdfMarginBottom: 95,
                pdfMarginLeft: 55,
                pdfMarginRight: 55,
                pdfContinuationTop: 110,
                company: {
                    id: 'comp-doc',
                    name: 'Applizor',
                    phone: '+91-9130309480',
                    pdfMarginTop: 180,
                },
                client: {
                    name: 'IT Lab Speed',
                    email: 'info@itlabspeed.com',
                },
                employee: {
                    firstName: 'Ravi',
                    lastName: 'Sharma',
                    employeeId: 'EMP-042',
                },
            }
        );

        const html = sentGotenbergHtml();
        expect(html).toContain('Client: IT Lab Speed (info@itlabspeed.com)');
        expect(html).toContain('Emp: EMP-042');
        expect(html).toContain('Tel: +91-9130309480');
        expect(html).toContain('margin-top: 225px;');
        expect(html).toContain('margin: 110px 55px 95px 55px;');
    });

    it('shows HTML company header when useLetterhead is false even if custom letterhead exists, and hides it when custom letterhead overlay is active', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsRegion: 'ap-south-1',
                awsBucketName: 'applizor-erp',
            },
        });
        mockS3Send.mockImplementation(() => Promise.resolve({ Body: Readable.from([Buffer.from('logo-bytes')]) }));
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('%PDF-1.4') });

        const baseInvoice = {
            invoiceNumber: 'INV-2027-002',
            invoiceDate: new Date('2027-01-01'),
            company: {
                id: 'comp-hdr',
                name: 'Applizor Softech LLP',
                address: 'Chhatarpur MP',
                gstin: '23ACMFA4913C1ZU',
                pan: 'ACMFA4913C',
                logo: 'comp-hdr/logos/logo.png',
                letterhead: 'comp-hdr/letterheads/lh.pdf',
            },
            invoiceSettings: { showHeader: true, showLogo: true, showGstin: true, showPan: true },
            items: [],
            subtotal: 100,
            tax: 0,
            discount: 0,
            total: 100,
            currency: 'INR',
        };

        // Case 1: useLetterhead=false -> no letterhead PDF overlaid, so HTML header MUST appear
        await PDFService.generateInvoicePDF({ ...baseInvoice, useLetterhead: false });
        const withoutLetterheadHtml = sentGotenbergHtml();
        expect(withoutLetterheadHtml).toContain('class="header"');
        expect(withoutLetterheadHtml).toContain('Chhatarpur MP');
        expect(withoutLetterheadHtml).toContain('GSTIN: 23ACMFA4913C1ZU');

        // Case 2: useLetterhead=true with custom letterhead -> HTML header MUST stay hidden
        jest.clearAllMocks();
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('%PDF-1.4') });
        await PDFService.generateInvoicePDF({ ...baseInvoice, useLetterhead: true });
        const withLetterheadHtml = sentGotenbergHtml();
        expect(withLetterheadHtml).not.toContain('Chhatarpur MP');
    });

    it('shows payslip HTML header when no letterhead is configured', async () => {
        (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('%PDF-1.4') });

        await PDFService.generatePayslip(
            {
                employeeId: 'emp-1',
                year: 2027,
                month: 1,
                grossSalary: 50000,
                deductions: 0,
                netSalary: 50000,
                earningsBreakdown: { Basic: 50000 },
                deductionsBreakdown: {},
                employee: {
                    firstName: 'Asha',
                    lastName: 'Verma',
                    employeeId: 'E01',
                    skills: {},
                },
            },
            {
                id: 'comp-pay',
                name: 'Applizor Softech LLP',
                city: 'Pune',
                gstin: '23ACMFA4913C1ZU',
                currency: 'INR',
            }
        );

        const html = sentGotenbergHtml();
        expect(html).toContain('REMUNERATION MANIFEST');
        expect(html).toContain('Applizor Softech LLP');
    });

    it('replaces [AUTHORIZED_SIGNATORY_SIGNATURE], [COMPANY_LOGO], and [MY_COMPANY_NAME] in contract HTML', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            storageConfig: {
                awsAccessKeyId: 'AK',
                awsSecretAccessKey: 'SK',
                awsRegion: 'ap-south-1',
                awsBucketName: 'applizor-erp',
            },
        });
        mockS3Send.mockImplementation(() => Promise.resolve({ Body: Readable.from([Buffer.from('asset-bytes')]) }));
        (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('%PDF-1.4') });

        await PDFService.generateContractPDF({
            id: 'ct-vars',
            title: 'Service Agreement',
            content: '<p>[MY_COMPANY_NAME]</p><p>[COMPANY_LOGO]</p><p>[AUTHORIZED_SIGNATORY_SIGNATURE]</p>',
            date: new Date('2027-01-01'),
            company: {
                id: 'comp-ct2',
                name: 'Applizor Softech LLP',
                logo: 'comp-ct2/logos/logo.png',
                digitalSignature: 'comp-ct2/signatures/sig.png',
            },
            client: { name: 'Client Co' },
            useLetterhead: false,
        });

        const html = sentGotenbergHtml();
        expect(html).toContain('<p>Applizor Softech LLP</p>');
        expect(html).not.toContain('[MY_COMPANY_NAME]');
        expect(html).not.toContain('[COMPANY_LOGO]');
        expect(html).not.toContain('[AUTHORIZED_SIGNATORY_SIGNATURE]');
        expect(html).toContain('<img src="data:image/png;base64,');
    });
});
