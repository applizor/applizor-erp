import prisma from '@/prisma/client';
import { generateReportPDF } from '@/services/accounting.service';
import { PDFService } from '@/services/pdf.service';

// MC-3 item 3: report PDF company currency/locale use karta hai (INR/en-IN hardcode khatm).
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    ledgerAccount: { findMany: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({
    PDFService: { generateGenericPDF: jest.fn(async () => Buffer.from('pdf')) },
}));

const generatedHtml = () => (PDFService.generateGenericPDF as jest.Mock).mock.calls[0][0] as string;

describe('MC-3 report PDF currency/locale', () => {
    it('company USD/en-US → PDF HTML me $ formatting, ₹ nahi', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            id: 'c1', name: 'Acme', currency: 'USD', locale: 'en-US',
        });
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([]);

        await generateReportPDF('c1', 'TRIAL_BALANCE');

        expect(generatedHtml()).toContain('$');
        expect(generatedHtml()).not.toContain('\u20B9');
    });

    it('company currency/locale null → INR/en-IN fallback', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            id: 'c1', name: 'Acme', currency: null, locale: null,
        });
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([]);

        await generateReportPDF('c1', 'TRIAL_BALANCE');

        expect(generatedHtml()).toContain('\u20B9');
    });

    it('date-range case company en-US → 1/5/2026 (5/1/2026 nahi)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            id: 'c1', name: 'Acme', currency: 'USD', locale: 'en-US',
        });
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([]);

        await generateReportPDF('c1', 'TRIAL_BALANCE', new Date(2026, 0, 5), new Date(2026, 1, 10));

        expect(generatedHtml()).toContain('1/5/2026');
        expect(generatedHtml()).not.toContain('5/1/2026');
    });

    it('date-range header company locale follow karta hai (en-GB → 05/01/2026)', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            id: 'c1', name: 'Acme', currency: 'GBP', locale: 'en-GB',
        });
        (prisma.ledgerAccount.findMany as jest.Mock).mockResolvedValue([]);

        await generateReportPDF('c1', 'TRIAL_BALANCE', new Date(2026, 0, 5), new Date(2026, 1, 10));

        expect(generatedHtml()).toContain('05/01/2026');
    });
});
