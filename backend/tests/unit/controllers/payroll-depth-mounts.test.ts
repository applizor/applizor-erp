import fs from 'fs';
import path from 'path';
import payrollLoanRoutes from '@/routes/payroll-loan.routes';
import payrollFnfRoutes from '@/routes/payroll-fnf.routes';
import payrollTaxFormsRoutes from '@/routes/payroll-tax-forms.routes';
import payrollAdjustmentRoutes from '@/routes/payroll-adjustment.routes';

// D7-T12: route wiring + order smoke.
// - server.ts mount order (source text; server.ts import karne par listen chalu ho jata hai).
// - Har router ka registered stack order (real express router, controllers/middleware mocked).

jest.mock('@/middleware/auth', () => ({
    authenticate: (_req: any, _res: any, next: any) => next(),
    authorize: () => (_req: any, _res: any, next: any) => next(),
}));
jest.mock('@/middleware/enforcePlanLimit', () => ({
    requireModule: () => (_req: any, _res: any, next: any) => next(),
}));
jest.mock('@/controllers/payroll-loan.controller', () => ({
    approveLoan: jest.fn(),
    cancelLoan: jest.fn(),
    createLoan: jest.fn(),
    getLoan: jest.fn(),
    getMyLoans: jest.fn(),
    listLoans: jest.fn(),
    settleLoans: jest.fn(),
}));
jest.mock('@/controllers/payroll-fnf.controller', () => ({
    approveFnF: jest.fn(),
    cancelFnF: jest.fn(),
    createFnF: jest.fn(),
    downloadFnFPdf: jest.fn(),
    getFnF: jest.fn(),
    listFnF: jest.fn(),
    payFnF: jest.fn(),
    previewFnF: jest.fn(),
    updateFnF: jest.fn(),
}));
jest.mock('@/controllers/payroll-tax-forms.controller', () => ({
    downloadForm16Pdf: jest.fn(),
    downloadMyForm16Pdf: jest.fn(),
    generateForm16: jest.fn(),
    getForm16Statement: jest.fn(),
    getMyForm16Statements: jest.fn(),
    issueForm16Statement: jest.fn(),
    listForm16Statements: jest.fn(),
    preflightForm16: jest.fn(),
}));
jest.mock('@/controllers/payroll-adjustment.controller', () => ({
    applyRevision: jest.fn(),
    cancelArrear: jest.fn(),
    cancelBonus: jest.fn(),
    createBonus: jest.fn(),
    createManualArrear: jest.fn(),
    getRevision: jest.fn(),
    listArrears: jest.fn(),
    listBonuses: jest.fn(),
    listRevisions: jest.fn(),
    statutoryBonusPreview: jest.fn(),
}));

const serverSource = fs.readFileSync(path.join(__dirname, '../../../src/server.ts'), 'utf8');

const serverIndex = (needle: string): number => {
    const index = serverSource.indexOf(needle);
    expect(index).toBeGreaterThanOrEqual(0);
    return index;
};

/** Router ke registered route entries: "METHOD /path" registration order me. */
const registeredPaths = (router: any): string[] =>
    router.stack
        .filter((layer: any) => layer.route)
        .map((layer: any) => {
            const method = Object.keys(layer.route.methods)[0].toUpperCase();
            return `${method} ${layer.route.path}`;
        });

const routeIndex = (router: any, entry: string): number => {
    const index = registeredPaths(router).indexOf(entry);
    expect(index).toBeGreaterThanOrEqual(0);
    return index;
};

describe('D7-T12 server.ts payroll mount order', () => {
    it('loans/fnf/form16 sub-path routers payroll.routes se pehle mount hote hain', () => {
        const payroll = serverIndex("app.use('/api/payroll', payrollRoutes)");
        expect(serverIndex("app.use('/api/payroll/loans', payrollLoanRoutes)")).toBeLessThan(payroll);
        expect(serverIndex("app.use('/api/payroll/fnf', payrollFnfRoutes)")).toBeLessThan(payroll);
        expect(serverIndex("app.use('/api/payroll/form16', payrollTaxFormsRoutes)")).toBeLessThan(payroll);
    });

    it('adjustment router payroll.routes ke BAAD mount hota hai (base share)', () => {
        const payroll = serverIndex("app.use('/api/payroll', payrollRoutes)");
        const adjustment = serverIndex("app.use('/api/payroll', payrollAdjustmentRoutes)");
        expect(adjustment).toBeGreaterThan(payroll);
    });

    it('chaaron routers server.ts me import hote hain', () => {
        expect(serverSource).toContain("import payrollLoanRoutes from './routes/payroll-loan.routes';");
        expect(serverSource).toContain("import payrollFnfRoutes from './routes/payroll-fnf.routes';");
        expect(serverSource).toContain("import payrollTaxFormsRoutes from './routes/payroll-tax-forms.routes';");
        expect(serverSource).toContain("import payrollAdjustmentRoutes from './routes/payroll-adjustment.routes';");
    });
});

