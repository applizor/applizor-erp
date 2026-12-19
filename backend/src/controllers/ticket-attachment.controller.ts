import { Response } from 'express';
import crypto from 'crypto';
import path from 'path';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { buildContentDisposition } from '../utils/http';
import { TICKET_ATTACHMENT_DENIED_MIME_TYPES, TICKET_ATTACHMENT_EXTENSIONS } from '../utils/upload';
import { canViewInternalNotes } from './ticket.controller';

/**
 * D6-B4: staff ticket attachments (spec §5.2 / §6.4 / §8).
 *
 * Files hamesha private rehti hain - koi direct storage URL expose nahi hota.
 * Download/delete pehle ticket par wahi scope check karte hain jo detail par hai,
 * phir internal-message attachment ke liye §3.2 visibility.
 */

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_FILES_PER_REQUEST = 5;
const MAX_FILES_PER_TICKET = 20;
const MAX_FILE_NAME_LENGTH = 120;

// Download par sirf ye MIME types serve hote hain; baaki octet-stream.
const SAFE_DOWNLOAD_MIME_TYPES = new Set([
    'application/pdf',
    'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'text/plain', 'text/csv', 'text/markdown', 'application/json',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

/** Path separators aur control chars strip; extension intact; max 120 chars (§6.4). */
const sanitizeFileName = (originalName: string): string => {
    const base = path.basename(String(originalName || 'file').replace(/\\/g, '/'));
    const ext = path.extname(base).slice(0, 16).replace(/[^a-zA-Z0-9.]/g, '');
    const stem = base.slice(0, base.length - ext.length)
        .replace(/[\x00-\x1f\x7f]/g, '')
        .replace(/[^a-zA-Z0-9._ -]/g, '_')
        .trim() || 'file';

    return `${stem.slice(0, Math.max(1, MAX_FILE_NAME_LENGTH - ext.length))}${ext}`;
};

/** Per-file validation; null = OK, warna exact error message (§5.6). */
const validateTicketFile = (file: Express.Multer.File): string | null => {
    if (!file || !file.size) return 'No file uploaded'; // zero-byte reject (§6.4)
    if (file.size > MAX_FILE_SIZE) return 'File too large (max 10MB)';

    const ext = path.extname(String(file.originalname || '')).slice(1).toLowerCase();
    if (!TICKET_ATTACHMENT_EXTENSIONS.includes(ext)) return 'File type not allowed';
    if (TICKET_ATTACHMENT_DENIED_MIME_TYPES.has((file.mimetype || '').toLowerCase())) return 'File type not allowed';

    return null;
};

/** Ticket scope: wahi where clause jo list/detail par hai (§5.1 line 273). */
const findScopedTicket = async (user: any, ticketId: string, action: 'read' | 'update') => {
    const scopeFilter = await PermissionService.getScopedWhereClause(
        user,
        'Ticket',
        action,
        'Ticket',
        'createdById',
        'assignedToId'
    );

    return prisma.ticket.findFirst({
        where: { AND: [{ id: ticketId, companyId: user.companyId }, scopeFilter] },
    });
};

// --- Upload (POST /api/tickets/:id/attachments) ---
export const uploadTicketAttachments = async (req: AuthRequest, res: Response) => {
    const user = req.user!;
    const { id } = req.params;
    const files = (Array.isArray(req.files) ? req.files : []) as Express.Multer.File[];

    try {
        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const ticket = await findScopedTicket(user, id, 'read');
        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

        if (files.length === 0) return res.status(400).json({ error: 'No file uploaded' });
        if (files.length > MAX_FILES_PER_REQUEST) {
            return res.status(400).json({ error: 'Attachment limit reached for this ticket' });
        }

        for (const file of files) {
            const validationError = validateTicketFile(file);
            if (validationError) return res.status(400).json({ error: validationError });
        }

        const messageId = req.body?.messageId ? String(req.body.messageId) : undefined;
        if (messageId) {
            const message = await prisma.ticketMessage.findFirst({
                where: { id: messageId, ticketId: id },
                select: { id: true },
            });
            if (!message) return res.status(400).json({ error: 'Message does not belong to this ticket' });
        }

        const uploaded: Array<{ fileName: string; filePath: string; fileSize: number; mimeType: string }> = [];
        try {
            for (const file of files) {
                const safeName = sanitizeFileName(file.originalname);
                // StorageService companyId/ prefix khud lagata hai.
                const storageKey = `tickets/${id}/${crypto.randomUUID()}-${safeName}`;
                const filePath = await StorageService.uploadFile(file.buffer, storageKey, file.mimetype, user.companyId);
                uploaded.push({
                    fileName: file.originalname,
                    filePath,
                    fileSize: file.size,
                    mimeType: file.mimetype,
                });
            }

            // Count + insert ek transaction me (§6.4); race par max ek request aage nikal sakti hai.
            const created = await prisma.$transaction(async (tx) => {
                const existing = await tx.ticketAttachment.count({ where: { ticketId: id } });
                if (existing + uploaded.length > MAX_FILES_PER_TICKET) {
                    const limitError: any = new Error('Attachment limit reached for this ticket');
                    limitError.statusCode = 400;
                    throw limitError;
                }

                const rows = [];
                for (const item of uploaded) {
                    rows.push(await tx.ticketAttachment.create({
                        data: {
                            companyId: user.companyId,
                            ticketId: id,
                            messageId: messageId || null,
                            fileName: item.fileName,
                            filePath: item.filePath,
                            fileSize: item.fileSize,
                            mimeType: item.mimeType,
                            uploadedById: user.id,
                        },
                    }));
                }
                return rows;
            });

            return res.status(201).json({
                attachments: created.map((row) => ({
                    id: row.id,
                    fileName: row.fileName,
                    fileSize: row.fileSize,
                    mimeType: row.mimeType,
                    messageId: row.messageId,
                    createdAt: row.createdAt,
                    downloadUrl: `/api/tickets/${id}/attachments/${row.id}`,
                })),
            });
        } catch (uploadError: any) {
            // Partial failure: pehle upload ho chuki objects delete karo.
            for (const item of uploaded) {
                try {
                    await StorageService.deleteFile(item.filePath, user.companyId);
                } catch { /* best effort */ }
            }
            if (uploadError?.statusCode === 400) {
                return res.status(400).json({ error: uploadError.message });
            }
            console.error('Ticket Attachment Upload Error:', uploadError);
            return res.status(500).json({ error: 'Failed to upload attachment' });
        }
    } catch (error) {
        console.error('Upload Ticket Attachments Error:', error);
        return res.status(500).json({ error: 'Failed to upload attachment' });
    }
};

/** Attachment fetch jo ticket scope + company + internal visibility check karta hai. */
const findAccessibleAttachment = async (user: any, ticketId: string, attachmentId: string) => {
    const ticket = await findScopedTicket(user, ticketId, 'read');
    if (!ticket) return { ticket: null, attachment: null };

    const attachment = await prisma.ticketAttachment.findFirst({
        where: { id: attachmentId, ticketId, companyId: user.companyId },
        include: { message: { select: { isInternal: true } } },
    });
    if (!attachment) return { ticket, attachment: null };
    if (attachment.message?.isInternal && !canViewInternalNotes(user, ticket)) {
        return { ticket, attachment: null };
    }
    return { ticket, attachment };
};

// --- Download (GET /api/tickets/:id/attachments/:attachmentId) ---
export const downloadTicketAttachment = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { id, attachmentId } = req.params;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { ticket, attachment } = await findAccessibleAttachment(user, id, attachmentId);
        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
        if (!attachment) return res.status(404).json({ error: 'Attachment not found' });

        const stream = await StorageService.getFileStream(attachment.filePath, user.companyId);
        // Missing storage object kabhi raw S3 error nahi - 404 (§6.4).
        if (!stream) return res.status(404).json({ error: 'Attachment not found' });

        const storedMime = (attachment.mimeType || '').toLowerCase();
        res.setHeader('Content-Type', SAFE_DOWNLOAD_MIME_TYPES.has(storedMime) ? storedMime : 'application/octet-stream');
        res.setHeader('Content-Disposition', buildContentDisposition(attachment.fileName));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');

        return stream.pipe(res);
    } catch (error) {
        console.error('Download Ticket Attachment Error:', error);
        return res.status(500).json({ error: 'Failed to download attachment' });
    }
};

// --- Delete (DELETE /api/tickets/:id/attachments/:attachmentId) ---
export const deleteTicketAttachment = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { id, attachmentId } = req.params;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const { ticket, attachment } = await findAccessibleAttachment(user, id, attachmentId);
        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });
        if (!attachment) return res.status(404).json({ error: 'Attachment not found' });

        // Uploader ya Ticket.update wala delete kar sakta hai (§5.2).
        if (attachment.uploadedById !== user.id && !PermissionService.hasBasicPermission(user, 'Ticket', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        await prisma.ticketAttachment.delete({ where: { id: attachment.id } });
        await StorageService.deleteFile(attachment.filePath, user.companyId);

        return res.status(204).send();
    } catch (error) {
        console.error('Delete Ticket Attachment Error:', error);
        return res.status(500).json({ error: 'Failed to delete attachment' });
    }
};
