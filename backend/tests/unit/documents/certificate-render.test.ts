import axios from 'axios';
import prisma from '@/prisma/client';
import { StorageService } from '@/services/storage.service';
import {
    buildCertificateVariables,
    getDefaultTemplate,
    renderCertificatePdf,
    renderTemplate,
} from '@/services/certificate-render.service';

// D12-B1: shared certificate render service.
// Variables map + escaping + Gotenberg/storage/DB flow controller se extract
// hua hai - ye tests extraction ko pin karte hain (single handler unchanged).
jest.mock('@/prisma/client', () => ({
    certificate: { update: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), deleteFile: jest.fn() },
}));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

const baseCert = (overrides: any = {}) => ({
    id: 'cert1',
    companyId: 'comp1',
    certificateNo: 'CERT-2026-0001',
    type: 'custom',
    title: 'Best Employee',
    issuedDate: new Date('2026-01-05'),
    customFields: null,
    pdfPath: null,
    employee: {
        firstName: 'Ram',
        lastName: 'Sharma',
        email: 'ram@example.com',
        employeeId: 'EMP-1',
        dateOfJoining: new Date('2020-01-01'),
    },
    student: null,
    template: { content: '<p>{{employee_name}} ({{certificate_no}})</p>' },
    company: {
        name: 'Applizor',
        pdfContinuationTop: 80,
        pdfMarginRight: 40,
        pdfMarginBottom: 80,
        pdfMarginLeft: 40,
        pdfMarginTop: 180,
    },
    ...overrides,
});

const getRenderedHtml = (): string => {
    const formData = (axios.post as jest.Mock).mock.calls[0][1];
    return formData.getBuffer().toString('utf8');
};

beforeEach(() => {
    jest.clearAllMocks();
    process.env.GOTENBERG_URL = 'http://gotenberg.test:3000';
    (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('pdf') });
    (StorageService.uploadFile as jest.Mock).mockResolvedValue('certificates/new.pdf');
    (StorageService.deleteFile as jest.Mock).mockResolvedValue(undefined);
    (prisma.certificate.update as jest.Mock).mockResolvedValue({ id: 'cert1' });
});

describe('certificate render service', () => {
    describe('renderTemplate', () => {
        it('values HTML-escape karta hai aur unknown placeholder chhod deta hai', () => {
            const html = renderTemplate('<p>{{name}}</p><p>{{missing}}</p>', { name: '<b>A & B</b>' });

            expect(html).toBe('<p>&lt;b&gt;A &amp; B&lt;/b&gt;</p><p>{{missing}}</p>');
        });

        it('$& jaisa value corrupt nahi hota (function replacer)', () => {
            const html = renderTemplate('<p>{{name}}</p>', { name: 'A$&B' });

            expect(html).toBe('<p>A$&amp;B</p>');
        });
    });

    describe('buildCertificateVariables', () => {
        it('employee fallback values deta hai aur missing optionals empty string', () => {
            const vars = buildCertificateVariables(baseCert());

            expect(vars.employee_name).toBe('Ram Sharma');
            expect(vars.recipient_name).toBe('Ram Sharma');
            expect(vars.employee_id).toBe('EMP-1');
            expect(vars.certificate_no).toBe('CERT-2026-0001');
            expect(vars.company_name).toBe('Applizor');
            expect(vars.course_name).toBe('');
            expect(vars.grade).toBe('');
        });

        it('student recipient employee se precedence leta hai', () => {
            const vars = buildCertificateVariables(baseCert({
                student: {
                    firstName: 'Sita',
                    lastName: 'Verma',
                    email: 'sita@example.com',
                    studentId: 'STU-9',
                },
            }));

            expect(vars.employee_name).toBe('Sita Verma');
            expect(vars.student_name).toBe('Sita Verma');
            expect(vars.employee_id).toBe('STU-9');
            expect(vars.employee_email).toBe('sita@example.com');
            expect(vars.student_email).toBe('sita@example.com');
        });

        it('customFields base variables override nahi karte', () => {
            const vars = buildCertificateVariables(baseCert({
                customFields: { certificate_no: 'HACK-NO', employee_name: 'HACK-NAME', extra: 'ok' },
            }));

            expect(vars.certificate_no).toBe('CERT-2026-0001');
            expect(vars.employee_name).toBe('Ram Sharma');
            expect(vars.extra).toBe('ok');
        });
    });

    describe('renderCertificatePdf', () => {
        it('Gotenberg se render karke storage par upload karta hai, purana PDF delete karta hai aur row update karta hai', async () => {
            jest.spyOn(Date, 'now').mockReturnValue(1234567890);
            const cert = baseCert({ pdfPath: 'certificates/old.pdf' });

            const result = await renderCertificatePdf(cert);

            expect(axios.post).toHaveBeenCalledWith(
                'http://gotenberg.test:3000/forms/chromium/convert/html',
                expect.anything(),
                expect.objectContaining({ responseType: 'arraybuffer', timeout: 30000 }),
            );

            const html = getRenderedHtml();
            expect(html).toContain('Ram Sharma');
            expect(html).toContain('CERT-2026-0001');
            expect(html).toContain('@page :first');

            expect(StorageService.uploadFile).toHaveBeenCalledWith(
                Buffer.from('pdf'),
                'certificates/CERT-2026-0001_1234567890.pdf',
                'application/pdf',
                'comp1',
            );
            expect(StorageService.deleteFile).toHaveBeenCalledWith('certificates/old.pdf', 'comp1');
            expect(prisma.certificate.update).toHaveBeenCalledWith({
                where: { id: 'cert1' },
                data: { pdfPath: 'certificates/new.pdf' },
            });
            expect(result).toEqual({ pdfPath: 'certificates/new.pdf' });
        });

        it('pdfPath pehle se na ho to delete nahi hota', async () => {
            await renderCertificatePdf(baseCert());

            expect(StorageService.deleteFile).not.toHaveBeenCalled();
        });

        it('template na ho to default template use hota hai aur values escaped hoti hain', async () => {
            const cert = baseCert({
                template: null,
                employee: { ...baseCert().employee, firstName: '<script>x</script>' },
            });

            await renderCertificatePdf(cert);

            const html = getRenderedHtml();
            expect(html).toContain('Certificate No: CERT-2026-0001');
            expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
            expect(html).not.toContain('<script>x</script>');
        });

        it('Gotenberg fail ho to error propagate hota hai aur row update nahi hoti', async () => {
            (axios.post as jest.Mock).mockRejectedValue(new Error('gotenberg down'));

            await expect(renderCertificatePdf(baseCert())).rejects.toThrow('gotenberg down');
            expect(prisma.certificate.update).not.toHaveBeenCalled();
        });

        it('default template har type ke liye valid placeholder HTML deta hai', () => {
            for (const type of ['course', 'internship', 'experience', 'custom']) {
                expect(getDefaultTemplate(type)).toContain('{{certificate_no}}');
            }
        });
    });
});
