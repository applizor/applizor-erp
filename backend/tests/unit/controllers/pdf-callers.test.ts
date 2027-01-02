import prisma from '@/prisma/client';
import { PDFService } from '@/services/pdf.service';
import { PermissionService } from '@/services/permission.service';
import { downloadPDFPublic as downloadPublicInvoicePdf } from '@/controllers/invoice-public.controller';
import {
    downloadPDFPublic as downloadPublicQuotationPdf,
    downloadSignedQuotationPDFPublic,
} from '@/controllers/quotation-public.controller';
import { getInvoicePdf, getQuotationPdf } from '@/controllers/portal.controller';
import { previewDocument } from '@/controllers/document.controller';

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        invoice: { findFirst: jest.fn(), findUnique: jest.fn() },
        invoiceActivity: { create: jest.fn() },
        quotation: { findFirst: jest.fn(), findUnique: jest.fn() },
        quotationActivity: { create: jest.fn() },
        taxRate: { findMany: jest.fn() },
        documentTemplate: { findUnique: jest.fn() },
        employee: { findUnique: jest.fn() },
        client: { findUnique: jest.fn() },
        company: { findUnique: jest.fn() },
    },
}));
jest.mock('@/services/pdf.service', () => ({
    PDFService: {
        generateInvoicePDF: jest.fn(),
        generateQuotationPDF: jest.fn(),
        generateSignedQuotationPDF: jest.fn(),
        getImageBase64: jest.fn(),
    },
}));
jest.mock('@/services/payment.service', () => ({ __esModule: true, default: {} }));
jest.mock('@/services/document.service', () => ({ DocumentGenerationService: {} }));
jest.mock('@/services/email.service', () => ({ notifyDocumentStatus: jest.fn() }));
jest.mock('@/services/notification.service', () => ({ NotificationService: {} }));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const sampleCompany = {
    id: 'comp-123',
    name: 'Applizor Softech LLP',
    logo: 'comp-123/logos/logo.png',
    digitalSignature: 'comp-123/signatures/sig.png',
    letterhead: 'comp-123/letterheads/lh.pdf',
    continuationSheet: 'comp-123/letterheads/cont.pdf',
    gstin: '23ACMFA4913C1ZU',
    pan: 'ACMFA4913C',
    tan: 'BPLA19893G',
    bankName: 'PNB',
    bankAccountName: 'Applizor Softech LLP',
    bankAccountNumber: '9577002100002551',
    bankIfscCode: 'PUNB0957700',
    bankBranch: 'Nowgong',
    invoiceSettings: { showSignature: true, showBankDetails: true, signatoryName: 'Arun Kumar Vishwakarma' },
};

