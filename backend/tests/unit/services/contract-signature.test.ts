import prisma from '@/prisma/client';
import { ContractService } from '@/services/contract.service';

jest.mock('@/prisma/client', () => ({
    contract: { findFirst: jest.fn(), update: jest.fn() },
    contractActivity: { create: jest.fn(), updateMany: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/email.service', () => ({
    sendContractSignedNotificationToCompany: jest.fn(),
}));

// QA fix pass item 1: acceptance points par signature validate hoti hai.
describe('ContractService.signContract signature validation', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (prisma.contractActivity.create as jest.Mock).mockResolvedValue({ id: 'a1' });
        (prisma.contract.findFirst as jest.Mock).mockResolvedValue({
            id: 'ct1',
            status: 'pending',
            companySignature: 'data:image/png;base64,AAA',
            companySignedAt: new Date(),
        });
    });

    it('invalid signature 400 error deta hai aur update nahi hota', async () => {
        await expect(
            ContractService.signContract('ct1', {
                signature: '<script>alert(1)</script>',
                ip: '1.1.1.1',
                name: 'Client',
                type: 'client',
            }),
        ).rejects.toThrow('Invalid signature format');

        expect(prisma.contract.update).not.toHaveBeenCalled();
    });

    it('valid image data URI store hoti hai', async () => {
        (prisma.contract.update as jest.Mock).mockResolvedValue({ id: 'ct1' });
        const signature = 'data:image/png;base64,AAAA';

        await ContractService.signContract('ct1', {
            signature,
            ip: '1.1.1.1',
            name: 'Client',
            type: 'client',
        });

        expect(prisma.contract.update).toHaveBeenCalledWith(
            expect.objectContaining({
                data: expect.objectContaining({ clientSignature: signature }),
            }),
        );
    });
});
