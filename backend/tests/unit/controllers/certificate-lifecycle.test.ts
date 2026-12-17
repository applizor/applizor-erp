import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { StorageService } from '@/services/storage.service';
import axios from 'axios';
import {
    updateCertificate,
    issueCertificate,
    revokeCertificate,
    generateCertificatePDF,
    sendCertificateEmail,
    listCertificates,
} from '@/controllers/certificate.controller';

jest.mock('@/prisma/client', () => ({
    certificate: {
        findFirst: jest.fn(),
        findMany: jest.fn(),
        count: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
        findUnique: jest.fn(),
        create: jest.fn(),
        delete: jest.fn(),
    },
    employee: { findFirst: jest.fn() },
    student: { findFirst: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: {
        uploadFile: jest.fn(),
        deleteFile: jest.fn(),
        getFileStream: jest.fn(),
        getFileBuffer: jest.fn(),
    },
}));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    return res;
};

const mockReq = (overrides: any = {}) => ({
    params: {},
    body: {},
    query: {},
    user: { id: 'u1', companyId: 'comp1', roles: [] },
    ...overrides,
} as any);

const baseCert = (overrides: any = {}) => ({
    id: 'cert1',
    companyId: 'comp1',
    certificateNo: 'CERT-2026-0001',
    type: 'custom',
    title: 'Best Employee',
    issuedDate: new Date('2026-01-05'),
    status: 'draft',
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

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.certificate.update as jest.Mock).mockResolvedValue({ id: 'cert1' });
    (prisma.certificate.updateMany as jest.Mock).mockResolvedValue({ count: 1 });
    (prisma.certificate.findUnique as jest.Mock).mockResolvedValue({ id: 'cert1', status: 'issued' });
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
    (prisma.certificate.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.certificate.count as jest.Mock).mockResolvedValue(0);
});

// PM-5c item 4: certificate lifecycle transition table + vars/scope fixes.
describe('certificate lifecycle', () => {
    describe('updateCertificate', () => {
        it('body ka status whitelist me nahi hai (un-issue/resurrect nahi ho sakta)', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert());

            const res = mockRes();
            await updateCertificate(mockReq({ params: { id: 'cert1' }, body: { status: 'issued', title: 'New Title' } }), res);

            const data = (prisma.certificate.update as jest.Mock).mock.calls[0][0].data;
            expect(data).not.toHaveProperty('status');
            expect(data.title).toBe('New Title');
        });

        it('revoked certificate edit nahi hota', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'revoked' }));

            const res = mockRes();
            await updateCertificate(mockReq({ params: { id: 'cert1' }, body: { title: 'X' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.certificate.update).not.toHaveBeenCalled();
        });
    });

    describe('issueCertificate', () => {
        it('draft → issued allowed (conditional updateMany transaction me)', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'draft' }));

            const res = mockRes();
            await issueCertificate(mockReq({ params: { id: 'cert1' } }), res);

            expect(prisma.$transaction).toHaveBeenCalled();
            expect(prisma.certificate.updateMany).toHaveBeenCalledWith({
                where: { id: 'cert1', companyId: 'comp1', status: 'draft' },
                data: { status: 'issued' },
            });
            expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ status: 'issued' }));
        });

        it('double issue race: status badal chuka ho (count 0) to 409, dobara issue nahi', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'draft' }));
            (prisma.certificate.updateMany as jest.Mock).mockResolvedValue({ count: 0 });

            const res = mockRes();
            await issueCertificate(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(409);
            expect(prisma.certificate.findUnique).not.toHaveBeenCalled();
        });

        it('revoked terminal hai: dobara issue nahi hota', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'revoked' }));

            const res = mockRes();
            await issueCertificate(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.certificate.updateMany).not.toHaveBeenCalled();
        });

        it('already issued par 400', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'issued' }));

            const res = mockRes();
            await issueCertificate(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.certificate.updateMany).not.toHaveBeenCalled();
        });
    });

    describe('revokeCertificate', () => {
        it('issued → revoked allowed (conditional updateMany transaction me)', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'issued' }));
            (prisma.certificate.findUnique as jest.Mock).mockResolvedValue({ id: 'cert1', status: 'revoked' });

            const res = mockRes();
            await revokeCertificate(mockReq({ params: { id: 'cert1' }, body: { reason: 'fraud' } }), res);

            expect(prisma.certificate.updateMany).toHaveBeenCalledWith({
                where: { id: 'cert1', companyId: 'comp1', status: 'issued' },
                data: { status: 'revoked', remarks: '[REVOKED] fraud' },
            });
        });

        it('double revoke race: status badal chuka ho (count 0) to 409', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'issued' }));
            (prisma.certificate.updateMany as jest.Mock).mockResolvedValue({ count: 0 });

            const res = mockRes();
            await revokeCertificate(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(409);
        });

        it('draft revoke nahi hota (transition table: sirf issued→revoked)', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'draft' }));

            const res = mockRes();
            await revokeCertificate(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.certificate.updateMany).not.toHaveBeenCalled();
        });

        it('revoked terminal hai', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'revoked' }));

            const res = mockRes();
            await revokeCertificate(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(prisma.certificate.updateMany).not.toHaveBeenCalled();
        });
    });

    describe('generateCertificatePDF', () => {
        it('draft par PDF generate nahi hota', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'draft' }));

            const res = mockRes();
            await generateCertificatePDF(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(axios.post).not.toHaveBeenCalled();
        });

        it('customFields base variables override nahi karte aur values escape hoti hain', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({
                status: 'issued',
                employee: { ...baseCert().employee, firstName: '<script>x</script>' },
                customFields: { certificate_no: 'HACK-NO', employee_name: 'HACK-NAME' },
            }));
            (axios.post as jest.Mock).mockResolvedValue({ data: Buffer.from('pdf') });
            (StorageService.uploadFile as jest.Mock).mockResolvedValue('certificates/x.pdf');

            const res = mockRes();
            await generateCertificatePDF(mockReq({ params: { id: 'cert1' } }), res);

            expect(axios.post).toHaveBeenCalled();
            const formData = (axios.post as jest.Mock).mock.calls[0][1];
            const html = formData.getBuffer().toString('utf8');

            expect(html).toContain('CERT-2026-0001');
            expect(html).not.toContain('HACK-NO');
            expect(html).not.toContain('HACK-NAME');
            expect(html).toContain('&lt;script&gt;x&lt;/script&gt;');
            expect(html).not.toContain('<script>x</script>');
        });
    });

    describe('sendCertificateEmail', () => {
        it('draft par email nahi jata', async () => {
            (prisma.certificate.findFirst as jest.Mock).mockResolvedValue(baseCert({ status: 'draft', pdfPath: 'certificates/x.pdf' }));

            const res = mockRes();
            await sendCertificateEmail(mockReq({ params: { id: 'cert1' } }), res);

            expect(res.status).toHaveBeenCalledWith(400);
            expect(StorageService.getFileBuffer).not.toHaveBeenCalled();
        });
    });

    describe('listCertificates scope', () => {
        it('query employeeId scope ko overwrite nahi karta, AND hota hai', async () => {
            (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false });
            (prisma.employee.findFirst as jest.Mock).mockResolvedValue({ id: 'emp-self' });

            const res = mockRes();
            await listCertificates(mockReq({ query: { employeeId: 'emp-other' } }), res);

            const where = (prisma.certificate.findMany as jest.Mock).mock.calls[0][0].where;
            expect(where.employeeId).toBe('emp-self');
            expect(where.AND).toEqual(expect.arrayContaining([{ employeeId: 'emp-other' }]));
        });
    });
});
