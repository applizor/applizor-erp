import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { PDFService } from '@/services/pdf.service';
import { previewDocument } from '@/controllers/document.controller';

jest.mock('@/prisma/client', () => ({
    documentTemplate: { findUnique: jest.fn() },
    employee: { findUnique: jest.fn() },
    client: { findUnique: jest.fn() },
    company: { findUnique: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: { getImageBase64: jest.fn() } }));
jest.mock('@/services/document.service', () => ({ DocumentGenerationService: {} }));
jest.mock('@/services/email.service', () => ({ notifyDocumentStatus: jest.fn() }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

// QA fix pass item 2: preview me data values escaped + function replacer.
describe('previewDocument escaping', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
        (PDFService.getImageBase64 as jest.Mock).mockResolvedValue(undefined);
        (prisma.documentTemplate.findUnique as jest.Mock).mockResolvedValue({
            id: 'tpl1',
            content: '<p>[EMPLOYEE_NAME]</p>',
            pdfMarginTop: null,
            pdfMarginBottom: null,
            pdfMarginLeft: null,
            pdfMarginRight: null,
            pdfContinuationTop: null,
        });
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
            id: 'emp1',
            firstName: '<script>x</script>',
            lastName: '',
            companyId: 'comp1',
            company: { id: 'comp1', name: 'Applizor' },
            department: null,
            position: null,
        });
    });

    const req = () => ({
        user: { id: 'u1', companyId: 'comp1', roles: [] },
        body: { templateId: 'tpl1', employeeId: 'emp1' },
        params: {},
        query: {},
    } as any);

    it('<script> wala field escaped HTML me return hota hai', async () => {
        const res = mockRes();
        await previewDocument(req(), res);

        const html = res.json.mock.calls[0][0].html;
        expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
        expect(html).not.toContain('<script>x</script>');
    });

    it('$& wala value corrupt nahi hota', async () => {
        (prisma.employee.findUnique as jest.Mock).mockResolvedValue({
            id: 'emp1',
            firstName: 'A$&B',
            lastName: '',
            companyId: 'comp1',
            company: { id: 'comp1', name: 'Applizor' },
            department: null,
            position: null,
        });

        const res = mockRes();
        await previewDocument(req(), res);

        const html = res.json.mock.calls[0][0].html;
        expect(html).toContain('A$&amp;B');
        expect(html).not.toContain('A[EMPLOYEE_NAME]amp;B');
    });
});
