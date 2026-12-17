import { compliancePreflight } from '@/controllers/payroll.controller';
import { ComplianceService } from '@/services/compliance.service';

// MC-HYBRID-B item 4: preflight endpoint kabhi 501 nahi deta - stub exporters ke liye
// bhi report (200) ya validation error (400) hi.
jest.mock('@/prisma/client', () => ({}));
// payroll.service.ts par dusra dev kaam kar raha hai - is test ko usse isolate rakho.
jest.mock('@/services/payroll.service', () => ({ PayrollService: {} }));
jest.mock('@/services/compliance.service', () => ({
    ComplianceService: {
        preflight: jest.fn(),
        supportedTypes: jest.fn(),
        getCompanyCountryCode: jest.fn(),
    },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (query: any) => ({ user: { companyId: 'comp-1' }, query } as any);

const REPORT = { country: 'US', exporterType: 'us_tax_withholding', companyMissing: ['ein'], employees: [] };

beforeEach(() => {
    (ComplianceService.supportedTypes as jest.Mock).mockReturnValue(['us_tax_withholding']);
    (ComplianceService.getCompanyCountryCode as jest.Mock).mockResolvedValue('US');
});

describe('compliancePreflight controller (MC-HYBRID-B)', () => {
    it('valid request par report 200', async () => {
        (ComplianceService.preflight as jest.Mock).mockResolvedValue(REPORT);

        const res = mockRes();
        await compliancePreflight(req({ type: 'us_tax_withholding', month: '1', year: '2026' }), res);

        expect(ComplianceService.preflight).toHaveBeenCalledWith('us_tax_withholding', 'comp-1');
        expect(res.json).toHaveBeenCalledWith(REPORT);
        expect(res.status).not.toHaveBeenCalledWith(501);
    });

    it('invalid params (month 13, missing type) → 400', async () => {
        for (const query of [
            { type: 'us_tax_withholding', month: '13', year: '2026' },
            { month: '1', year: '2026' },
            { type: 'us_tax_withholding', month: '1', year: '1999' },
        ]) {
            const res = mockRes();
            await compliancePreflight(req(query), res);
            expect(res.status).toHaveBeenCalledWith(400);
        }
        expect(ComplianceService.preflight).not.toHaveBeenCalled();
    });

    it('country mismatch par 400 + supported list (501 nahi)', async () => {
        (ComplianceService.preflight as jest.Mock).mockRejectedValue(
            new Error("Compliance export 'epfo' is not supported for your country")
        );

        const res = mockRes();
        await compliancePreflight(req({ type: 'epfo', month: '1', year: '2026' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.status).not.toHaveBeenCalledWith(501);
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
            error: "Compliance export 'epfo' is not supported for your country",
            supported: ['us_tax_withholding'],
        }));
    });
});