describe('PDF controller payloads pass company.id, settings, tax IDs & bank details', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (prisma.taxRate.findMany as jest.Mock).mockResolvedValue([]);
        (PDFService.generateInvoicePDF as jest.Mock).mockResolvedValue(Buffer.from('%PDF'));
        (PDFService.generateQuotationPDF as jest.Mock).mockResolvedValue(Buffer.from('%PDF'));
        (PDFService.generateSignedQuotationPDF as jest.Mock).mockResolvedValue(Buffer.from('%PDF'));
    });

    it('public invoice PDF passes company.id, bank details, pan/tan, includeBankDetails & isTaxInclusive', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue({
            id: 'inv-1',
            companyId: 'comp-123',
            invoiceNumber: 'INV-2027-00001',
            invoiceDate: new Date('2027-01-01'),
            dueDate: new Date('2027-01-31'),
            currency: 'INR',
            isTaxInclusive: true,
            includeBankDetails: true,
            subtotal: 1000,
            tax: 180,
            discount: 0,
            total: 1180,
            company: sampleCompany,
            client: { name: 'Ajay Kumar' },
            items: [],
        });

        const req: any = { params: { token: 'pub-tok' }, headers: {}, socket: {} };
        const res = mockRes();
        await downloadPublicInvoicePdf(req, res);

        expect(PDFService.generateInvoicePDF).toHaveBeenCalledWith(
            expect.objectContaining({
                isTaxInclusive: true,
                includeBankDetails: true,
                invoiceSettings: sampleCompany.invoiceSettings,
                company: expect.objectContaining({
                    id: 'comp-123',
                    pan: 'ACMFA4913C',
                    tan: 'BPLA19893G',
                    bankName: 'PNB',
                    bankAccountNumber: '9577002100002551',
                    invoiceSettings: sampleCompany.invoiceSettings,
                }),
            })
        );
    });

    it('public quotation PDF & signed quotation PDF pass company.id and isTaxInclusive', async () => {
        (prisma.quotation.findFirst as jest.Mock).mockResolvedValue({
            id: 'qtn-1',
            companyId: 'comp-123',
            quotationNumber: 'QTN-2027-00001',
            quotationDate: new Date('2027-01-01'),
            validUntil: new Date('2027-02-01'),
            currency: 'INR',
            isTaxInclusive: true,
            subtotal: 1000,
            tax: 180,
            discount: 0,
            total: 1180,
            clientAcceptedAt: new Date('2027-01-02'),
            clientSignature: 'data:image/png;base64,AAA',
            company: sampleCompany,
            client: { name: 'Ajay' },
            items: [],
        });

        const req: any = { params: { token: 'q-tok' }, headers: {}, socket: {} };
        await downloadPublicQuotationPdf(req, mockRes());
        expect(PDFService.generateQuotationPDF).toHaveBeenCalledWith(
            expect.objectContaining({
                isTaxInclusive: true,
                company: expect.objectContaining({ id: 'comp-123' }),
            })
        );

        await downloadSignedQuotationPDFPublic(req, mockRes());
        expect(PDFService.generateSignedQuotationPDF).toHaveBeenCalledWith(
            expect.objectContaining({
                isTaxInclusive: true,
                company: expect.objectContaining({ id: 'comp-123' }),
            })
        );
    });

    it('portal invoice & quotation PDF pass company.id, invoiceSettings & bank details', async () => {
        (prisma.invoice.findUnique as jest.Mock).mockResolvedValue({
            id: 'inv-p1',
            companyId: 'comp-123',
            clientId: 'client-1',
            status: 'sent',
            invoiceNumber: 'INV-P1',
            invoiceDate: new Date('2027-01-01'),
            dueDate: new Date('2027-01-31'),
            currency: 'INR',
            isTaxInclusive: false,
            includeBankDetails: true,
            subtotal: 500,
            tax: 0,
            discount: 0,
            total: 500,
            company: sampleCompany,
            client: { name: 'Portal Client' },
            items: [],
        });

        const invReq: any = { params: { id: 'inv-p1' }, clientId: 'client-1', headers: {}, socket: {} };
        await getInvoicePdf(invReq, mockRes());

        expect(PDFService.generateInvoicePDF).toHaveBeenCalledWith(
            expect.objectContaining({
                includeBankDetails: true,
                invoiceSettings: sampleCompany.invoiceSettings,
                company: expect.objectContaining({
                    id: 'comp-123',
                    pan: 'ACMFA4913C',
                    bankName: 'PNB',
                    bankAccountNumber: '9577002100002551',
                    invoiceSettings: sampleCompany.invoiceSettings,
                }),
            })
        );

        (prisma.quotation.findUnique as jest.Mock).mockResolvedValue({
            id: 'qtn-p1',
            companyId: 'comp-123',
            clientId: 'client-1',
            status: 'sent',
            quotationNumber: 'QTN-P1',
            quotationDate: new Date('2027-01-01'),
            validUntil: new Date('2027-02-01'),
            currency: 'INR',
            isTaxInclusive: true,
            subtotal: 500,
            tax: 0,
            discount: 0,
            total: 500,
            company: sampleCompany,
            client: { name: 'Portal Client' },
            items: [],
        });

        const qtnReq: any = {
            params: { id: 'qtn-p1' },
            clientId: 'client-1',
            portalActor: { companyId: 'comp-123', clientId: 'client-1', actorType: 'client' },
            headers: {},
            socket: {},
        };
        await getQuotationPdf(qtnReq, mockRes());

        expect(PDFService.generateQuotationPDF).toHaveBeenCalledWith(
            expect.objectContaining({
                isTaxInclusive: true,
                invoiceSettings: sampleCompany.invoiceSettings,
                company: expect.objectContaining({
                    id: 'comp-123',
                    pan: 'ACMFA4913C',
                    tan: 'BPLA19893G',
                    invoiceSettings: sampleCompany.invoiceSettings,
                }),
            })
        );
    });

    it('previewDocument renders real img tags for signature/logo while still escaping XSS in employee data', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
        (PDFService.getImageBase64 as jest.Mock).mockResolvedValue('data:image/png;base64,SIG123');
        (prisma.documentTemplate.findUnique as jest.Mock).mockResolvedValue({
            id: 'tpl-1',
            content: '<p>[EMPLOYEE_NAME] - [SIGNATURE] - [COMPANY_LOGO]</p>',
            pdfMarginTop: null,
            pdfMarginBottom: null,
            pdfMarginLeft: null,
            pdfMarginRight: null,
            pdfContinuationTop: null,
        });
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
            id: 'emp-1',
            firstName: '<script>evil()</script>',
            lastName: '',
            companyId: 'comp-123',
            company: { id: 'comp-123', name: 'Applizor', digitalSignature: 'sig.png', logo: 'logo.png' },
            department: null,
            position: null,
        });

        const res = mockRes();
        await previewDocument(
            {
                user: { id: 'u1', companyId: 'comp-123', roles: [] },
                body: { templateId: 'tpl-1', employeeId: 'emp-1' },
                params: {},
                query: {},
            } as any,
            res
        );

        const html = res.json.mock.calls[0][0].html;
        expect(html).toContain('&lt;script&gt;evil()&lt;/script&gt;');
        expect(html).toContain('<img src="data:image/png;base64,SIG123"');
        expect(html).not.toContain('&lt;img');
    });
});
