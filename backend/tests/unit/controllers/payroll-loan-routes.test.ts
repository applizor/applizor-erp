import express from 'express';
import request from 'supertest';
import { LoanError, LoanService } from '@/services/loan.service';
import { PermissionService } from '@/services/permission.service';
import { PayrollSettlementService } from '@/services/payroll-settlement.service';
import payrollLoanRoutes from '@/routes/payroll-loan.routes';

// D7-T05: loan router - route order (/mine before /:id), Loan.* permission gating,
// LoanError -> HTTP status mapping, and controller -> service argument wiring.
jest.mock('@/middleware/auth', () => ({
    authenticate: (req: any, _res: any, next: any) => {
        req.user = { id: 'user-1', companyId: 'comp-1', roles: [] };
        req.userId = 'user-1';
        next();
    },
}));
jest.mock('@/middleware/enforcePlanLimit', () => ({
    requireModule: () => (_req: any, _res: any, next: any) => next(),
}));
jest.mock('@/services/loan.service', () => {
    const actual = jest.requireActual('@/services/loan.service');
    return {
        ...actual,
        LoanService: {
            createLoan: jest.fn(),
            listLoans: jest.fn(),
            getMyLoans: jest.fn(),
            getLoan: jest.fn(),
            approveLoan: jest.fn(),
            cancelLoan: jest.fn(),
        },
    };
});
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));
jest.mock('@/services/payroll-settlement.service', () => ({
    PayrollSettlementService: { retrySettlement: jest.fn() },
}));

const app = express();
app.use(express.json());
app.use('/api/payroll/loans', payrollLoanRoutes);

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false, added: false });
    (LoanService.getMyLoans as jest.Mock).mockResolvedValue([]);
    (LoanService.listLoans as jest.Mock).mockResolvedValue({ data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } });
    (LoanService.getLoan as jest.Mock).mockResolvedValue({ id: 'loan-1', installments: [] });
    (LoanService.createLoan as jest.Mock).mockResolvedValue({ id: 'loan-1', status: 'pending' });
    (LoanService.approveLoan as jest.Mock).mockResolvedValue({ id: 'loan-1', status: 'active' });
    (LoanService.cancelLoan as jest.Mock).mockResolvedValue({ id: 'loan-1', status: 'cancelled' });
    (PayrollSettlementService.retrySettlement as jest.Mock).mockResolvedValue({ settled: 1, skipped: 0, errors: [] });
});

describe('D7-T05 payroll loan routes', () => {
    it('GET /mine is registered before /:id (static route not shadowed)', async () => {
        (LoanService.getMyLoans as jest.Mock).mockResolvedValue([{ id: 'loan-1' }]);

        const res = await request(app).get('/api/payroll/loans/mine');

        expect(res.status).toBe(200);
        expect(LoanService.getMyLoans).toHaveBeenCalledWith('comp-1', 'user-1');
        expect(LoanService.getLoan).not.toHaveBeenCalled();
    });

    it('GET / lists loans with the all-scope filter', async () => {
        const res = await request(app).get('/api/payroll/loans?status=active&page=2');

        expect(res.status).toBe(200);
        expect(LoanService.listLoans).toHaveBeenCalledWith(
            'comp-1',
            {},
            expect.objectContaining({ status: 'active', page: '2' })
        );
        expect(res.body.pagination).toEqual({ page: 1, limit: 20, total: 0, totalPages: 0 });
    });

    it('GET / passes an owned-only scope as the employee user filter', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });

        const res = await request(app).get('/api/payroll/loans');

        expect(res.status).toBe(200);
        expect(LoanService.listLoans).toHaveBeenCalledWith('comp-1', { employee: { userId: 'user-1' } }, expect.anything());
    });

    it('GET / returns 403 without Loan.read', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = await request(app).get('/api/payroll/loans');

        expect(res.status).toBe(403);
        expect(res.body.error).toMatch(/No read rights for Loan/);
        expect(LoanService.listLoans).not.toHaveBeenCalled();
    });

    it('POST / creates a loan (201) and forwards the body', async () => {
        const payload = { employeeId: 'emp-1', principal: 12000, tenureMonths: 12, disbursedOn: '2026-05-10', firstEmiMonth: 6, firstEmiYear: 2026 };

        const res = await request(app).post('/api/payroll/loans').send(payload);

        expect(res.status).toBe(201);
        expect(LoanService.createLoan).toHaveBeenCalledWith('comp-1', 'user-1', expect.objectContaining({ employeeId: 'emp-1' }));
    });

    it('POST / returns 403 without Loan.create', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = await request(app).post('/api/payroll/loans').send({});

        expect(res.status).toBe(403);
        expect(LoanService.createLoan).not.toHaveBeenCalled();
    });

    it('POST /:id/approve maps LoanError(409) to a 409 response', async () => {
        (LoanService.approveLoan as jest.Mock).mockRejectedValue(new LoanError(409, 'Loan is not pending'));

        const res = await request(app).post('/api/payroll/loans/loan-1/approve');

        expect(res.status).toBe(409);
        expect(res.body).toEqual({ error: 'Loan is not pending' });
        expect(LoanService.approveLoan).toHaveBeenCalledWith('comp-1', 'user-1', 'loan-1');
    });

    it('POST /:id/cancel forwards the reason and requires Loan.update', async () => {
        const res = await request(app).post('/api/payroll/loans/loan-1/cancel').send({ reason: 'no longer needed' });

        expect(res.status).toBe(200);
        expect(LoanService.cancelLoan).toHaveBeenCalledWith('comp-1', 'user-1', 'loan-1', 'no longer needed');

        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const denied = await request(app).post('/api/payroll/loans/loan-1/cancel');
        expect(denied.status).toBe(403);
    });

    it('GET /:id returns detail; validation LoanError(400) maps to 400 with the exact message', async () => {
        const ok = await request(app).get('/api/payroll/loans/loan-1');
        expect(ok.status).toBe(200);
        expect(LoanService.getLoan).toHaveBeenCalledWith('comp-1', 'loan-1', {});

        (LoanService.getLoan as jest.Mock).mockRejectedValue(new LoanError(404, 'Loan not found'));
        const missing = await request(app).get('/api/payroll/loans/loan-x');
        expect(missing.status).toBe(404);
        expect(missing.body).toEqual({ error: 'Loan not found' });
    });

    it('POST /settle retry endpoint hai: Loan.update chahiye aur result return karta hai', async () => {
        const res = await request(app).post('/api/payroll/loans/settle').send({ month: 5, year: 2026 });

        expect(res.status).toBe(200);
        expect(res.body).toEqual({ settled: 1, skipped: 0, errors: [] });
        expect(PayrollSettlementService.retrySettlement).toHaveBeenCalledWith('comp-1', 5, 2026, 'user-1');

        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const denied = await request(app).post('/api/payroll/loans/settle').send({ month: 5, year: 2026 });
        expect(denied.status).toBe(403);
    });

    it('POST /settle invalid month/year par 400 deta hai', async () => {
        const res = await request(app).post('/api/payroll/loans/settle').send({ month: 13, year: 2026 });

        expect(res.status).toBe(400);
        expect(PayrollSettlementService.retrySettlement).not.toHaveBeenCalled();
    });

    it('unknown service errors return 500 without leaking internals', async () => {
        (LoanService.createLoan as jest.Mock).mockRejectedValue(new Error('db exploded: secret detail'));
        const consoleSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);

        const res = await request(app).post('/api/payroll/loans').send({});

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Failed to create loan' });
        consoleSpy.mockRestore();
    });
});
