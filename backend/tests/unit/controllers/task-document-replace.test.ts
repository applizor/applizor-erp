import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { StorageService } from '@/services/storage.service';
import { replaceTaskDocument } from '@/controllers/task.controller';

// PM batch item 2: attachment versioning (old file storage me rehta hai, same Document row update).
jest.mock('@/prisma/client', () => ({
    task: { findFirst: jest.fn() },
    document: { findFirst: jest.fn(), update: jest.fn() },
    projectActivity: { create: jest.fn() },
}));
jest.mock('@/services/permission.service', () => ({
    PermissionService: { getPermissionScope: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), deleteFile: jest.fn() },
}));
jest.mock('@/services/notification.service', () => ({
    NotificationService: { emitProjectUpdate: jest.fn() },
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const FILE = {
    buffer: Buffer.from('new-file'),
    originalname: 'new.pdf',
    mimetype: 'application/pdf',
    size: 321,
};

const req = (params: any, file: any = FILE) => ({
    params, file, body: {}, query: {},
    user: { id: 'u1', companyId: 'comp-1', employee: { id: 'emp-1' }, roles: [] },
} as any);

const DOC = {
    id: 'd1',
    taskId: 't1',
    companyId: 'comp-1',
    filePath: 'tasks/t1/old.pdf',
    fileSize: 100,
    mimeType: 'application/pdf',
    version: 2,
    metadata: { source: 'upload', versions: [{ version: 1, filePath: 'tasks/t1/v1.pdf' }] },
};

beforeEach(() => {
    jest.clearAllMocks();
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: true });
    (prisma.task.findFirst as jest.Mock).mockResolvedValue({ id: 't1', projectId: 'p1' });
    (prisma.document.findFirst as jest.Mock).mockResolvedValue({ ...DOC });
    (prisma.document.update as jest.Mock).mockResolvedValue({ id: 'd1', version: 3 });
    (prisma.projectActivity.create as jest.Mock).mockResolvedValue({ id: 'a1' });
    (StorageService.uploadFile as jest.Mock).mockResolvedValue('tasks/t1/new.pdf');
});

describe('POST /api/tasks/:id/documents/:docId/replace', () => {
    it('version increment karta hai aur purana path metadata.versions me preserve hota hai', async () => {
        const res = mockRes();
        await replaceTaskDocument(req({ id: 't1', docId: 'd1' }), res);

        expect(prisma.document.findFirst).toHaveBeenCalledWith({
            where: { id: 'd1', taskId: 't1', companyId: 'comp-1' },
        });
        expect(prisma.document.update).toHaveBeenCalledWith({
            where: { id: 'd1' },
            data: expect.objectContaining({
                filePath: 'tasks/t1/new.pdf',
                fileSize: 321,
                mimeType: 'application/pdf',
                version: { increment: 1 },
                metadata: expect.objectContaining({
                    source: 'upload',
                    versions: [
                        { version: 1, filePath: 'tasks/t1/v1.pdf' },
                        expect.objectContaining({ version: 2, filePath: 'tasks/t1/old.pdf', fileSize: 100, mimeType: 'application/pdf' }),
                    ],
                }),
            }),
        });
        // Purana file storage se delete NAHI hota (audit trail).
        expect(StorageService.deleteFile).not.toHaveBeenCalled();
        expect(res.json).toHaveBeenCalledWith(expect.objectContaining({ id: 'd1', version: 3 }));
    });

    it('doosre task/company ka document 404 (koi update nahi)', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await replaceTaskDocument(req({ id: 't1', docId: 'doc-foreign' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Document not found' });
        expect(prisma.document.update).not.toHaveBeenCalled();
    });

    it('task na mile to 404', async () => {
        (prisma.task.findFirst as jest.Mock).mockResolvedValue(null);

        const res = mockRes();
        await replaceTaskDocument(req({ id: 't-foreign', docId: 'd1' }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.document.findFirst).not.toHaveBeenCalled();
    });

    it('file missing par 400', async () => {
        const res = mockRes();
        await replaceTaskDocument(req({ id: 't1', docId: 'd1' }, null), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.document.update).not.toHaveBeenCalled();
    });

    it('document metadata null ho to bhi versions array sirf purani version se banti hai', async () => {
        (prisma.document.findFirst as jest.Mock).mockResolvedValue({
            ...DOC, version: 1, metadata: null, filePath: 'tasks/t1/first.pdf', fileSize: 10, mimeType: 'text/plain',
        });

        const res = mockRes();
        await replaceTaskDocument(req({ id: 't1', docId: 'd1' }), res);

        const data = (prisma.document.update as jest.Mock).mock.calls[0][0].data;
        expect(data.metadata.versions).toEqual([
            expect.objectContaining({ version: 1, filePath: 'tasks/t1/first.pdf', fileSize: 10, mimeType: 'text/plain' }),
        ]);
    });

    it('update scope na ho to 403 aur koi storage upload nahi', async () => {
        (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: false, owned: false, added: false });

        const res = mockRes();
        await replaceTaskDocument(req({ id: 't1', docId: 'd1' }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
        expect(prisma.document.update).not.toHaveBeenCalled();
    });
});
