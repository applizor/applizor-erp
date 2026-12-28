import prisma from '@/prisma/client';
import { ContractService } from '@/services/contract.service';

// T5 (Phase A): contract update whitelist + content lock after company signature.
// Mock DB: findFirst existing first, capture update args.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        contract: { findFirst: jest.fn(), update: jest.fn() },
        contractActivity: { create: jest.fn().mockResolvedValue({}) },
        client: { findUnique: jest.fn() },
    },
}));

const EXISTING = {
    id: 'ct1',
    companyId: 'comp-1',
    status: 'sent',
    companySignedAt: null as Date | null,
    content: 'Old',
    title: 'Old',
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.contract.findFirst as jest.Mock).mockResolvedValue({ ...EXISTING });
    (prisma.contract.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ ...EXISTING, ...data }));
});

describe('ContractService.updateContract guards (T5)', () => {
    it('whitelists fields: status/companyId are ignored, title is kept', async () => {
        await ContractService.updateContract(
            'ct1',
            { status: 'signed', companyId: 'evil', title: 'New' },
            'comp-1',
        );

        expect(prisma.contract.update).toHaveBeenCalledTimes(1);
        const callArg = (prisma.contract.update as jest.Mock).mock.calls[0][0];
        const updateData = callArg.data;
        expect(updateData).not.toHaveProperty('status');
        expect(updateData).not.toHaveProperty('companyId');
        expect(updateData.title).toBe('New');
    });

    it('locks content/title after company signature', async () => {
        (prisma.contract.findFirst as jest.Mock).mockResolvedValue({
            ...EXISTING,
            companySignedAt: new Date(),
        });

        await expect(
            ContractService.updateContract('ct1', { content: 'Tampered' }, 'comp-1'),
        ).rejects.toThrow('Contract content is locked after company signature');
        expect(prisma.contract.update).not.toHaveBeenCalled();
    });
});

// B2b-2: signing order guards.
describe('ContractService.signContract order guards (B2b-2)', () => {
    const signArgs = (type: 'client' | 'company') => ({
        signature: type === 'company' ? 'data:image/png;base64,iVBORw0KGgo=' : 'data:image/png;base64,iVBORw0KGgo=',
        ip: '1.2.3.4',
        name: type === 'company' ? 'Mgr' : 'Client Signer',
        signerId: 'u1',
        type,
    } as any);

    it('draft contract cannot be signed by client', async () => {
        (prisma.contract.findFirst as jest.Mock).mockResolvedValue({
            ...EXISTING,
            status: 'draft',
            companySignature: 'csig',
            companySignedAt: new Date(),
        });

        await expect(
            ContractService.signContract('ct1', signArgs('client'), 'comp-1', 'client-A'),
        ).rejects.toThrow('Draft contracts cannot be signed by the client');
        expect(prisma.contract.update).not.toHaveBeenCalled();
    });

    it('client sign company signature ke bina reject hota hai', async () => {
        await expect(
            ContractService.signContract('ct1', signArgs('client'), 'comp-1', 'client-A'),
        ).rejects.toThrow('Company must sign the contract first');
        expect(prisma.contract.update).not.toHaveBeenCalled();
    });

    it('company sign ke baad client sign status signed karta hai', async () => {
        (prisma.contract.findFirst as jest.Mock).mockResolvedValue({
            ...EXISTING,
            companySignature: 'csig',
            companySignedAt: new Date(),
        });

        const updated: any = await ContractService.signContract('ct1', signArgs('client'), 'comp-1', 'client-A');
        expect(updated.status).toBe('signed');
        expect(updated.clientSignature).toBe('data:image/png;base64,iVBORw0KGgo=');
    });

    it('company dobara sign nahi kar sakti (already company-signed)', async () => {
        (prisma.contract.findFirst as jest.Mock).mockResolvedValue({
            ...EXISTING,
            companySignature: 'csig',
            companySignedAt: new Date(),
        });

        await expect(
            ContractService.signContract('ct1', signArgs('company'), 'comp-1'),
        ).rejects.toThrow('Contract already signed by company');
        expect(prisma.contract.update).not.toHaveBeenCalled();
    });
});
