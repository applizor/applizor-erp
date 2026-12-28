import prisma from '@/prisma/client';
import { getProjectAccess } from '@/utils/portal-access';
import { StorageService } from '@/services/storage.service';
import {
    getDocuments,
    getPortalProjectDocuments,
    downloadPortalDocument,
    deleteDocument,
    acceptQuotation,
} from '@/controllers/portal.controller';

jest.mock('@/prisma/client', () => ({
    document: { findMany: jest.fn(), findFirst: jest.fn(), delete: jest.fn() },
    task: { findUnique: jest.fn() },
    quotation: { findUnique: jest.fn(), update: jest.fn() },
}));
jest.mock('@/utils/portal-access', () => ({
    ...jest.requireActual('@/utils/portal-access'),
    getProjectAccess: jest.fn(),
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: {
        getFileStream: jest.fn(),
        deleteFile: jest.fn(),
        getSignedFileUrl: jest.fn(async (p: string) => `signed:${p}`),
    },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { createNotification: jest.fn(), emitProjectUpdate: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    return res;
};

const actor = { actorType: 'client', clientId: 'c1', companyId: 'comp1' };

const mockReq = (overrides: any = {}) => ({
    params: {},
    body: {},
    query: {},
    portalActor: actor,
    clientId: 'c1',
    client: { id: 'c1', companyId: 'comp1' },
    ...overrides,
} as any);

const VISIBILITY = {
    OR: [
        { status: { in: ['final', 'approved', 'issued'] } },
        { clientId: 'c1', uploadedById: null },
    ],
};

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.document.findMany as jest.Mock).mockResolvedValue([]);
    (StorageService.getSignedFileUrl as jest.Mock).mockImplementation(async (p: string) => `signed:${p}`);
});

// PM-5c item 5: portal ko sirf client-visible documents.
describe('portal document visibility', () => {
    it('client document list sirf final/approved/issued ya client-uploaded dikhata hai', async () => {
        const res = mockRes();
        await getDocuments(mockReq(), res);

        const where = (prisma.document.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.AND[0].OR).toEqual([
            { clientId: 'c1', projectId: null },
            { project: { clientId: 'c1', companyId: 'comp1' } },
        ]);
        expect(where.AND[1]).toEqual(VISIBILITY);
        expect(res.json).toHaveBeenCalledWith([]);
    });

    it('project document list bhi visibility filter lagata hai', async () => {
        (getProjectAccess as jest.Mock).mockResolvedValue({ project: { id: 'p1' }, isMainClient: true });

        const res = mockRes();
        await getPortalProjectDocuments(mockReq({ params: { id: 'p1' } }), res);

        const where = (prisma.document.findMany as jest.Mock).mock.calls[0][0].where;
        expect(where.AND).toEqual([{ projectId: 'p1' }, VISIBILITY]);
    });

    it('document list filePath ki jagah signed URL return karta hai', async () => {
        (prisma.document.findMany as jest.Mock).mockResolvedValue([
            { id: 'd1', name: 'A.pdf', filePath: 'documents/a.pdf', status: 'final', clientId: 'c1' },
        ]);

        const res = mockRes();
        await getDocuments(mockReq(), res);

        expect(StorageService.getSignedFileUrl).toHaveBeenCalledWith('documents/a.pdf', 'comp1');
        expect((res.json as jest.Mock).mock.calls[0][0][0].filePath).toBe('signed:documents/a.pdf');
    });

    it('download signed file ho to signedFilePath serve karta hai', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({
            id: 'd1',
            clientId: 'c1',
            projectId: null,
            name: 'Offer.pdf',
            mimeType: 'application/pdf',
            filePath: 'documents/unsigned.pdf',
            signedFilePath: 'documents/signed.pdf',
        });
        (StorageService.getFileStream as jest.Mock).mockResolvedValue({ pipe: jest.fn() });

        const res = mockRes();
        await downloadPortalDocument(mockReq({ params: { id: 'd1' } }), res);

        expect(StorageService.getFileStream).toHaveBeenCalledWith('documents/signed.pdf', 'comp1');
    });

    it('signed file na ho to original filePath serve hota hai', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({
            id: 'd1',
            clientId: 'c1',
            projectId: null,
            name: 'Offer.pdf',
            mimeType: 'application/pdf',
            filePath: 'documents/unsigned.pdf',
            signedFilePath: null,
        });
        (StorageService.getFileStream as jest.Mock).mockResolvedValue({ pipe: jest.fn() });

        const res = mockRes();
        await downloadPortalDocument(mockReq({ params: { id: 'd1' } }), res);

        expect(StorageService.getFileStream).toHaveBeenCalledWith('documents/unsigned.pdf', 'comp1');
    });

    it('staff-uploaded document client delete nahi kar sakta', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({
            id: 'd1',
            clientId: 'c1',
            projectId: null,
            uploadedById: 'staff1',
            filePath: 'documents/staff.pdf',
            taskId: null,
        });

        const res = mockRes();
        await deleteDocument(mockReq({ params: { id: 'd1' } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(StorageService.deleteFile).not.toHaveBeenCalled();
        expect(prisma.document.delete).not.toHaveBeenCalled();
    });

    it('staff draft document download par 404 (visibility rule by-id bhi lagta hai)', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({
            id: 'd1',
            clientId: 'c1',
            projectId: null,
            status: 'draft',
            uploadedById: 'staff1',
            name: 'Draft.pdf',
            mimeType: 'application/pdf',
            filePath: 'documents/draft.pdf',
            signedFilePath: null,
        });

        const res = mockRes();
        await downloadPortalDocument(mockReq({ params: { id: 'd1' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(StorageService.getFileStream).not.toHaveBeenCalled();
    });

    it('acceptQuotation invalid signature reject karta hai (koi DB write nahi)', async () => {
        const res = mockRes();
        await acceptQuotation(mockReq({
            params: { id: 'q1' },
            body: { signature: 'javascript:alert(1)', email: 'c@example.com', name: 'Client' },
        }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Invalid signature format' });
        expect(prisma.quotation.update).not.toHaveBeenCalled();
    });

    it('signed file ho to delete par signedFilePath bhi storage se delete hota hai', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({
            id: 'd1',
            clientId: 'c1',
            projectId: null,
            uploadedById: null,
            filePath: 'documents/client.pdf',
            signedFilePath: 'documents/signed.pdf',
            taskId: null,
        });

        const res = mockRes();
        await deleteDocument(mockReq({ params: { id: 'd1' } }), res);

        expect(StorageService.deleteFile).toHaveBeenCalledWith('documents/client.pdf');
        expect(StorageService.deleteFile).toHaveBeenCalledWith('documents/signed.pdf');
        expect(prisma.document.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
    });

    it('client-uploaded document delete ho sakta hai', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({
            id: 'd1',
            clientId: 'c1',
            projectId: null,
            uploadedById: null,
            filePath: 'documents/client.pdf',
            taskId: null,
        });

        const res = mockRes();
        await deleteDocument(mockReq({ params: { id: 'd1' } }), res);

        expect(StorageService.deleteFile).toHaveBeenCalledWith('documents/client.pdf');
        expect(prisma.document.delete).toHaveBeenCalledWith({ where: { id: 'd1' } });
    });
});
