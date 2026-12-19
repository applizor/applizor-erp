import express from 'express';
import request from 'supertest';

// D9-9: bulk-import routes par module RBAC (pehle sirf authenticate tha):
// employees = Employee.create, attendance = Attendance.create, roster = ShiftRoster.update.
jest.mock('@/controllers/bulk-import.controller', () => ({
    importEmployees: (_req: any, res: any) => res.json({ ok: 'employees' }),
    importAttendance: (_req: any, res: any) => res.json({ ok: 'attendance' }),
    importShiftRoster: (_req: any, res: any) => res.json({ ok: 'roster' }),
    downloadEmployeeTemplate: (_req: any, res: any) => res.send('emp-template'),
    downloadAttendanceTemplate: (_req: any, res: any) => res.send('att-template'),
    downloadShiftRosterTemplate: (_req: any, res: any) => res.send('roster-template'),
}));
jest.mock('@/middleware/upload', () => ({
    upload: {
        single: () => (req: any, _res: any, next: any) => {
            req.file = { buffer: Buffer.from('title\ntask') };
            next();
        },
    },
}));
jest.mock('@/prisma/client', () => ({ __esModule: true, default: {} }));
jest.mock('@/middleware/auth', () => {
    const actual = jest.requireActual('@/middleware/auth');
    return {
        ...actual,
        // Test-only: JWT ke bajaye x-test-perm header se user/permissions banate hain.
        authenticate: (req: any, _res: any, next: any) => {
            const entries = String(req.headers['x-test-perm'] || '').split(',').filter(Boolean);
            const permissions = entries.map((entry: string) => {
                const [module, action] = entry.split('.');
                const level = action === 'create' ? 'createLevel' : action === 'update' ? 'updateLevel' : 'readLevel';
                return { module, [level]: 'all' };
            });
            req.user = {
                id: 'u1',
                companyId: 'c1',
                roles: [{ role: { name: 'Staff', isSystem: false, companyId: 'c1', permissions } }],
            };
            next();
        },
    };
});

import bulkImportRouter from '@/routes/bulk-import.routes';

const app = express();
app.use('/bulk-import', bulkImportRouter);

const PERMISSIONS = ['Employee.create', 'Attendance.create', 'ShiftRoster.update'] as const;
type Permission = (typeof PERMISSIONS)[number];

const ROUTES: Array<{ method: 'get' | 'post'; url: string; permission: Permission }> = [
    { method: 'get', url: '/bulk-import/templates/employees', permission: 'Employee.create' },
    { method: 'post', url: '/bulk-import/employees', permission: 'Employee.create' },
    { method: 'get', url: '/bulk-import/templates/attendance', permission: 'Attendance.create' },
    { method: 'post', url: '/bulk-import/attendance', permission: 'Attendance.create' },
    { method: 'get', url: '/bulk-import/templates/shift-roster', permission: 'ShiftRoster.update' },
    { method: 'post', url: '/bulk-import/shift-roster', permission: 'ShiftRoster.update' },
];

const call = (route: (typeof ROUTES)[number], permission?: string) => {
    const req = route.method === 'get' ? request(app).get(route.url) : request(app).post(route.url);
    return permission ? req.set('x-test-perm', permission) : req;
};

describe('bulk-import route RBAC', () => {
    for (const route of ROUTES) {
        const label = `${route.method.toUpperCase()} ${route.url}`;

        it(`${label}: bina permission 403`, async () => {
            const res = await call(route);

            expect(res.status).toBe(403);
            expect(res.body.error).toContain(`Requires permission: ${route.permission}`);
        });

        it(`${label}: galat module permission 403`, async () => {
            const wrong = PERMISSIONS.find((permission) => permission !== route.permission)!;
            const res = await call(route, wrong);

            expect(res.status).toBe(403);
        });

        it(`${label}: ${route.permission} ke saath 200`, async () => {
            const res = await call(route, route.permission);

            expect(res.status).toBe(200);
        });
    }
});
