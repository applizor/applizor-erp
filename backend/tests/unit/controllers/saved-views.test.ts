import prisma from '@/prisma/client';
import {
    getSavedViews,
    createSavedView,
    updateSavedView,
    deleteSavedView,
} from '@/controllers/saved-view.controller';

// PM P3a item 4: SavedView (own + shared, company-scoped, owner-only writes).
jest.mock('@/prisma/client', () => ({
    savedView: {
        findMany: jest.fn(),
        findFirst: jest.fn(),
        create: jest.fn(),
        update: jest.fn(),
        delete: jest.fn(),
    },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const req = (params: any = {}, body: any = {}) => ({
    params, body, query: {},
    user: { id: 'u1', companyId: 'comp-1', roles: [] },
} as any);

beforeEach(() => {
    jest.clearAllMocks();
});

describe('PM P3a item 4: saved views', () => {
    it('GET: company-scoped list me apne + shared views aate hain', async () => {
        (prisma.savedView.findMany as jest.Mock).mockResolvedValue([{ id: 'sv1' }, { id: 'sv2' }]);

        const res = mockRes();
        await getSavedViews(req(), res);

        expect(prisma.savedView.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                companyId: 'comp-1',
                OR: [{ userId: 'u1' }, { isShared: true }],
            },
        }));
        expect((res.json as jest.Mock).mock.calls[0][0]).toHaveLength(2);
    });

    it('POST: name/filters validate hoke company+owner ke saath create hota hai', async () => {
        (prisma.savedView.create as jest.Mock).mockResolvedValue({ id: 'sv1' });

        const res = mockRes();
        await createSavedView(req({}, { name: '  My tasks  ', filters: { status: 'todo' } }), res);

        expect(prisma.savedView.create).toHaveBeenCalledWith({
            data: {
                companyId: 'comp-1',
                userId: 'u1',
                entity: 'tasks',
                name: 'My tasks',
                filters: { status: 'todo' },
                isShared: false,
            },
        });
        expect(res.status).toHaveBeenCalledWith(201);
    });

    it('POST: missing name ya non-object filters 400', async () => {
        const res = mockRes();
        await createSavedView(req({}, { name: '', filters: {} }), res);
        expect(res.status).toHaveBeenCalledWith(400);

        const res2 = mockRes();
        await createSavedView(req({}, { name: 'X', filters: ['not', 'an', 'object'] }), res2);
        expect(res2.status).toHaveBeenCalledWith(400);

        expect(prisma.savedView.create).not.toHaveBeenCalled();
    });

    it('PUT: owner apna view update kar sakta hai', async () => {
        (prisma.savedView.findFirst as jest.Mock).mockResolvedValue({ id: 'sv1', userId: 'u1' });
        (prisma.savedView.update as jest.Mock).mockResolvedValue({ id: 'sv1', name: 'Renamed' });

        const res = mockRes();
        await updateSavedView(req({ id: 'sv1' }, { name: 'Renamed', isShared: true }), res);

        expect(prisma.savedView.findFirst).toHaveBeenCalledWith({ where: { id: 'sv1', companyId: 'comp-1' } });
        expect(prisma.savedView.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'sv1' },
            data: expect.objectContaining({ name: 'Renamed', isShared: true }),
        }));
    });

    it('PUT: dusre user ka shared view edit nahi hota (403)', async () => {
        (prisma.savedView.findFirst as jest.Mock).mockResolvedValue({ id: 'sv1', userId: 'u2' });

        const res = mockRes();
        await updateSavedView(req({ id: 'sv1' }, { name: 'Hijack' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.savedView.update).not.toHaveBeenCalled();
    });

    it('PUT/DELETE: dusri company ka view 404', async () => {
        (prisma.savedView.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await updateSavedView(req({ id: 'sv-foreign' }, { name: 'X' }), res);
        expect(res.status).toHaveBeenCalledWith(404);

        const res2 = mockRes();
        await deleteSavedView(req({ id: 'sv-foreign' }), res2);
        expect(res2.status).toHaveBeenCalledWith(404);
        expect(prisma.savedView.delete).not.toHaveBeenCalled();
    });

    it('DELETE: owner delete karta hai, non-owner 403', async () => {
        (prisma.savedView.findFirst as jest.Mock).mockResolvedValueOnce({ id: 'sv1', userId: 'u1' });
        (prisma.savedView.delete as jest.Mock).mockResolvedValue({ id: 'sv1' });

        const res = mockRes();
        await deleteSavedView(req({ id: 'sv1' }), res);
        expect(prisma.savedView.delete).toHaveBeenCalledWith({ where: { id: 'sv1' } });

        (prisma.savedView.findFirst as jest.Mock).mockResolvedValueOnce({ id: 'sv2', userId: 'u2' });
        const res2 = mockRes();
        await deleteSavedView(req({ id: 'sv2' }), res2);
        expect(res2.status).toHaveBeenCalledWith(403);
    });
});
