import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import accountingService from '@/services/accounting.service';
import { logAction } from '@/services/audit.service';
import {
    createCreditNote,
    applyCreditNote,
    updateCreditNote,
    deleteCreditNote,
    getCreditNotes
} from '@/controllers/credit-note.controller';

// D4: Credit notes - validation, company scoping, permissions, money invariants
// (balanced posting input, invoice balance application cap) aur invalid transitions.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        invoice: { findFirst: jest.fn(), update: jest.fn() },
        client: { findFirst: jest.fn() },
        creditNote: {
            findFirst: jest.fn(),
            findMany: jest.fn(),
            findUnique: jest.fn(),
            create: jest.fn(),
            update: jest.fn(),
            delete: jest.fn()
        },
        invoiceSequence: { upsert: jest.fn(), update: jest.fn() },
        $transaction: jest.fn()
    }
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() }
}));

jest.mock('@/services/accounting.service', () => ({
    __esModule: true,
    default: { postCreditNoteToLedger: jest.fn() }
}));

jest.mock('@/services/audit.service', () => ({
    logAction: jest.fn()
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.set = jest.fn().mockReturnValue(res);
    return res;
};

const callerReq = (overrides: any = {}) => ({
    userId: 'user-1',
    user: { id: 'user-1', companyId: 'comp-1', roles: [] },
    body: {},
    params: {},
    query: {},
    headers: {},
    ...overrides
} as any);

const invoiceRow = (overrides: any = {}) => ({
    id: 'inv-1',
    companyId: 'comp-1',
    clientId: 'cli-1',
    invoiceNumber: 'INV-2026-00001',
    status: 'sent',
    currency: 'INR',
    total: 1000,
    paidAmount: 400,
    ...overrides
});

const draftCreditNote = (overrides: any = {}) => ({
    id: 'cn-1',
    companyId: 'comp-1',
    clientId: 'cli-1',
    invoiceId: 'inv-1',
    creditNoteNumber: 'CN-2026-00001',
    creditNoteDate: new Date('2026-06-15'),
    reason: 'Returned goods',
    status: 'draft',
    amount: 400,
    taxAmount: 100,
    totalAmount: 500,
    appliedAmount: 0,
    currency: 'INR',
    taxBreakup: [{ name: 'CGST', amount: 50 }, { name: 'SGST', amount: 50 }],
    journalEntryId: null,
    ...overrides
});

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(prisma));
    (prisma.invoiceSequence.upsert as jest.Mock).mockResolvedValue({ lastSeq: 1 });
    (prisma.invoiceSequence.update as jest.Mock).mockResolvedValue({});
    (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.creditNote.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.creditNote.create as jest.Mock).mockImplementation(async ({ data }: any) => ({
        id: 'cn-1', ...data, invoice: null, client: null, journalEntry: null
    }));
    (prisma.creditNote.update as jest.Mock).mockImplementation(async ({ data }: any) => ({
        ...draftCreditNote(), ...data
    }));
    (prisma.invoice.update as jest.Mock).mockResolvedValue({});
    (accountingService.postCreditNoteToLedger as jest.Mock).mockResolvedValue({ id: 'je-1' });
    (logAction as jest.Mock).mockResolvedValue(undefined);
});

describe('createCreditNote', () => {
    const validBody = (overrides: any = {}) => ({
        invoiceId: 'inv-1',
        creditNoteDate: '2026-06-15',
        reason: 'Returned goods',
        amount: 400,
        taxAmount: 100,
        ...overrides
    });

    it('creates a draft with CN-{year}-{5-digit} number from the CN sequence', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow());
        (prisma.client.findFirst as jest.Mock).mockResolvedValue({ id: 'cli-1', name: 'Client' });

        const res = mockRes();
        await createCreditNote(callerReq({ body: validBody() }), res);

        expect(res.status).toHaveBeenCalledWith(201);
        const data = (prisma.creditNote.create as jest.Mock).mock.calls[0][0].data;
        expect(data.creditNoteNumber).toBe('CN-2026-00001');
        expect(data.status).toBe('draft');
        expect(Number(data.amount)).toBe(400);
        expect(Number(data.taxAmount)).toBe(100);
        expect(Number(data.totalAmount)).toBe(500);
        expect(logAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
            action: 'CREATE', entityType: 'CreditNote', entityId: 'cn-1'
        }));
    });

    it('rejects non-positive amount', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow());
        const res = mockRes();
        await createCreditNote(callerReq({ body: validBody({ amount: 0 }) }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.creditNote.create).not.toHaveBeenCalled();
    });

    it('rejects taxAmount that does not match taxBreakup sum', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow());
        const res = mockRes();
        await createCreditNote(callerReq({
            body: validBody({ taxBreakup: [{ name: 'CGST', amount: 9 }], taxAmount: 50 })
        }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.creditNote.create).not.toHaveBeenCalled();
    });

    it('rejects an invoice outside the caller company (404, scoped lookup)', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await createCreditNote(callerReq({ body: validBody() }), res);
        expect(prisma.invoice.findFirst).toHaveBeenCalledWith({
            where: { id: 'inv-1', companyId: 'comp-1' }
        });
        expect(res.status).toHaveBeenCalledWith(404);
    });

    it('rejects a credit note larger than the invoice outstanding balance', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow({ paidAmount: 800 }));
        const res = mockRes();
        await createCreditNote(callerReq({ body: validBody() }), res); // 500 > 200 outstanding
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.creditNote.create).not.toHaveBeenCalled();
    });

    it('returns 403 without Accounting.create permission', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();
        await createCreditNote(callerReq({ body: validBody() }), res);
        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.creditNote.create).not.toHaveBeenCalled();
    });

    it('maps duplicate number/apply races (P2002) to 409', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow());
        (prisma.client.findFirst as jest.Mock).mockResolvedValue({ id: 'cli-1', name: 'Client' });
        (prisma.creditNote.create as jest.Mock).mockRejectedValue({ code: 'P2002' });
        const res = mockRes();
        await createCreditNote(callerReq({ body: validBody() }), res);
        expect(res.status).toHaveBeenCalledWith(409);
    });
});

