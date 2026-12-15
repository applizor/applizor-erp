import { exportCompliance } from '@/controllers/payroll.controller';
import prisma from '@/prisma/client';

// MC-4: controller country resolution + 501 mapping + file headers.
jest.mock('@/prisma/client', () => ({
    payroll: { findMany: jest.fn() },
    attendance: { findMany: jest.fn() },
    holiday: { findMany: jest.fn() },
    leaveRequest: { findMany: jest.fn() },
    company: { findUnique: jest.fn() },
    country: { findUnique: jest.fn(), findFirst: jest.fn() },
    statutoryConfig: { findUnique: jest.fn(), create: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({ PermissionService: {} }));
jest.mock('@/services/accounting.service', () => ({ ensureAccount: jest.fn(), createJournalEntry: jest.fn() }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/payroll-accounting.service', () => ({ PayrollAccountingService: {} }));
jest.mock('@/services/email.service', () => ({ sendPayslipEmail: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const req = (query: Record<string, any>) => ({
    query,
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    userId: 'user-1',
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ countryId: 'c-in', offDays: null });
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: 'IN' });
    (prisma.payroll.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.statutoryConfig.findUnique as jest.Mock).mockResolvedValue({ pfBasicLimit: 15000, esiGrossLimit: 21000 });
    (prisma.attendance.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.holiday.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
});

describe('exportCompliance controller', () => {
    it('?country= company country se alag ho to 501 { error, supported }', async () => {
        const res = mockRes();
        await exportCompliance(req({ month: '2', year: '2026', type: 'epfo', country: 'US' }), res);

        expect(res.status).toHaveBeenCalledWith(501);
        expect(res.json).toHaveBeenCalledWith({
            error: "Compliance export 'epfo' is not supported for your country",
            supported: ['us_tax_withholding'],
        });
    });

    it('unknown type IN company par 501 with supported [epfo, esic]', async () => {
        const res = mockRes();
        await exportCompliance(req({ month: '2', year: '2026', type: 'nope' }), res);

        expect(res.status).toHaveBeenCalledWith(501);
        expect(res.json).toHaveBeenCalledWith({
            error: "Compliance export 'nope' is not supported for your country",
            supported: ['epfo', 'esic'],
        });
    });

    it('epfo success: fileName/contentType response headers + content', async () => {
        const res = mockRes();
        await exportCompliance(req({ month: '2', year: '2026', type: 'epfo' }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/plain');
        expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename=EPF_ECR_2_2026.txt');
        expect(res.send).toHaveBeenCalledWith('');
    });

    it('invalid month/year → 400', async () => {
        const res = mockRes();
        await exportCompliance(req({ month: '13', year: '2026', type: 'epfo' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid compliance export parameters' });
    });
});
