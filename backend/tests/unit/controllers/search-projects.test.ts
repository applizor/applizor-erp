import prisma from '@/prisma/client';
import { globalSearch } from '@/controllers/search.controller';

// PM-4 item 2: global search me projects/tasks/milestones.
jest.mock('@/prisma/client', () => ({
    employee: { findMany: jest.fn() },
    client: { findMany: jest.fn() },
    invoice: { findMany: jest.fn() },
    document: { findMany: jest.fn() },
    lead: { findMany: jest.fn() },
    project: { findMany: jest.fn() },
    task: { findMany: jest.fn() },
    milestone: { findMany: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = { query: { q: 'apollo' }, user: { companyId: 'comp-1' } } as any;

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.employee.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.client.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.invoice.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.document.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.lead.findMany as jest.Mock).mockResolvedValue([]);
    (prisma.project.findMany as jest.Mock).mockResolvedValue([
        { id: 'p1', name: 'Apollo ERP', status: 'active', client: { name: 'Acme' } },
    ]);
    (prisma.task.findMany as jest.Mock).mockResolvedValue([
        { id: 't1', title: 'Apollo login bug', status: 'todo', priority: 'high', projectId: 'p1', project: { name: 'Apollo ERP' } },
    ]);
    (prisma.milestone.findMany as jest.Mock).mockResolvedValue([
        { id: 'm1', title: 'Apollo go-live', status: 'pending', projectId: 'p1', project: { name: 'Apollo ERP' } },
    ]);
});

describe('PM-4 item 2: global search projects/tasks/milestones', () => {
    it('project results company-scoped hote hain aur /projects/{id} par link karte hain', async () => {
        const res = mockRes();
        await globalSearch(req, res);

        expect(prisma.project.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ companyId: 'comp-1' }),
        }));
        const body = (res.json as jest.Mock).mock.calls[0][0];
        const project = body.results.find((r: any) => r.type === 'project');
        expect(project).toEqual(expect.objectContaining({ id: 'p1', label: 'Apollo ERP', href: '/projects/p1' }));
    });

    it('task results project company se scope hote hain aur taskId deep link dete hain', async () => {
        const res = mockRes();
        await globalSearch(req, res);

        expect(prisma.task.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ project: { companyId: 'comp-1' } }),
        }));
        const body = (res.json as jest.Mock).mock.calls[0][0];
        const task = body.results.find((r: any) => r.type === 'task');
        expect(task).toEqual(expect.objectContaining({ id: 't1', href: '/tasks?taskId=t1' }));
    });

    it('milestone results project company se scope hote hain aur project milestones page par link karte hain', async () => {
        const res = mockRes();
        await globalSearch(req, res);

        expect(prisma.milestone.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: expect.objectContaining({ project: { companyId: 'comp-1' } }),
        }));
        const body = (res.json as jest.Mock).mock.calls[0][0];
        const milestone = body.results.find((r: any) => r.type === 'milestone');
        expect(milestone).toEqual(expect.objectContaining({ id: 'm1', href: '/projects/p1/milestones' }));
    });

    it('short query par koi DB query nahi', async () => {
        const res = mockRes();
        await globalSearch({ query: { q: 'a' }, user: { companyId: 'comp-1' } } as any, res);

        expect(prisma.project.findMany).not.toHaveBeenCalled();
        expect((res.json as jest.Mock).mock.calls[0][0]).toEqual({ results: [] });
    });
});
