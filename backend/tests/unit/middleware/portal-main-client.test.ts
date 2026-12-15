import { requireMainClient } from '@/middleware/client.auth';
import portalRoutes from '@/routes/portal.routes';

// PM-1 fix 5: billing (invoices/quotations/contracts) sirf main client ke liye.
// Member ko 403 'Billing is available only to the client admin'.

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const reqFor = (actorType: 'client' | 'client_member') =>
    ({ portalActor: { actorType, clientId: 'c1', companyId: 'co1', memberId: actorType === 'client_member' ? 'tm1' : undefined } } as any);

describe('requireMainClient middleware (PM-1 fix 5)', () => {
    it('member ko 403 milta hai, next nahi chalta', () => {
        const res = mockRes();
        const next = jest.fn();
        requireMainClient(reqFor('client_member'), res, next);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(res.json).toHaveBeenCalledWith({ error: 'Billing is available only to the client admin' });
        expect(next).not.toHaveBeenCalled();
    });

    it('main client ke liye next chalta hai', () => {
        const res = mockRes();
        const next = jest.fn();
        requireMainClient(reqFor('client'), res, next);

        expect(next).toHaveBeenCalled();
        expect(res.status).not.toHaveBeenCalled();
    });

    it('invoices/quotations/contracts routes gated hain, projects/tasks/documents nahi', () => {
        const billingPaths = [
            '/invoices', '/invoices/export', '/invoices/:id', '/invoices/:id/pdf',
            '/quotations', '/quotations/:id', '/quotations/:id/pdf', '/quotations/:id/accept', '/quotations/:id/reject',
            '/contracts', '/contracts/:id', '/contracts/:id/pdf',
        ];
        const nonBillingPaths = [
            '/projects', '/projects/:id/milestones', '/milestones/:id/review',
            '/projects/:id/documents', '/documents/:id/download',
            '/tasks', '/tasks/:id', '/documents',
        ];

        const router: any = portalRoutes;
        const routes = router.stack
            .filter((layer: any) => layer.route)
            .map((layer: any) => ({
                path: layer.route.path,
                handles: layer.route.stack.map((s: any) => s.handle),
            }));

        for (const path of billingPaths) {
            const route = routes.find((r: any) => r.path === path);
            expect(route).toBeDefined();
            expect(route.handles).toContain(requireMainClient);
        }

        for (const path of nonBillingPaths) {
            const route = routes.find((r: any) => r.path === path);
            expect(route).toBeDefined();
            expect(route.handles).not.toContain(requireMainClient);
        }
    });
});
