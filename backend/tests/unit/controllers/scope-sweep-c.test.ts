import sharedPrisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { getFnFStatement } from '@/controllers/performance.controller';
import { updateComponent } from '@/controllers/salary-component.controller';
import { rescheduleInterview } from '@/controllers/interview.controller';
import { downloadOfferLetter } from '@/controllers/offer.controller';
import { PDFService } from '@/services/pdf.service';

// T4c (Phase A): FnF / salary-component / interview / offer company-scope + permission.
// B3: saare controllers ab shared extended client use karte hain, isliye sirf @/prisma/client mock hai;
// mocks where.companyId honours karte hain jaise asal DB karega.
jest.mock('@/prisma/client', () => {
    const instance: any = {
        employee: { findFirst: jest.fn(), findUnique: jest.fn() },
        employeeLeaveBalance: { findMany: jest.fn().mockResolvedValue([]) },
        salaryComponent: { findFirst: jest.fn(), update: jest.fn() },
        interview: { findFirst: jest.fn(), update: jest.fn(), findUnique: jest.fn() },
        offerLetter: { findFirst: jest.fn(), findUnique: jest.fn() },
        documentTemplate: { findFirst: jest.fn(), findUnique: jest.fn() },
        company: { findUnique: jest.fn() },
        candidate: { findUnique: jest.fn() },
    };
    return { __esModule: true, default: instance, __instance: instance };
});
jest.mock('@/services/permission.service', () => ({
    PermissionService: { hasBasicPermission: jest.fn(), getPermissionScope: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: { generateGenericPDF: jest.fn().mockResolvedValue(Buffer.from('pdf')) } }));
jest.mock('@/services/email.service', () => ({ sendInterviewInvite: jest.fn().mockResolvedValue(undefined) }));

// eslint-disable-next-line @typescript-eslint/no-var-requires
const ownPrisma: any = require('@/prisma/client').__instance;

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    res.send = jest.fn();
    return res;
};
const reqUser = { id: 'u1', companyId: 'comp-1', roles: [] } as any;

const EMP_OTHER = { id: 'emp-other', companyId: 'comp-2', firstName: 'Other', dateOfJoining: new Date('2024-01-01'), exitDate: null, salary: 50000, payrolls: [] };
const EMP_MINE = { id: 'emp-mine', companyId: 'comp-1', firstName: 'Mine', dateOfJoining: new Date('2024-01-01'), exitDate: null, salary: 50000, payrolls: [] };

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (sharedPrisma.employee.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        where.id === 'emp-mine' && where.companyId === 'comp-1' ? EMP_MINE : null);
    (sharedPrisma.employee.findUnique as jest.Mock).mockImplementation(async ({ where }: any) =>
        where.id === 'emp-other' ? EMP_OTHER : where.id === 'emp-mine' ? EMP_MINE : null);
    (sharedPrisma.salaryComponent.findFirst as jest.Mock).mockImplementation(async ({ where }: any) =>
        where.id === 'sc1' && where.companyId === 'comp-1' ? { id: 'sc1', companyId: 'comp-1', name: 'Basic' } : null);
    (sharedPrisma.salaryComponent.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'sc1', ...data }));
    ownPrisma.interview.findFirst.mockImplementation(async ({ where }: any) => {
        if (where.id !== 'iv1') return null;
        if (where.candidate?.companyId && where.candidate.companyId !== 'comp-1') return null;
        return { id: 'iv1', candidateId: 'cand1', candidate: { companyId: 'comp-1', email: 'c@x.com', firstName: 'C' } };
    });
    ownPrisma.interview.update.mockResolvedValue({ id: 'iv1', candidate: { email: 'c@x.com', firstName: 'C' } });
    ownPrisma.offerLetter.findFirst.mockImplementation(async ({ where }: any) => {
        if (where.candidateId !== 'cand-other') return null;
        if (where.candidate?.companyId === 'comp-1') return null; // foreign candidate
        return null;
    });
    ownPrisma.offerLetter.findUnique.mockResolvedValue({
        id: 'o1', candidateId: 'cand-other', position: 'Dev', salary: 999999, startDate: new Date(), templateId: null,
        candidate: { firstName: 'Victim', lastName: 'V', companyId: 'comp-2' },
    });
    ownPrisma.company.findUnique.mockResolvedValue({ id: 'comp-1', name: 'MineCo' });
    ownPrisma.documentTemplate.findFirst.mockResolvedValue(null);
    ownPrisma.documentTemplate.findUnique.mockResolvedValue(null);
});

describe('FnF company scope (T4c)', () => {
    it('dusri company ke employee ka FnF 404', async () => {
        const res = mockRes();
        await getFnFStatement({ user: reqUser, params: { employeeId: 'emp-other' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(404);
    });

    it('bina Performance/read permission FnF 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();
        await getFnFStatement({ user: reqUser, params: { employeeId: 'emp-mine' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(403);
    });
});

describe('salaryComponent update scope (T4c)', () => {
    it('foreign component update par 404, update nahi hota', async () => {
        const res = mockRes();
        await updateComponent({ user: reqUser, params: { id: 'sc-other' }, body: { name: 'Hax' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(sharedPrisma.salaryComponent.update).not.toHaveBeenCalled();
    });

    it('body me companyId ho tab bhi whitelist data jata hai (companyId overwrite nahi)', async () => {
        const res = mockRes();
        await updateComponent({ user: reqUser, params: { id: 'sc1' }, body: { name: 'Basic2', companyId: 'comp-2', isSystem: true } } as any, res);
        const data = (sharedPrisma.salaryComponent.update as jest.Mock).mock.calls[0][0].data;
        expect(data.companyId).toBeUndefined();
        expect(data.isSystem).toBeUndefined();
        expect(data.name).toBe('Basic2');
    });
});

describe('interview reschedule company scope (T4c)', () => {
    it('foreign interview reschedule par 404, update nahi hota', async () => {
        const res = mockRes();
        await rescheduleInterview(
            { user: reqUser, params: { id: 'iv-other' }, body: { scheduledAt: '2026-01-01T10:00:00Z', interviewer: 'X', type: 'Tech', round: 1 } } as any,
            res,
        );
        expect(res.status).toHaveBeenCalledWith(404);
        expect(ownPrisma.interview.update).not.toHaveBeenCalled();
    });
});

describe('offer download company scope (T4c)', () => {
    it('dusri company ke candidate ka offer letter 404, PDF nahi banta', async () => {
        const res = mockRes();
        await downloadOfferLetter({ user: reqUser, params: { candidateId: 'cand-other' } } as any, res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(PDFService.generateGenericPDF).not.toHaveBeenCalled();
    });
});
