import fs from 'fs';
import path from 'path';
import { FnfError, FnfService } from '@/services/fnf.service';
import { PermissionService } from '@/services/permission.service';
import {
    buildFnfScopeWhere,
    downloadFnFPdf,
    getFnF,
    payFnF,
    previewFnF,
    createFnF,
} from '@/controllers/payroll-fnf.controller';

// D7-T10: FnF HTTP layer - permission checks, error mapping, scope, route order.

// requireActual(fnf.service) real FnfError class ke liye hai; prisma ko mock rakhna
// zaroori hai warna test worker ek live Prisma engine handle par atak jata hai.
jest.mock('@/prisma/client', () => ({ __esModule: true, default: { $transaction: jest.fn() } }));

jest.mock('@/services/fnf.service', () => {
    // FnfError real class rehti hai taaki controller ka `instanceof` match kare.
    const actual = jest.requireActual('@/services/fnf.service');
    return {
        ...actual,
        FnfService: {
            preview: jest.fn(),
            create: jest.fn(),
            list: jest.fn(),
            getById: jest.fn(),
            update: jest.fn(),
            approve: jest.fn(),
            cancel: jest.fn(),
            pay: jest.fn(),
            generatePdf: jest.fn(),
        },
    };
});

jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.send = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn().mockReturnValue(res);
    return res;
};

const req = (body: any = {}, params: any = {}) => ({
    body,
    params,
    user: { companyId: 'comp-1', roles: [] },
    userId: 'u1',
} as any);

beforeEach(() => {
    (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(true);
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: false, added: false });
});

describe('payroll-fnf route order (spec §4.4)', () => {
    const source = fs.readFileSync(
        path.join(__dirname, '../../../src/routes/payroll-fnf.routes.ts'),
        'utf8'
    );

    it('/preview static route /:id se pehle register hota hai', () => {
        const preview = source.indexOf("router.post('/preview'");
        const byId = source.indexOf("router.get('/:id'");
        expect(preview).toBeGreaterThanOrEqual(0);
        expect(byId).toBeGreaterThanOrEqual(0);
        expect(preview).toBeLessThan(byId);
    });

    it('router-level authenticate + requireModule lagte hain (sub-path mount)', () => {
        expect(source).toContain('router.use(authenticate)');
        expect(source).toContain("router.use(requireModule('payroll'))");
    });
});

describe('payroll-fnf controller permissions', () => {
    it('preview bina FnF.read -> 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();

        await previewFnF(req({ employeeId: 'emp-1' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(FnfService.preview).not.toHaveBeenCalled();
    });

    it('create bina FnF.create -> 403', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockReturnValue(false);
        const res = mockRes();

        await createFnF(req({ employeeId: 'emp-1' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(FnfService.create).not.toHaveBeenCalled();
    });

    it('pay ke liye FnF.update aur Accounting.update dono chahiye', async () => {
        (PermissionService.hasBasicPermission as jest.Mock).mockImplementation(
            (_user: any, module: string) => module === 'FnF'
        );
        const res = mockRes();

        await payFnF(req({}, { id: 'set-1' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(FnfService.pay).not.toHaveBeenCalled();
    });

    it('pay dono permissions ke saath service call karta hai', async () => {
        (FnfService.pay as jest.Mock).mockResolvedValue({ id: 'set-1', status: 'paid' });
        const res = mockRes();

        await payFnF(req({ paymentDate: '2026-05-05' }, { id: 'set-1' }), res);

        expect(FnfService.pay).toHaveBeenCalledWith('comp-1', 'u1', 'set-1', { paymentDate: '2026-05-05' });
        expect(res.json).toHaveBeenCalledWith({ id: 'set-1', status: 'paid' });
    });

    it('preview success response', async () => {
        (FnfService.preview as jest.Mock).mockResolvedValue({ netPayable: 100 });
        const res = mockRes();

        await previewFnF(req({ employeeId: 'emp-1' }), res);

        expect(FnfService.preview).toHaveBeenCalledWith('comp-1', { employeeId: 'emp-1' });
        expect(res.json).toHaveBeenCalledWith({ netPayable: 100 });
    });
});

describe('payroll-fnf controller error mapping', () => {
    it('FnfError apna statusCode aur message deta hai', async () => {
        (FnfService.getById as jest.Mock).mockRejectedValue(new FnfError(404, 'FnF settlement not found'));
        const res = mockRes();

        await getFnF(req({}, { id: 'set-other' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'FnF settlement not found' });
    });

    it('unknown error 500 generic message (internals leak nahi)', async () => {
        (FnfService.getById as jest.Mock).mockRejectedValue(new Error('DB exploded at line 42'));
        const res = mockRes();

        await getFnF(req({}, { id: 'set-1' }), res);

        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ error: 'Failed to fetch FnF settlement' });
    });

    it('PDF response headers set karta hai', async () => {
        (FnfService.generatePdf as jest.Mock).mockResolvedValue(Buffer.from('pdf'));
        const res = mockRes();

        await downloadFnFPdf(req({}, { id: 'set-1' }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
        expect(res.send).toHaveBeenCalledWith(Buffer.from('pdf'));
    });
});

describe('FnF scope where (spec §7)', () => {
    it('all scope -> koi filter nahi', () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true, owned: true, added: true });
        expect(buildFnfScopeWhere({}, 'u1')).toEqual({});
    });

    it('owned -> apne employee ke settlements, added -> creator', () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: true, added: true });
        expect(buildFnfScopeWhere({}, 'u1')).toEqual({
            OR: [{ employee: { userId: 'u1' } }, { createdById: 'u1' }],
        });
    });

    it('koi scope nahi -> impossible id (empty result)', () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: false });
        expect(buildFnfScopeWhere({}, 'u1')).toEqual({ id: '00000000-0000-0000-0000-000000000000' });
    });
});
