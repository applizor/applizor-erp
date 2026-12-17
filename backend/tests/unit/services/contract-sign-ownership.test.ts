import prisma from '@/prisma/client';
import { ContractService } from '@/services/contract.service';

// T3 (Phase A): portal client sirf APNA contract sign kar sakta hai.
// Mock DB where-clause ko asal me honor karta hai — purana code clientId filter bhejta hi nahi tha.
jest.mock('@/prisma/client', () => ({
    contract: { findFirst: jest.fn(), update: jest.fn() },
    contractActivity: { create: jest.fn().mockResolvedValue({}) },
}));

const CONTRACT = { id: 'ct1', companyId: 'comp-1', clientId: 'client-A', status: 'sent', company: {}, client: {} };

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.contractActivity.create as jest.Mock).mockResolvedValue({});
    (prisma.contract.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        if (where.id !== CONTRACT.id) return null;
        if (where.companyId && where.companyId !== CONTRACT.companyId) return null;
        if (where.clientId && where.clientId !== CONTRACT.clientId) return null;
        return { ...CONTRACT };
    });
    (prisma.contract.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ ...CONTRACT, ...data }));
});

describe('ContractService.signContract ownership (T3)', () => {
    it('dusre client ke contract par sign reject hota hai', async () => {
        await expect(
            ContractService.signContract('ct1', { signature: 'data:image/png;base64,iVBORw0KGgo=', ip: '1.2.3.4', name: 'Evil', type: 'client' } as any, 'comp-1', 'client-B'),
        ).rejects.toThrow('Contract not found');
        expect(prisma.contract.update).not.toHaveBeenCalled();
    });

    it('apne contract par client sign kaam karta hai', async () => {
        // B2b-2: client sign ab company sign ke baad hi allowed hai.
        (prisma.contract.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
            if (where.id !== CONTRACT.id) return null;
            if (where.companyId && where.companyId !== CONTRACT.companyId) return null;
            if (where.clientId && where.clientId !== CONTRACT.clientId) return null;
            return { ...CONTRACT, companySignature: 'csig', companySignedAt: new Date() };
        });

        const updated: any = await ContractService.signContract('ct1', { signature: 'data:image/png;base64,iVBORw0KGgo=', ip: '1.2.3.4', name: 'Owner', type: 'client' } as any, 'comp-1', 'client-A');
        expect(updated.status).toBe('signed');
        expect(updated.clientSignature).toBe('data:image/png;base64,iVBORw0KGgo=');
    });

    it('company sign apni company ke contract par kaam karta hai, dusri company par nahi', async () => {
        const updated: any = await ContractService.signContract('ct1', { signature: 'data:image/png;base64,iVBORw0KGgo=', ip: '1.2.3.4', name: 'Mgr', type: 'company', signerId: 'u1' } as any, 'comp-1');
        expect(updated.companySignature).toBe('data:image/png;base64,iVBORw0KGgo=');
        await expect(
            ContractService.signContract('ct1', { signature: 'data:image/png;base64,iVBORw0KGgo=', ip: '1.2.3.4', name: 'Mgr', type: 'company', signerId: 'u1' } as any, 'comp-2'),
        ).rejects.toThrow('Contract not found');
    });
});