describe('applyCreditNote', () => {
    it('posts journal, applies balance to invoice and marks applied', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(draftCreditNote());
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow({ total: 1000, paidAmount: 400 }));

        const res = mockRes();
        await applyCreditNote(callerReq({ params: { id: 'cn-1' } }), res);

        expect(accountingService.postCreditNoteToLedger).toHaveBeenCalledWith('cn-1', 'user-1', prisma);

        const invoiceUpdate = (prisma.invoice.update as jest.Mock).mock.calls[0][0];
        expect(invoiceUpdate.where).toEqual({ id: 'inv-1' });
        expect(Number(invoiceUpdate.data.paidAmount)).toBe(900);
        expect(invoiceUpdate.data.status).toBe('partial');

        const cnUpdate = (prisma.creditNote.update as jest.Mock).mock.calls[0][0];
        expect(cnUpdate.data).toEqual(expect.objectContaining({
            status: 'applied',
            journalEntryId: 'je-1'
        }));
        expect(Number(cnUpdate.data.appliedAmount)).toBe(500);
        expect(logAction).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ action: 'UPDATE' }));
    });

    it('marks invoice paid when the applied credit settles it', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(draftCreditNote({ totalAmount: 600 }));
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow({ total: 1000, paidAmount: 400 }));

        const res = mockRes();
        await applyCreditNote(callerReq({ params: { id: 'cn-1' } }), res);

        const invoiceUpdate = (prisma.invoice.update as jest.Mock).mock.calls[0][0];
        expect(Number(invoiceUpdate.data.paidAmount)).toBe(1000);
        expect(invoiceUpdate.data.status).toBe('paid');
    });

    it('rejects applying twice (invalid transition)', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(draftCreditNote({ status: 'applied' }));
        const res = mockRes();
        await applyCreditNote(callerReq({ params: { id: 'cn-1' } }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(accountingService.postCreditNoteToLedger).not.toHaveBeenCalled();
    });

    it('rejects when the invoice outstanding shrank below the credit note total', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(draftCreditNote());
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow({ total: 1000, paidAmount: 900 }));

        const res = mockRes();
        await applyCreditNote(callerReq({ params: { id: 'cn-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(accountingService.postCreditNoteToLedger).not.toHaveBeenCalled();
        expect(prisma.invoice.update).not.toHaveBeenCalled();
    });

    it('rejects applying to a cancelled invoice', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(draftCreditNote());
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue(invoiceRow({ status: 'cancelled' }));

        const res = mockRes();
        await applyCreditNote(callerReq({ params: { id: 'cn-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(accountingService.postCreditNoteToLedger).not.toHaveBeenCalled();
    });

    it('is company scoped on lookup', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();
        await applyCreditNote(callerReq({ params: { id: 'cn-x' } }), res);
        expect(prisma.creditNote.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'cn-x', companyId: 'comp-1' }
        }));
        expect(res.status).toHaveBeenCalledWith(404);
    });
});

describe('update / delete / list guards', () => {
    it('update rejects an applied credit note', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(draftCreditNote({ status: 'applied' }));
        const res = mockRes();
        await updateCreditNote(callerReq({ params: { id: 'cn-1' }, body: { reason: 'x' } }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.creditNote.update).not.toHaveBeenCalled();
    });

    it('delete rejects an applied credit note', async () => {
        (prisma.creditNote.findFirst as jest.Mock).mockResolvedValue(draftCreditNote({ status: 'applied' }));
        const res = mockRes();
        await deleteCreditNote(callerReq({ params: { id: 'cn-1' } }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.creditNote.delete).not.toHaveBeenCalled();
    });

    it('list is company scoped and validates status filter', async () => {
        const res = mockRes();
        await getCreditNotes(callerReq({ query: { status: 'bogus' } }), res);
        expect(res.status).toHaveBeenCalledWith(400);

        const res2 = mockRes();
        await getCreditNotes(callerReq({ query: {} }), res2);
        expect(prisma.creditNote.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { companyId: 'comp-1' }
        }));
        expect(res2.json).toHaveBeenCalled();
    });
});
