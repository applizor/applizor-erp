import express from 'express';
import request from 'supertest';
import { Form16Error, Form16Service } from '@/services/form16.service';
import { PermissionService } from '@/services/permission.service';
import payrollTaxFormsRoutes from '@/routes/payroll-tax-forms.routes';
import { buildForm16ScopeWhere } from '@/controllers/payroll-tax-forms.controller';

// D7-T11: Form-16 router - static route order (/mine, /preflight before /:employeeId/:financialYear),
// Payroll.* permission gating, Form16Error -> HTTP status mapping, controller -> service wiring.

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
jest.mock('@/services/form16.service', () => {
    const actual = jest.requireActual('@/services/form16.service');
    return {
        ...actual,
        Form16Service: {
            listStatements: jest.fn(),
            preflight: jest.fn(),
            generate: jest.fn(),
            getMine: jest.fn(),
            getStatement: jest.fn(),
            getStatementPdf: jest.fn(),
            getMyStatementPdf: jest.fn(),
            issueStatement: jest.fn(),
        },
    };
});
jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

const app = express();
app.use(express.json());
app.use('/api/payroll/form16', payrollTaxFormsRoutes);

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false, added: false });
    (Form16Service.listStatements as jest.Mock).mockResolvedValue({
        data: [],
        pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
    });
    (Form16Service.preflight as jest.Mock).mockResolvedValue({
        country: 'IN', formType: 'form16', companyMissing: [], employees: [],
    });
    (Form16Service.generate as jest.Mock).mockResolvedValue({ generated: 0, skipped: [] });
    (Form16Service.getMine as jest.Mock).mockResolvedValue([]);
    (Form16Service.getStatement as jest.Mock).mockResolvedValue({ id: 'stmt-1' });
    (Form16Service.getStatementPdf as jest.Mock).mockResolvedValue(Buffer.from('%PDF'));
    (Form16Service.getMyStatementPdf as jest.Mock).mockResolvedValue(Buffer.from('%PDF'));
    (Form16Service.issueStatement as jest.Mock).mockResolvedValue({ id: 'stmt-1', status: 'issued' });
});

describe('D7-T11 payroll tax forms routes', () => {
    it('GET /mine static route /:employeeId/:financialYear se pehle hai', async () => {
        (Form16Service.getMine as jest.Mock).mockResolvedValue([{ id: 's1', downloadable: false }]);

        const res = await request(app).get('/api/payroll/form16/mine');

        expect(res.status).toBe(200);
        expect(res.body).toEqual([{ id: 's1', downloadable: false }]);
        expect(Form16Service.getMine).toHaveBeenCalledWith('comp-1', 'user-1');
        expect(Form16Service.getStatement).not.toHaveBeenCalled();
    });

    it('GET /preflight static route shadow nahi hota', async () => {
        const res = await request(app).get('/api/payroll/form16/preflight?financialYear=2025-26');

        expect(res.status).toBe(200);
        expect(Form16Service.preflight).toHaveBeenCalledWith('comp-1', expect.objectContaining({ financialYear: '2025-26' }));
        expect(Form16Service.getStatement).not.toHaveBeenCalled();
    });

    it('GET /mine/:financialYear/pdf self PDF route par jata hai (HR PDF nahi)', async () => {
        const res = await request(app).get('/api/payroll/form16/mine/2025-26/pdf');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
        expect(Form16Service.getMyStatementPdf).toHaveBeenCalledWith('comp-1', 'user-1', '2025-26');
        expect(Form16Service.getStatementPdf).not.toHaveBeenCalled();
    });

    it('GET / all-scope filter aur query pass karta hai', async () => {
        const res = await request(app).get('/api/payroll/form16?financialYear=2025-26');

        expect(res.status).toBe(200);
        expect(Form16Service.listStatements).toHaveBeenCalledWith(
            'comp-1',
            {},
            expect.objectContaining({ financialYear: '2025-26' })
        );
    });

    it('GET / owned-only scope employee user filter deta hai', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });

        const res = await request(app).get('/api/payroll/form16');

        expect(res.status).toBe(200);
        expect(Form16Service.listStatements).toHaveBeenCalledWith('comp-1', { employee: { userId: 'user-1' } }, expect.anything());
    });

    it('GET / bina Payroll.read par 403 deta hai', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = await request(app).get('/api/payroll/form16');

        expect(res.status).toBe(403);
        expect(Form16Service.listStatements).not.toHaveBeenCalled();
    });

    it('POST /generate Payroll.update gate ke saath service call karta hai', async () => {
        const res = await request(app).post('/api/payroll/form16/generate').send({ financialYear: '2025-26' });

        expect(res.status).toBe(200);
        expect(Form16Service.generate).toHaveBeenCalledWith('comp-1', 'user-1', { financialYear: '2025-26' });
    });

    it('POST /generate bina update permission 403 deta hai', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);

        const res = await request(app).post('/api/payroll/form16/generate').send({ financialYear: '2025-26' });

        expect(res.status).toBe(403);
        expect(Form16Service.generate).not.toHaveBeenCalled();
    });

    it('GET /:employeeId/:financialYear params + scope service ko deta hai', async () => {
        const res = await request(app).get('/api/payroll/form16/emp-1/2025-26');

        expect(res.status).toBe(200);
        expect(Form16Service.getStatement).toHaveBeenCalledWith('comp-1', 'emp-1', '2025-26', {});
    });

    it('GET /:employeeId/:financialYear/pdf PDF bhejta hai', async () => {
        const res = await request(app).get('/api/payroll/form16/emp-1/2025-26/pdf');

        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toContain('application/pdf');
        expect(Form16Service.getStatementPdf).toHaveBeenCalledWith('comp-1', 'emp-1', '2025-26', {});
    });

    it('POST /:employeeId/:financialYear/issue issue service call karta hai', async () => {
        const res = await request(app).post('/api/payroll/form16/emp-1/2025-26/issue');

        expect(res.status).toBe(200);
        expect(Form16Service.issueStatement).toHaveBeenCalledWith('comp-1', 'user-1', 'emp-1', '2025-26');
    });

    it('Form16Error ka statusCode/message HTTP response me map hota hai', async () => {
        (Form16Service.listStatements as jest.Mock).mockRejectedValue(
            new Form16Error(501, 'Form-16 is only available for Indian payroll')
        );

        const res = await request(app).get('/api/payroll/form16');

        expect(res.status).toBe(501);
        expect(res.body).toEqual({ error: 'Form-16 is only available for Indian payroll' });
    });

    it('unknown error 500 fallback deta hai', async () => {
        (Form16Service.listStatements as jest.Mock).mockRejectedValue(new Error('boom'));

        const res = await request(app).get('/api/payroll/form16');

        expect(res.status).toBe(500);
        expect(res.body).toEqual({ error: 'Failed to fetch Form-16 statements' });
    });

    describe('buildForm16ScopeWhere', () => {
        it('all / owned / added / none', () => {
            (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
            expect(buildForm16ScopeWhere({}, 'u1')).toEqual({});

            (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: false });
            expect(buildForm16ScopeWhere({}, 'u1')).toEqual({ employee: { userId: 'u1' } });

            (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: true });
            expect(buildForm16ScopeWhere({}, 'u1')).toEqual({ generatedById: 'u1' });

            (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: false });
            expect(buildForm16ScopeWhere({}, 'u1')).toEqual({ id: '00000000-0000-0000-0000-000000000000' });
        });
    });
});
