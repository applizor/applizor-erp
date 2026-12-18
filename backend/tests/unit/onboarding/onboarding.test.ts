import express from 'express';
import request from 'supertest';
import prisma from '@/prisma/client';
import {
    getSetupChecklist,
    dismissSetupChecklist,
    resetSetupChecklist,
} from '@/controllers/onboarding.controller';

// D2 First-run onboarding: checklist/dismiss/reset.
// Mocks where-honouring hain: count sirf tab data deta hai jab where.companyId diya ho,
// warna throw karta hai (missing scope test me loud fail ho, silently 0 nahi).
jest.mock('@/prisma/client', () => ({
    company: { findUnique: jest.fn() },
    employee: { count: jest.fn() },
    project: { count: jest.fn() },
    user: { count: jest.fn(), update: jest.fn() },
    client: { count: jest.fn() },
}));

type TenantData = { employees: number; projects: number; users: number; clients: number };

const tenants: Record<string, TenantData> = {
    'comp-1': { employees: 2, projects: 1, users: 3, clients: 4 },
    'comp-2': { employees: 0, projects: 0, users: 1, clients: 0 },
    'comp-3': { employees: 0, projects: 2, users: 1, clients: 0 },
};

const companies: Record<string, any> = {
    'comp-1': {
        id: 'comp-1',
        name: 'Acme Pvt Ltd',
        address: 'MG Road 1',
        gstin: null,
        pan: null,
        taxRegistrations: null,
        emailConfig: { host: 'smtp.example.com' },
    },
    'comp-2': {
        id: 'comp-2',
        name: 'Beta Corp',
        address: null,
        gstin: '',
        pan: '',
        taxRegistrations: {},
        emailConfig: null,
    },
    'comp-3': {
        id: 'comp-3',
        name: 'Gamma LLP',
        address: null,
        gstin: '',
        pan: '',
        taxRegistrations: { gstin: '27AAAAA0000A1Z5' },
        emailConfig: null,
    },
};

const scopedCount = (key: keyof TenantData) =>
    jest.fn(async ({ where }: any) => {
        if (!where?.companyId) throw new Error(`${key} count bina companyId ke chala`);
        return tenants[where.companyId]?.[key] ?? 0;
    });

beforeEach(() => {
    (prisma.company.findUnique as jest.Mock).mockImplementation(async ({ where }: any) => companies[where.id] ?? null);
    (prisma.employee.count as jest.Mock).mockImplementation(scopedCount('employees'));
    (prisma.project.count as jest.Mock).mockImplementation(scopedCount('projects'));
    (prisma.user.count as jest.Mock).mockImplementation(scopedCount('users'));
    (prisma.client.count as jest.Mock).mockImplementation(scopedCount('clients'));
    (prisma.user.update as jest.Mock).mockImplementation(async ({ where, data }: any) => ({
        id: where.id,
        onboardingDismissedAt: data.onboardingDismissedAt,
    }));
});

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const req = (companyId: string | null = 'comp-1', user: Record<string, any> = {}) => ({
    userId: 'u-1',
    user: { id: 'u-1', companyId, onboardingDismissedAt: null, ...user },
} as any);

const payload = (res: any) => (res.json as jest.Mock).mock.calls[0][0];