describe('D7-T12 loan router stack', () => {
    it('saari routes register hain', () => {
        expect(registeredPaths(payrollLoanRoutes)).toEqual([
            'GET /mine',
            'POST /settle',
            'POST /',
            'GET /',
            'POST /:id/approve',
            'POST /:id/cancel',
            'GET /:id',
        ]);
    });

    it('/mine static route /:id se pehle hai (shadow nahi hota)', () => {
        expect(routeIndex(payrollLoanRoutes, 'GET /mine'))
            .toBeLessThan(routeIndex(payrollLoanRoutes, 'GET /:id'));
    });

    it('router-level authenticate + requireModule layers maujood hain', () => {
        expect((payrollLoanRoutes as any).stack.some((layer: any) => !layer.route)).toBe(true);
    });
});

describe('D7-T12 FnF router stack', () => {
    it('saari routes register hain', () => {
        expect(registeredPaths(payrollFnfRoutes)).toEqual([
            'POST /preview',
            'GET /',
            'POST /',
            'PATCH /:id',
            'POST /:id/approve',
            'POST /:id/pay',
            'POST /:id/cancel',
            'GET /:id/pdf',
            'GET /:id',
        ]);
    });

    it('/preview static route /:id se pehle hai', () => {
        expect(routeIndex(payrollFnfRoutes, 'POST /preview'))
            .toBeLessThan(routeIndex(payrollFnfRoutes, 'GET /:id'));
    });
});

describe('D7-T12 Form-16 router stack', () => {
    it('saari routes register hain', () => {
        expect(registeredPaths(payrollTaxFormsRoutes)).toEqual([
            'GET /mine',
            'GET /mine/:financialYear/pdf',
            'GET /preflight',
            'GET /',
            'POST /generate',
            'GET /:employeeId/:financialYear',
            'GET /:employeeId/:financialYear/pdf',
            'POST /:employeeId/:financialYear/issue',
        ]);
    });

    it('/mine aur /preflight /:employeeId/:financialYear se pehle hain', () => {
        const detail = routeIndex(payrollTaxFormsRoutes, 'GET /:employeeId/:financialYear');
        expect(routeIndex(payrollTaxFormsRoutes, 'GET /mine')).toBeLessThan(detail);
        expect(routeIndex(payrollTaxFormsRoutes, 'GET /preflight')).toBeLessThan(detail);
    });

    it('/mine/:financialYear/pdf param route se pehle hai (3-segment shadow)', () => {
        expect(routeIndex(payrollTaxFormsRoutes, 'GET /mine/:financialYear/pdf'))
            .toBeLessThan(routeIndex(payrollTaxFormsRoutes, 'GET /:employeeId/:financialYear/pdf'));
    });
});

describe('D7-T12 adjustment router stack', () => {
    it('saari static paths register hain', () => {
        expect(registeredPaths(payrollAdjustmentRoutes)).toEqual([
            'POST /revisions',
            'GET /revisions',
            'GET /revisions/:id',
            'GET /arrears',
            'POST /arrears',
            'POST /arrears/:id/cancel',
            'GET /bonuses',
            'POST /bonuses/statutory-preview',
            'POST /bonuses',
            'POST /bonuses/:id/cancel',
        ]);
    });

    it('per-route middleware hai - koi router.use layer nahi (baaki payroll double-process na ho)', () => {
        const layers = (payrollAdjustmentRoutes as any).stack;
        expect(layers.length).toBeGreaterThan(0);
        expect(layers.every((layer: any) => layer.route)).toBe(true);
    });

    it('koi single-segment /:id route nahi jo /arrears, /revisions, /bonuses ko shadow kare', () => {
        const shadowing = registeredPaths(payrollAdjustmentRoutes)
            .filter((entry) => /^[A-Z]+ \/:[^/]+$/.test(entry));
        expect(shadowing).toEqual([]);
    });
});
