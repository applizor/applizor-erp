import fs from 'fs';
import path from 'path';
import prisma from '@/prisma/client';
import { createComponent, updateComponent, deleteComponent } from '@/controllers/salary-component.controller';

// PM-5a item 2: /api/payroll/components ka ek hi implementation (soft-delete controller).
jest.mock('@/prisma/client', () => ({
    salaryComponent: { create: jest.fn(), findMany: jest.fn(), findFirst: jest.fn(), update: jest.fn(), delete: jest.fn() },
}));

const srcDir = path.join(__dirname, '../../../src');
const serverSource = fs.readFileSync(path.join(srcDir, 'server.ts'), 'utf8');
const payrollRoutesSource = fs.readFileSync(path.join(srcDir, 'routes/payroll.routes.ts'), 'utf8');

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (body: any = {}, params: any = {}) => ({
    body, params,
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
    userId: 'u1',
} as any);

describe('PM-5a item 2: payroll components route dedupe', () => {
    it('server.ts me /api/payroll/components ka sirf ek mount hai (salary-component router)', () => {
        const mounts = serverSource.match(/app\.use\('\/api\/payroll\/components'/g) ?? [];
        expect(mounts).toHaveLength(1);
        expect(serverSource).toContain("import salaryComponentRoutes from './routes/salary-component.routes';");
    });

    it('components mount payroll router se pehle hai (order stable)', () => {
        const componentMount = serverSource.indexOf("app.use('/api/payroll/components'");
        const payrollMount = serverSource.indexOf("app.use('/api/payroll', payrollRoutes)");
        expect(componentMount).toBeGreaterThanOrEqual(0);
        expect(payrollMount).toBeGreaterThanOrEqual(0);
        expect(componentMount).toBeLessThan(payrollMount);
    });

    it('payroll.routes me duplicate /components routes nahi bache', () => {
        expect(payrollRoutesSource).not.toMatch(/router\.(get|post|put|delete)\('\/components/);
        expect(payrollRoutesSource).not.toContain('getSalaryComponents');
        expect(payrollRoutesSource).not.toContain('createSalaryComponent');
    });

    it('surviving controller soft delete karta hai (hard delete nahi)', async () => {
        (prisma.salaryComponent.findFirst as jest.Mock).mockResolvedValue({ id: 'sc1', companyId: 'comp-1' });
        (prisma.salaryComponent.update as jest.Mock).mockResolvedValue({ id: 'sc1', isActive: false });

        const res = mockRes();
        await deleteComponent(req({}, { id: 'sc1' }), res);

        expect(prisma.salaryComponent.update).toHaveBeenCalledWith({
            where: { id: 'sc1' },
            data: { isActive: false },
        });
        expect(prisma.salaryComponent.delete).not.toHaveBeenCalled();
    });
});

describe('PM-5a item 1: salary-component API statutoryCode', () => {
    beforeEach(() => {
        jest.clearAllMocks();
        (prisma.salaryComponent.create as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'sc-new', ...data }));
        (prisma.salaryComponent.findFirst as jest.Mock).mockResolvedValue({ id: 'sc1', companyId: 'comp-1' });
        (prisma.salaryComponent.update as jest.Mock).mockImplementation(async ({ data }: any) => ({ id: 'sc1', ...data }));
    });

    it('create statutoryCode lowercase normalize karke store karta hai', async () => {
        const res = mockRes();
        await createComponent(req({ name: 'ESI', type: 'deduction', calculationType: 'flat', statutoryCode: ' ESI ' }), res);

        expect(prisma.salaryComponent.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ statutoryCode: 'esi' }),
        });
    });

    it('update whitelist me statutoryCode hai aur legacy uppercase normalize hota hai', async () => {
        const res = mockRes();
        await updateComponent(req({ statutoryCode: 'PF' }, { id: 'sc1' }), res);

        const data = (prisma.salaryComponent.update as jest.Mock).mock.calls[0][0].data;
        expect(data.statutoryCode).toBe('pf');
    });

    it('invalid statutoryCode 400 deta hai aur update nahi hota', async () => {
        const res = mockRes();
        await updateComponent(req({ statutoryCode: 'pf; DROP TABLE' }, { id: 'sc1' }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.salaryComponent.update).not.toHaveBeenCalled();
    });
});
