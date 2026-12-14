import { PermissionService } from '@/services/permission.service';
import accountingService from '@/services/accounting.service';
import { createManualEntry } from '@/controllers/accounting.controller';

// T5 QA fix: manual journal entry system-generated reference (INV-/PAY-/PAYROLL-...) use nahi kar sakti.
jest.mock('@/prisma/client', () => ({ company: { findUnique: jest.fn() } }));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn().mockReturnValue(true) },
}));
jest.mock('@/services/accounting.service', () => ({
    __esModule: true,
    default: { createJournalEntry: jest.fn().mockResolvedValue({ id: 'je1' }) },
    isSystemLinkedReference: (reference?: string | null) => {
        if (!reference) return false;
        const ref = reference.trim().toUpperCase();
        return ['INV-', 'QTN-', 'PAY-', 'PAYROLL-', 'CN-', 'DN-', 'CRN-', 'DBN-'].some(p => ref.startsWith(p));
    },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (reference: string) => ({
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
    body: { date: '2026-12-01', description: 'Manual', reference, lines: [{ accountId: 'a1', debit: 10 }, { accountId: 'a2', credit: 10 }] },
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    // jest.config me resetMocks:true hai, isliye implementation har test se pehle dobara set karo
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
});

describe('createManualEntry reference guard (T5 QA fix)', () => {
    it('system reference (INV-...) par 400, journal create nahi hota', async () => {
        const res = mockRes();
        await createManualEntry(req('INV-2026-00001'), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(accountingService.createJournalEntry).not.toHaveBeenCalled();
    });

    it('normal reference par entry create hoti hai', async () => {
        const res = mockRes();
        await createManualEntry(req('REF-001'), res);
        expect(accountingService.createJournalEntry).toHaveBeenCalledTimes(1);
        expect(res.status).not.toHaveBeenCalledWith(400);
    });
});