describe('getSetupChecklist', () => {
    it('naye tenant par saare steps pending hain (done false, completed 0/6)', async () => {
        const res = mockRes();
        await getSetupChecklist(req('comp-2'), res);

        const body = payload(res);
        expect(body.steps.map((s: any) => s.key)).toEqual([
            'company_profile', 'first_employee', 'first_project', 'invite_team', 'first_client', 'email_setup',
        ]);
        expect(body.steps.map((s: any) => s.href)).toEqual([
            '/settings/company', '/hrms/employees', '/projects', '/settings/users', '/clients', '/settings/email',
        ]);
        expect(body.steps.every((s: any) => s.done === false)).toBe(true);
        expect(body.steps.every((s: any) => typeof s.title === 'string' && s.title.length > 0)).toBe(true);
        expect(body.steps.every((s: any) => typeof s.description === 'string' && s.description.length > 0)).toBe(true);
        expect(body.completed).toBe(0);
        expect(body.total).toBe(6);
        expect(body.dismissed).toBe(false);
    });

    it('company profile done jab address ya gstin/pan/taxRegistrations non-empty ho', async () => {
        const withAddress = mockRes();
        await getSetupChecklist(req('comp-1'), withAddress);
        expect(payload(withAddress).steps[0].done).toBe(true);

        const withRegistration = mockRes();
        await getSetupChecklist(req('comp-3'), withRegistration);
        expect(payload(withRegistration).steps[0].done).toBe(true);
    });

    it('khali strings/empty taxRegistrations se company profile done nahi hota', async () => {
        const res = mockRes();
        await getSetupChecklist(req('comp-2'), res);
        expect(payload(res).steps[0].done).toBe(false);
    });

    it('partial data par sirf relevant done flags true hote hain', async () => {
        const res = mockRes();
        await getSetupChecklist(req('comp-3'), res);

        const body = payload(res);
        const done = Object.fromEntries(body.steps.map((s: any) => [s.key, s.done]));
        expect(done).toEqual({
            company_profile: true,
            first_employee: false,
            first_project: true,
            invite_team: false,
            first_client: false,
            email_setup: false,
        });
        expect(body.completed).toBe(2);
        expect(body.total).toBe(6);
    });

    it('email_setup sirf emailConfig non-null par done hota hai', async () => {
        const configured = mockRes();
        await getSetupChecklist(req('comp-1'), configured);
        expect(payload(configured).steps.find((s: any) => s.key === 'email_setup').done).toBe(true);

        const notConfigured = mockRes();
        await getSetupChecklist(req('comp-2'), notConfigured);
        expect(payload(notConfigured).steps.find((s: any) => s.key === 'email_setup').done).toBe(false);
    });

    it('dismissed flag req.user.onboardingDismissedAt se aata hai', async () => {
        const res = mockRes();
        await getSetupChecklist(req('comp-1', { onboardingDismissedAt: new Date() }), res);
        expect(payload(res).dismissed).toBe(true);
    });

    it('counts sirf apni company ke hote hain (comp-2 me comp-1 ka data nahi dikhta)', async () => {
        const res = mockRes();
        await getSetupChecklist(req('comp-2'), res);

        const body = payload(res);
        expect(body.steps.every((s: any) => s.done === false)).toBe(true);
        for (const model of [prisma.employee, prisma.project, prisma.user, prisma.client]) {
            expect((model.count as jest.Mock).mock.calls[0][0]).toEqual({ where: { companyId: 'comp-2' } });
        }
        expect((prisma.company.findUnique as jest.Mock).mock.calls[0][0].where).toEqual({ id: 'comp-2' });
    });

    it('company resolve na ho to 400 deta hai aur koi count nahi chalta', async () => {
        const res = mockRes();
        await getSetupChecklist(req(null), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.employee.count).not.toHaveBeenCalled();
    });
});

describe('dismissSetupChecklist / resetSetupChecklist', () => {
    it('dismiss onboardingDismissedAt ko ab ka time set karta hai', async () => {
        const res = mockRes();
        const before = Date.now();
        await dismissSetupChecklist(req(), res);

        expect(prisma.user.update).toHaveBeenCalledTimes(1);
        const args = (prisma.user.update as jest.Mock).mock.calls[0][0];
        expect(args.where).toEqual({ id: 'u-1' });
        expect(args.data.onboardingDismissedAt).toBeInstanceOf(Date);
        expect(args.data.onboardingDismissedAt.getTime()).toBeGreaterThanOrEqual(before);
        expect(payload(res)).toEqual({ dismissed: true });
    });

    it('reset onboardingDismissedAt ko null karta hai', async () => {
        const res = mockRes();
        await resetSetupChecklist(req(), res);

        expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u-1' }, data: { onboardingDismissedAt: null } });
        expect(payload(res)).toEqual({ dismissed: false });
    });

    it('bina userId par 401 deta hai, koi update nahi', async () => {
        for (const handler of [dismissSetupChecklist, resetSetupChecklist]) {
            const res = mockRes();
            await handler({ user: {} } as any, res);
            expect(res.status).toHaveBeenCalledWith(401);
        }
        expect(prisma.user.update).not.toHaveBeenCalled();
    });
});

describe('onboarding routes auth', () => {
    const app = () => {
        // eslint-disable-next-line @typescript-eslint/no-var-requires
        const router = require('@/routes/onboarding.routes').default;
        const instance = express();
        instance.use(express.json());
        instance.use('/api/onboarding', router);
        return instance;
    };

    it('GET /api/onboarding/checklist bina token 401', async () => {
        const response = await request(app()).get('/api/onboarding/checklist');
        expect(response.status).toBe(401);
    });

    it('POST /api/onboarding/dismiss aur /reset bina token 401', async () => {
        expect((await request(app()).post('/api/onboarding/dismiss')).status).toBe(401);
        expect((await request(app()).post('/api/onboarding/reset')).status).toBe(401);
    });
});
