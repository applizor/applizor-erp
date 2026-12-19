import prisma from '@/prisma/client';
import { convertLeadToClientEnhanced } from '@/controllers/lead.controller';
import { PermissionService } from '@/services/permission.service';

// B2b-2: lead conversion idempotent + poora conversion ek transaction me.
jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { $transaction: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getScopedWhereClause: jest.fn() },
}));

const LEAD = {
    id: 'l1',
    companyId: 'comp-1',
    name: 'Acme Lead',
    company: 'Acme',
    email: 'acme@example.com',
    phone: '999',
    website: null,
    notes: null,
    currency: 'INR',
    status: 'new',
    stage: 'lead',
    convertedToClientId: null as string | null,
    convertedAt: null as Date | null,
};

const mockTx = {
    lead: { findFirst: jest.fn(), updateMany: jest.fn(), update: jest.fn() },
    client: { create: jest.fn(), findUnique: jest.fn() },
    quotation: { updateMany: jest.fn() },
    deal: { updateMany: jest.fn() },
    leadActivity: { create: jest.fn() },
};

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const caller = (params: any = { id: 'l1' }) => ({
    user: { id: 'u1', companyId: 'comp-1' },
    userId: 'u1',
    body: {},
    params,
    headers: {},
    socket: {},
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(mockTx));
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({});

    mockTx.lead.findFirst.mockResolvedValue({ ...LEAD });
    mockTx.lead.updateMany.mockResolvedValue({ count: 1 });
    mockTx.client.create.mockResolvedValue({ id: 'c1', name: LEAD.name });
    mockTx.lead.update.mockResolvedValue({ ...LEAD, convertedToClientId: 'c1' });
    mockTx.quotation.updateMany.mockResolvedValue({ count: 1 });
    mockTx.deal.updateMany.mockResolvedValue({ count: 1 });
    mockTx.leadActivity.create.mockResolvedValue({});
});

describe('convertLeadToClientEnhanced (B2b-2)', () => {
    it('poora conversion ek $transaction ke andar hota hai', async () => {
        const res = mockRes();
        await convertLeadToClientEnhanced(caller(), res);

        expect(prisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockTx.client.create).toHaveBeenCalledTimes(1);
        expect(mockTx.quotation.updateMany).toHaveBeenCalledWith({
            where: { leadId: 'l1' },
            data: { clientId: 'c1' },
        });
        expect((res.json as jest.Mock).mock.calls[0][0].client.id).toBe('c1');
    });

    it('double convert par wahi client return hota hai, duplicate Client nahi', async () => {
        const res1 = mockRes();
        await convertLeadToClientEnhanced(caller(), res1);
        expect(mockTx.client.create).toHaveBeenCalledTimes(1);

        // Dusri call: lead pehle se converted.
        mockTx.lead.findFirst.mockResolvedValue({ ...LEAD, convertedToClientId: 'c1' });
        mockTx.client.findUnique.mockResolvedValue({ id: 'c1', name: LEAD.name });

        const res2 = mockRes();
        await convertLeadToClientEnhanced(caller(), res2);

        expect(mockTx.client.create).toHaveBeenCalledTimes(1);
        expect((res2.json as jest.Mock).mock.calls[0][0].client.id).toBe('c1');
        expect((res2.json as jest.Mock).mock.calls[0][0].message).toMatch(/already converted/i);
    });

    it('concurrent claim haar jaye to bhi duplicate Client nahi banta', async () => {
        // Doosra request pehle flip kar chuka hai: updateMany count 0.
        mockTx.lead.findFirst
            .mockResolvedValueOnce({ ...LEAD })
            .mockResolvedValueOnce({ ...LEAD, convertedToClientId: 'c1' });
        mockTx.lead.updateMany.mockResolvedValue({ count: 0 });
        mockTx.client.findUnique.mockResolvedValue({ id: 'c1', name: LEAD.name });

        const res = mockRes();
        await convertLeadToClientEnhanced(caller(), res);

        expect(mockTx.client.create).not.toHaveBeenCalled();
        expect((res.json as jest.Mock).mock.calls[0][0].client.id).toBe('c1');
    });

    it('lead nahi mila to 404', async () => {
        mockTx.lead.findFirst.mockResolvedValue(null);
        const res = mockRes();
        await convertLeadToClientEnhanced(caller(), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(mockTx.client.create).not.toHaveBeenCalled();
    });
});
