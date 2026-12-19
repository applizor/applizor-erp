import prisma from '@/prisma/client';
import { PermissionService } from '@/services/permission.service';
import { StorageService } from '@/services/storage.service';
import {
    deleteTicketAttachment,
    downloadTicketAttachment,
    uploadTicketAttachments,
} from '@/controllers/ticket-attachment.controller';

// D6-B4: staff ticket attachments (§5.2) - scope, internal visibility, caps,
// allowlist/deny-list, private download headers, storage cleanup.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        ticket: { findFirst: jest.fn() },
        ticketMessage: { findFirst: jest.fn() },
        ticketAttachment: { findFirst: jest.fn(), delete: jest.fn() },
        $transaction: jest.fn(),
    },
}));

jest.mock('@/services/permission.service', () => ({
    PermissionService: {
        hasBasicPermission: jest.fn(),
        getScopedWhereClause: jest.fn(),
        getPermissionScope: jest.fn(),
    },
}));

jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), getFileStream: jest.fn(), deleteFile: jest.fn() },
}));

jest.mock('@/services/notification.service', () => ({ NotificationService: {} }));
jest.mock('@/services/notification-preference.service', () => ({ notifyUserEvent: jest.fn() }));
jest.mock('@/services/email.service', () => ({ notifyNewTicket: jest.fn(), notifyTicketReply: jest.fn() }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    res.setHeader = jest.fn();
    res.send = jest.fn().mockReturnValue(res);
    return res;
};

const USER = { id: 'user-1', companyId: 'comp-1', roles: [] };
const req = (overrides: any = {}) => ({
    user: USER,
    params: { id: 'ticket-1' },
    body: {},
    files: [],
    ...overrides,
} as any);

const setPermissions = ({ read = true, update = true, scopeAll = true } = {}) => {
    (PermissionService.hasBasicPermission as jest.Mock).mockImplementation(
        (_user: any, _module: string, action: string) => {
            if (action === 'read') return read;
            if (action === 'update') return update;
            return false;
        }
    );
    (PermissionService.getPermissionScope as jest.Mock).mockReturnValue({ all: scopeAll, owned: false, added: false });
};

const pdfFile = (overrides: any = {}) => ({
    originalname: 'invoice.pdf',
    mimetype: 'application/pdf',
    size: 1234,
    buffer: Buffer.from('pdf'),
    ...overrides,
});

let tx: any;

beforeEach(() => {
    setPermissions();
    (PermissionService.getScopedWhereClause as jest.Mock).mockResolvedValue({ companyId: 'comp-1' });
    (prisma.ticket.findFirst as jest.Mock).mockResolvedValue({ id: 'ticket-1', companyId: 'comp-1', assignedToId: null });
    (prisma.ticketMessage.findFirst as jest.Mock).mockResolvedValue({ id: 'msg-1' });
    (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(null);
    (prisma.ticketAttachment.delete as jest.Mock).mockResolvedValue({ id: 'att-1' });
    (StorageService.uploadFile as jest.Mock).mockResolvedValue('https://s3.example/comp-1/tickets/ticket-1/uuid-invoice.pdf');
    (StorageService.deleteFile as jest.Mock).mockResolvedValue(undefined);
    (StorageService.getFileStream as jest.Mock).mockResolvedValue({ pipe: jest.fn() });

    let sequence = 0;
    tx = {
        ticketAttachment: {
            count: jest.fn().mockResolvedValue(0),
            create: jest.fn().mockImplementation(async ({ data }: any) => ({
                id: `att-${++sequence}`,
                ...data,
                createdAt: new Date('2026-12-19T10:00:00Z'),
            })),
        },
    };
    (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
});

// ---------------------------------------------------------------------------
// Upload
// ---------------------------------------------------------------------------

describe('uploadTicketAttachments', () => {
    it('read permission ke bina 403', async () => {
        setPermissions({ read: false });
        const res = mockRes();

        await uploadTicketAttachments(req({ files: [pdfFile()] }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
    });

    it('scope ke bahar ticket 404', async () => {
        (prisma.ticket.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await uploadTicketAttachments(req({ files: [pdfFile()] }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Ticket not found' });
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
    });

    it('koi file nahi → 400 No file uploaded', async () => {
        const res = mockRes();

        await uploadTicketAttachments(req({ files: [] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'No file uploaded' });
    });

    it.each([
        ['zero-byte', pdfFile({ size: 0 }), 'No file uploaded'],
        ['10MB se bada', pdfFile({ size: 10 * 1024 * 1024 + 1 }), 'File too large (max 10MB)'],
        ['disallowed extension', pdfFile({ originalname: 'run.exe' }), 'File type not allowed'],
        ['denied mime', pdfFile({ originalname: 'page.txt', mimetype: 'text/html' }), 'File type not allowed'],
    ])('%s → 400 %s', async (_label, file, message) => {
        const res = mockRes();

        await uploadTicketAttachments(req({ files: [file] }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: message });
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
    });

    it('dusre ticket ka messageId → 400 Message does not belong to this ticket', async () => {
        (prisma.ticketMessage.findFirst as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await uploadTicketAttachments(req({ files: [pdfFile()], body: { messageId: 'msg-other' } }), res);

        expect(prisma.ticketMessage.findFirst).toHaveBeenCalledWith({
            where: { id: 'msg-other', ticketId: 'ticket-1' },
            select: { id: true },
        });
        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Message does not belong to this ticket' });
        expect(StorageService.uploadFile).not.toHaveBeenCalled();
    });

    it('success: storage key uuid-safe hai, row company-scoped banti hai, 201 DTO milta hai', async () => {
        const res = mockRes();

        await uploadTicketAttachments(req({ files: [pdfFile()], body: { messageId: 'msg-1' } }), res);

        expect(StorageService.uploadFile).toHaveBeenCalledWith(
            expect.any(Buffer),
            expect.stringMatching(/^tickets\/ticket-1\/[0-9a-f-]{36}-invoice\.pdf$/),
            'application/pdf',
            'comp-1'
        );
        expect(tx.ticketAttachment.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                companyId: 'comp-1',
                ticketId: 'ticket-1',
                messageId: 'msg-1',
                fileName: 'invoice.pdf',
                fileSize: 1234,
                mimeType: 'application/pdf',
                uploadedById: 'user-1',
            }),
        });
        expect(res.status).toHaveBeenCalledWith(201);
        expect(res.json).toHaveBeenCalledWith({
            attachments: [expect.objectContaining({
                id: 'att-1',
                fileName: 'invoice.pdf',
                messageId: 'msg-1',
                downloadUrl: '/api/tickets/ticket-1/attachments/att-1',
            })],
        });
    });

    it('per-ticket cap (20) cross hone par 400 aur uploaded objects delete hote hain', async () => {
        tx.ticketAttachment.count.mockResolvedValue(19);
        const res = mockRes();

        await uploadTicketAttachments(req({
            files: [pdfFile(), pdfFile({ originalname: 'second.pdf' })],
        }), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(res.json).toHaveBeenCalledWith({ error: 'Attachment limit reached for this ticket' });
        expect(StorageService.deleteFile).toHaveBeenCalledTimes(2);
        expect(tx.ticketAttachment.create).not.toHaveBeenCalled();
    });

    it('partial storage failure par pehle upload hui file delete hoti hai aur 500 milta hai', async () => {
        (StorageService.uploadFile as jest.Mock)
            .mockResolvedValueOnce('https://s3.example/comp-1/tickets/ticket-1/first.pdf')
            .mockRejectedValueOnce(new Error('S3 down'));
        const res = mockRes();

        await uploadTicketAttachments(req({
            files: [pdfFile(), pdfFile({ originalname: 'second.pdf' })],
        }), res);

        expect(StorageService.deleteFile).toHaveBeenCalledWith(
            'https://s3.example/comp-1/tickets/ticket-1/first.pdf',
            'comp-1'
        );
        expect(res.status).toHaveBeenCalledWith(500);
        expect(res.json).toHaveBeenCalledWith({ error: 'Failed to upload attachment' });
        expect(tx.ticketAttachment.create).not.toHaveBeenCalled();
    });
});

// ---------------------------------------------------------------------------
// Download
// ---------------------------------------------------------------------------

describe('downloadTicketAttachment', () => {
    const attachment = (overrides: any = {}) => ({
        id: 'att-1',
        ticketId: 'ticket-1',
        companyId: 'comp-1',
        fileName: 'invoice.pdf',
        filePath: 'comp-1/tickets/ticket-1/uuid-invoice.pdf',
        mimeType: 'application/pdf',
        uploadedById: 'user-1',
        message: null,
        ...overrides,
    });

    it('unknown attachment 404', async () => {
        const res = mockRes();

        await downloadTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-x' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Attachment not found' });
    });

    it('internal message ki attachment bina visibility 404 (existence leak nahi)', async () => {
        setPermissions({ update: false });
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(attachment({ message: { isInternal: true } }));
        const res = mockRes();

        await downloadTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Attachment not found' });
        expect(StorageService.getFileStream).not.toHaveBeenCalled();
    });

    it('safe headers ke saath stream karta hai (internal visible to update-all)', async () => {
        const stream = { pipe: jest.fn() };
        (StorageService.getFileStream as jest.Mock).mockResolvedValue(stream);
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(attachment({ message: { isInternal: true } }));
        const res = mockRes();

        await downloadTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/pdf');
        expect(res.setHeader).toHaveBeenCalledWith(
            'Content-Disposition',
            expect.stringContaining('attachment; filename="invoice.pdf"')
        );
        expect(res.setHeader).toHaveBeenCalledWith('X-Content-Type-Options', 'nosniff');
        expect(res.setHeader).toHaveBeenCalledWith('Cache-Control', 'private, no-store');
        expect(stream.pipe).toHaveBeenCalledWith(res);
    });

    it('non-allowlisted stored MIME octet-stream ban jata hai', async () => {
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(attachment({ mimeType: 'text/html' }));
        const res = mockRes();

        await downloadTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'application/octet-stream');
    });

    it('missing storage object 404 deta hai (raw S3 error nahi)', async () => {
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(attachment());
        (StorageService.getFileStream as jest.Mock).mockResolvedValue(null);
        const res = mockRes();

        await downloadTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Attachment not found' });
    });
});

// ---------------------------------------------------------------------------
// Delete
// ---------------------------------------------------------------------------

describe('deleteTicketAttachment', () => {
    const attachment = (overrides: any = {}) => ({
        id: 'att-1',
        ticketId: 'ticket-1',
        companyId: 'comp-1',
        fileName: 'invoice.pdf',
        filePath: 'comp-1/tickets/ticket-1/uuid-invoice.pdf',
        mimeType: 'application/pdf',
        uploadedById: 'user-1',
        message: null,
        ...overrides,
    });

    it('uploader delete kar sakta hai: row + storage object, 204', async () => {
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(attachment());
        const res = mockRes();

        await deleteTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(prisma.ticketAttachment.delete).toHaveBeenCalledWith({ where: { id: 'att-1' } });
        expect(StorageService.deleteFile).toHaveBeenCalledWith('comp-1/tickets/ticket-1/uuid-invoice.pdf', 'comp-1');
        expect(res.status).toHaveBeenCalledWith(204);
    });

    it('non-uploader bina Ticket.update 403', async () => {
        setPermissions({ update: false });
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(attachment({ uploadedById: 'someone-else' }));
        const res = mockRes();

        await deleteTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(res.status).toHaveBeenCalledWith(403);
        expect(prisma.ticketAttachment.delete).not.toHaveBeenCalled();
    });

    it('non-uploader Ticket.update ke saath delete kar sakta hai', async () => {
        (prisma.ticketAttachment.findFirst as jest.Mock).mockResolvedValue(attachment({ uploadedById: 'someone-else' }));
        const res = mockRes();

        await deleteTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-1' } }), res);

        expect(prisma.ticketAttachment.delete).toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(204);
    });

    it('dusri company/ticket ka attachment 404', async () => {
        const res = mockRes();

        await deleteTicketAttachment(req({ params: { id: 'ticket-1', attachmentId: 'att-x' } }), res);

        expect(res.status).toHaveBeenCalledWith(404);
        expect(res.json).toHaveBeenCalledWith({ error: 'Attachment not found' });
        expect(prisma.ticketAttachment.delete).not.toHaveBeenCalled();
    });
});
