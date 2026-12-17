import prisma from '@/prisma/client';
import { ComplianceService } from '@/services/compliance.service';

// MC-HYBRID-B item 4: compliance preflight report. Exporter stubs (US/GB/AE/SG)
// 501 rehte hain par preflight kabhi 501/throw nahi karta - sirf missing fields batata hai.
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    country: { findUnique: jest.fn() },
    employee: { findMany: jest.fn() },
}));

const setupCompany = (countryCode: string, taxRegistrations: Record<string, string> | null) => {
    (prisma.company.findUnique as jest.Mock).mockImplementation(async (args: any) =>
        args?.select?.taxRegistrations !== undefined
            ? { taxRegistrations }
            : { countryId: `c-${countryCode.toLowerCase()}` }
    );
    (prisma.country.findUnique as jest.Mock).mockResolvedValue({ code: countryCode });
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([]);
});

describe('ComplianceService.preflight (MC-HYBRID-B)', () => {
    it('US company: missing ein/ssn list hoti hai, complete employee empty', async () => {
        setupCompany('US', {});
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', firstName: 'Asha', lastName: 'Rao', statutoryIdentifiers: { ssn: 'enc:123-45-6789' } },
            { id: 'emp-2', firstName: 'Ravi', lastName: 'Kumar', statutoryIdentifiers: {} },
            { id: 'emp-3', firstName: 'No', lastName: 'Ids', statutoryIdentifiers: null },
        ]);

        const report = await ComplianceService.preflight('us_tax_withholding', 'comp-1');

        expect(report).toEqual({
            country: 'US',
            exporterType: 'us_tax_withholding',
            companyMissing: ['ein'],
            employees: [
                { id: 'emp-1', name: 'Asha Rao', missing: [] },
                { id: 'emp-2', name: 'Ravi Kumar', missing: ['ssn'] },
                { id: 'emp-3', name: 'No Ids', missing: ['ssn'] },
            ],
        });
    });

    it('US company complete data → companyMissing aur employee missing dono empty', async () => {
        setupCompany('US', { ein: '12-3456789' });
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', firstName: 'Asha', lastName: 'Rao', statutoryIdentifiers: { ssn: 'enc:123-45-6789' } },
        ]);

        const report = await ComplianceService.preflight('us_tax_withholding', 'comp-1');

        expect(report.companyMissing).toEqual([]);
        expect(report.employees).toEqual([{ id: 'emp-1', name: 'Asha Rao', missing: [] }]);
    });

    it('GB company: payeRef/aoRef aur nino required', async () => {
        setupCompany('GB', { payeRef: '120/AB12345' });
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', firstName: 'John', lastName: 'Doe', statutoryIdentifiers: { nino: 'enc:QQ123456C' } },
        ]);

        const report = await ComplianceService.preflight('gb_rti', 'comp-1');

        expect(report.companyMissing).toEqual(['aoRef']);
        expect(report.employees[0].missing).toEqual([]);
    });

    it('SG/AE required keys', async () => {
        setupCompany('SG', {});
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', firstName: 'S', lastName: 'G', statutoryIdentifiers: {} },
        ]);
        expect(await ComplianceService.preflight('sg_ir8a', 'comp-1')).toMatchObject({
            companyMissing: ['uen'],
            employees: [{ missing: ['nric'] }],
        });

        setupCompany('AE', {});
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', firstName: 'A', lastName: 'E', statutoryIdentifiers: { iban: 'enc:AE07' } },
        ]);
        expect(await ComplianceService.preflight('ae_wps', 'comp-1')).toMatchObject({
            companyMissing: ['molId', 'wpsAgentCode'],
            employees: [{ missing: ['labourId'] }],
        });
    });

    it('IN company: gstin optional (companyMissing empty), uan/esiNumber required per employee', async () => {
        setupCompany('IN', {});
        (prisma.employee.findMany as jest.Mock).mockResolvedValue([
            { id: 'emp-1', firstName: 'Asha', lastName: 'Rao', statutoryIdentifiers: { uan: 'enc:100000000001' } },
        ]);

        const report = await ComplianceService.preflight('epfo', 'comp-1');

        expect(report.companyMissing).toEqual([]);
        expect(report.employees[0].missing).toEqual(['esiNumber']);
    });

    it('unknown / mismatched exporter bhi preflight me kabhi Phase later throw nahi karta', async () => {
        setupCompany('US', {});

        // Stub exporter (US) ka generate Phase later throw karta hai, par preflight chalta hai.
        await expect(ComplianceService.preflight('us_tax_withholding', 'comp-1')).resolves.toBeDefined();

        // Country mismatch / unknown type par clear validation error (501 nahi - controller 400 karta hai).
        await expect(ComplianceService.preflight('epfo', 'comp-1'))
            .rejects.toThrow("Compliance export 'epfo' is not supported for your country");
        await expect(ComplianceService.preflight('unknown_type', 'comp-1'))
            .rejects.toThrow("Compliance export 'unknown_type' is not supported for your country");
    });
});
