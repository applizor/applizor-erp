import { Response } from 'express';
import crypto from 'crypto';
import path from 'path';
import prisma from '../prisma/client';
import { ClientAuthRequest } from '../middleware/client.auth';
import { PortalActor } from '../utils/portal-access';
import { StorageService } from '../services/storage.service';
import { notifyUserEvent } from '../services/notification-preference.service';
import { notifyNewTicket, notifyTicketReply } from '../services/email.service';
import { buildContentDisposition } from '../utils/http';
import { TICKET_ATTACHMENT_DENIED_MIME_TYPES, TICKET_ATTACHMENT_EXTENSIONS } from '../utils/upload';
import {
    addMinutes,
    computeSlaState,
    getActiveSlaPolicy,
    resolveSupportUsers,
} from './ticket.controller';

/**
 * D6-B8: portal ticket endpoints (spec §5.3).
 *
 * Har query par scope `{ companyId, clientId }` (PortalActor se). Portal
 * responses kabhi internal notes/attachments, assignee internals (sirf name)
 * ya SLA policy minutes (sirf due dates) expose nahi karte.
 */

const TICKET_PRIORITIES = ['low', 'medium', 'high', 'urgent'];

const MAX_FILE_SIZE = 10 * 1024 * 1024;
const MAX_FILES_PER_REQUEST = 5;
const MAX_FILES_PER_TICKET = 20;
const MAX_FILE_NAME_LENGTH = 120;

// Download par sirf ye MIME types; baaki octet-stream (§5.2 parity).
const SAFE_DOWNLOAD_MIME_TYPES = new Set([
    'application/pdf',
    'image/png', 'image/jpeg', 'image/webp', 'image/gif',
    'text/plain', 'text/csv', 'text/markdown', 'application/json',
    'application/msword',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.ms-excel',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
]);

const ATTACHMENT_SELECT = { id: true, fileName: true, fileSize: true, mimeType: true } as const;

/** Portal scope: har query par company + client (spec §5.3 / §8.1). */
const portalScope = (actor: PortalActor) => ({ companyId: actor.companyId, clientId: actor.clientId });

const findPortalTicket = (actor: PortalActor, ticketId: string) =>
    prisma.ticket.findFirst({ where: { id: ticketId, ...portalScope(actor) } });

const normalizeStatus = (value: string): string => (value === 'in_progress' ? 'in-progress' : value);

/** §5.2 parity: path separators/control chars strip, extension intact, max 120 chars. */
const sanitizeFileName = (originalName: string): string => {
    const base = path.basename(String(originalName || 'file').replace(/\\/g, '/'));
    const ext = path.extname(base).slice(0, 16).replace(/[^a-zA-Z0-9.]/g, '');
    const stem = base.slice(0, base.length - ext.length)
        .replace(/[\x00-\x1f\x7f]/g, '')
        .replace(/[^a-zA-Z0-9._ -]/g, '_')
        .trim() || 'file';

    return `${stem.slice(0, Math.max(1, MAX_FILE_NAME_LENGTH - ext.length))}${ext}`;
};

const validateTicketFile = (file: Express.Multer.File): string | null => {
    if (!file || !file.size) return 'No file uploaded';
    if (file.size > MAX_FILE_SIZE) return 'File too large (max 10MB)';

    const ext = path.extname(String(file.originalname || '')).slice(1).toLowerCase();
    if (!TICKET_ATTACHMENT_EXTENSIONS.includes(ext)) return 'File type not allowed';
    if (TICKET_ATTACHMENT_DENIED_MIME_TYPES.has((file.mimetype || '').toLowerCase())) return 'File type not allowed';

    return null;
};

const attachmentDto = (ticketId: string, attachment: any) => ({
    id: attachment.id,
    fileName: attachment.fileName,
    fileSize: attachment.fileSize,
    mimeType: attachment.mimeType,
    downloadUrl: `/api/portal/tickets/${ticketId}/attachments/${attachment.id}`,
});

const portalTicketListDto = (ticket: any) => ({
    id: ticket.id,
    subject: ticket.subject,
    priority: ticket.priority,
    status: ticket.status,
    source: ticket.source,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    messageCount: (ticket.messages ?? []).length, // sirf public messages fetch hote hain
    lastMessageAt: ticket.messages?.[0]?.createdAt ?? null,
    resolutionDueAt: ticket.resolutionDueAt ?? null,
    slaState: computeSlaState(ticket),
});

const portalTicketDetailDto = (ticket: any) => ({
    id: ticket.id,
    subject: ticket.subject,
    description: ticket.description,
    priority: ticket.priority,
    status: ticket.status,
    source: ticket.source,
    createdAt: ticket.createdAt,
    updatedAt: ticket.updatedAt,
    resolvedAt: ticket.resolvedAt ?? null,
    firstResponseDueAt: ticket.firstResponseDueAt ?? null,
    resolutionDueAt: ticket.resolutionDueAt ?? null,
    slaState: computeSlaState(ticket),
    clientCreator: ticket.clientMember
        ? { name: ticket.clientMember.name, email: ticket.clientMember.email }
        : ticket.client
            ? { name: ticket.client.name, email: ticket.client.email }
            : null,
    // Assignee ki sirf name - koi email/role/id nahi.
    assignee: ticket.assignee
        ? { name: `${ticket.assignee.firstName ?? ''} ${ticket.assignee.lastName ?? ''}`.trim() }
        : null,
    attachments: (ticket.attachments ?? []).map((attachment: any) => attachmentDto(ticket.id, attachment)),
    messages: (ticket.messages ?? []).map((message: any) => ({
        id: message.id,
        content: message.content,
        senderType: message.senderType,
        senderName: message.sender
            ? `${message.sender.firstName ?? ''} ${message.sender.lastName ?? ''}`.trim()
            : message.clientMember?.name || message.client?.name || null,
        createdAt: message.createdAt,
        attachments: (message.attachments ?? []).map((attachment: any) => attachmentDto(ticket.id, attachment)),
    })),
});

const portalTicketDetailInclude = {
    client: { select: { id: true, name: true, email: true } },
    clientMember: { select: { id: true, name: true, email: true } },
    assignee: { select: { firstName: true, lastName: true } },
    attachments: { where: { messageId: null }, select: ATTACHMENT_SELECT, orderBy: { createdAt: 'asc' } },
    messages: {
        where: { isInternal: false },
        include: {
            sender: { select: { firstName: true, lastName: true } },
            client: { select: { id: true, name: true } },
            clientMember: { select: { id: true, name: true } },
            attachments: { select: ATTACHMENT_SELECT, orderBy: { createdAt: 'asc' } },
        },
        orderBy: { createdAt: 'asc' },
    },
} as const;

// --- List (GET /api/portal/tickets) ---
export const getPortalTickets = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const { status } = req.query as Record<string, unknown>;

        const parsePageValue = (value: unknown, fallback: number): number | null => {
            if (value === undefined || value === '') return fallback;
            const parsed = Number(value);
            return Number.isInteger(parsed) && parsed >= 1 ? parsed : null;
        };
        const page = parsePageValue(req.query.page, 1);
        const pageSize = parsePageValue(req.query.pageSize, 20);
        if (page === null || pageSize === null || pageSize > 100) {
            return res.status(400).json({ error: 'Invalid page or pageSize' });
        }

        const where: any = { ...portalScope(actor) };
        if (typeof status === 'string' && status && status !== 'all') {
            where.status = normalizeStatus(status);
        }

        const [total, rows] = await Promise.all([
            prisma.ticket.count({ where }),
            prisma.ticket.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * pageSize,
                take: pageSize,
                select: {
                    id: true,
                    subject: true,
                    priority: true,
                    status: true,
                    source: true,
                    createdAt: true,
                    updatedAt: true,
                    resolutionDueAt: true,
                    firstResponseDueAt: true,
                    firstRespondedAt: true,
                    firstResponseBreachedAt: true,
                    resolutionBreachedAt: true,
                    // messageCount sirf public messages (internal portal ko kabhi nahi).
                    messages: {
                        where: { isInternal: false },
                        select: { createdAt: true },
                        orderBy: { createdAt: 'desc' },
                    },
                },
            }),
        ]);

        res.json({ data: rows.map(portalTicketListDto), total, page, pageSize });
    } catch (error) {
        console.error('Get Portal Tickets Error:', error);
        res.status(500).json({ error: 'Failed to fetch tickets' });
    }
};

// --- Create (POST /api/portal/tickets) ---
export const createPortalTicket = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const { subject, description, priority, category } = req.body || {};

        if (typeof subject !== 'string' || subject.trim().length === 0) {
            return res.status(400).json({ error: 'Subject is required' });
        }
        if (subject.length < 3 || subject.length > 200) {
            return res.status(400).json({ error: 'Subject must be 3-200 characters' });
        }
        if (typeof description !== 'string' || description.trim().length === 0) {
            return res.status(400).json({ error: 'Description is required' });
        }
        if (description.length > 20000) {
            return res.status(400).json({ error: 'Description must be at most 20000 characters' });
        }
        if (category !== undefined && category !== null && (typeof category !== 'string' || category.length > 50)) {
            return res.status(400).json({ error: 'Invalid category' });
        }
        if (priority !== undefined && !TICKET_PRIORITIES.includes(priority)) {
            return res.status(400).json({ error: 'Invalid priority' });
        }

        const creatorName = (actor.actorType === 'client_member'
            ? req.clientTeamMember?.name
            : req.client?.name) || req.client?.name || 'Client';
        const creatorEmail = (actor.actorType === 'client_member'
            ? req.clientTeamMember?.email
            : req.client?.email) || null;

        const effectivePriority = priority || 'medium';
        const createdAt = new Date();
        const slaPolicy = await getActiveSlaPolicy(actor.companyId, effectivePriority);

        const ticket = await prisma.ticket.create({
            data: {
                companyId: actor.companyId,
                subject,
                description,
                priority: effectivePriority,
                category: category || 'General',
                status: 'open',
                source: 'portal',
                createdById: null,
                clientId: actor.clientId,
                clientMemberId: actor.actorType === 'client_member' ? actor.memberId ?? null : null,
                createdAt,
                firstResponseDueAt: slaPolicy ? addMinutes(createdAt, slaPolicy.firstResponseMinutes) : null,
                resolutionDueAt: slaPolicy ? addMinutes(createdAt, slaPolicy.resolutionMinutes) : null,
            },
        });

        // Support users ko notify (staff create jaisa §7).
        try {
            const supportUsers = await resolveSupportUsers(actor.companyId);
            for (const agent of supportUsers) {
                await notifyUserEvent(agent.id, 'ticket_created', {
                    title: `New Ticket: ${ticket.subject}`,
                    message: `${creatorName} created a support ticket from the client portal.`,
                    link: `/helpdesk/${ticket.id}`,
                    emailSender: agent.email
                        ? (email) => notifyNewTicket(ticket, creatorName, email)
                        : undefined,
                });
            }
            if (supportUsers.length === 0) {
                const supportEmail = process.env.SUPPORT_EMAIL || process.env.EMAIL_FROM || '';
                if (supportEmail) await notifyNewTicket(ticket, creatorName, supportEmail);
            }
        } catch (emailError) {
            console.error('Failed to send portal ticket email:', emailError);
        }

        return res.status(201).json({
            ...portalTicketDetailDto(ticket),
            clientCreator: { name: creatorName, email: creatorEmail },
        });
    } catch (error) {
        console.error('Create Portal Ticket Error:', error);
        res.status(500).json({ error: 'Failed to create ticket' });
    }
};

// --- Detail (GET /api/portal/tickets/:id) ---
export const getPortalTicketById = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;

        const ticket = await prisma.ticket.findFirst({
            where: { id: req.params.id, ...portalScope(actor) },
            include: portalTicketDetailInclude,
        });
        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

        res.json(portalTicketDetailDto(ticket));
    } catch (error) {
        console.error('Get Portal Ticket Error:', error);
        res.status(500).json({ error: 'Failed to fetch ticket' });
    }
};

// --- Reply (POST /api/portal/tickets/:id/reply) ---
export const replyPortalTicket = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const { id } = req.params;
        const { content, isInternal } = req.body || {};

        const ticket = await prisma.ticket.findFirst({
            where: { id, ...portalScope(actor) },
            include: {
                creator: { select: { id: true, email: true } },
                assignee: { select: { id: true, email: true } },
            },
        });
        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

        // Portal se internal notes kabhi nahi (§8.7 - API level par reject).
        if (isInternal !== undefined) {
            return res.status(400).json({ error: 'Internal notes are not allowed' });
        }
        if (typeof content !== 'string' || content.trim().length === 0) {
            return res.status(400).json({ error: 'Message content is required' });
        }
        if (content.length > 20000) {
            return res.status(400).json({ error: 'Message content must be at most 20000 characters' });
        }

        const senderType = actor.actorType === 'client_member' ? 'client_member' : 'client';
        const message = await prisma.$transaction(async (tx) => {
            const created = await tx.ticketMessage.create({
                data: {
                    ticketId: id,
                    senderId: null,
                    senderType,
                    clientId: actor.clientId,
                    clientMemberId: senderType === 'client_member' ? actor.memberId ?? null : null,
                    content,
                    isInternal: false,
                },
            });
            await tx.ticket.update({ where: { id }, data: { updatedAt: new Date() } });
            return created;
        });

        // Assignee + staff creator ko notify (§7) - staff link, staff reply email.
        try {
            const recipients = new Map<string, { id: string; email: string }>();
            for (const candidate of [ticket.assignee, ticket.creator]) {
                if (candidate && !recipients.has(candidate.id)) recipients.set(candidate.id, candidate);
            }

            for (const recipient of recipients.values()) {
                await notifyUserEvent(recipient.id, 'ticket_reply', {
                    title: `New client reply on ticket: ${ticket.subject}`,
                    message: `Client replied to ticket #${ticket.id.slice(0, 8)}.`,
                    link: `/helpdesk/${ticket.id}`,
                    emailSender: recipient.email
                        ? (email) => notifyTicketReply(ticket, message, email)
                        : undefined,
                });
            }
        } catch (emailError) {
            console.error('Failed to send portal reply email:', emailError);
        }

        res.json({
            id: message.id,
            content: message.content,
            senderType: message.senderType,
            createdAt: message.createdAt,
        });
    } catch (error) {
        console.error('Reply Portal Ticket Error:', error);
        res.status(500).json({ error: 'Failed to add reply' });
    }
};

// --- Attachments (POST/GET /api/portal/tickets/:id/attachments*) ---
export const uploadPortalTicketAttachments = async (req: ClientAuthRequest, res: Response) => {
    const actor = req.portalActor!;
    const { id } = req.params;
    const files = (Array.isArray(req.files) ? req.files : []) as Express.Multer.File[];

    try {
        const ticket = await findPortalTicket(actor, id);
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
            // Sirf is ticket ka PUBLIC message - internal message id bhi "not belong" jaisa 404/400.
            const message = await prisma.ticketMessage.findFirst({
                where: { id: messageId, ticketId: id, isInternal: false },
                select: { id: true },
            });
            if (!message) return res.status(400).json({ error: 'Message does not belong to this ticket' });
        }

        const uploaded: Array<{ fileName: string; filePath: string; fileSize: number; mimeType: string }> = [];
        try {
            for (const file of files) {
                const safeName = sanitizeFileName(file.originalname);
                const storageKey = `tickets/${id}/${crypto.randomUUID()}-${safeName}`;
                const filePath = await StorageService.uploadFile(file.buffer, storageKey, file.mimetype, actor.companyId);
                uploaded.push({
                    fileName: file.originalname,
                    filePath,
                    fileSize: file.size,
                    mimeType: file.mimetype,
                });
            }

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
                            companyId: actor.companyId,
                            ticketId: id,
                            messageId: messageId || null,
                            fileName: item.fileName,
                            filePath: item.filePath,
                            fileSize: item.fileSize,
                            mimeType: item.mimeType,
                            uploadedById: null, // portal uploader staff user nahi hai
                        },
                    }));
                }
                return rows;
            });

            return res.status(201).json({
                attachments: created.map((row) => attachmentDto(id, row)),
            });
        } catch (uploadError: any) {
            for (const item of uploaded) {
                try {
                    await StorageService.deleteFile(item.filePath, actor.companyId);
                } catch { /* best effort */ }
            }
            if (uploadError?.statusCode === 400) {
                return res.status(400).json({ error: uploadError.message });
            }
            console.error('Portal Ticket Attachment Upload Error:', uploadError);
            return res.status(500).json({ error: 'Failed to upload attachment' });
        }
    } catch (error) {
        console.error('Upload Portal Ticket Attachments Error:', error);
        return res.status(500).json({ error: 'Failed to upload attachment' });
    }
};

export const downloadPortalTicketAttachment = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const { id, attachmentId } = req.params;

        const ticket = await findPortalTicket(actor, id);
        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

        const attachment = await prisma.ticketAttachment.findFirst({
            where: { id: attachmentId, ticketId: id, companyId: actor.companyId },
            include: { message: { select: { isInternal: true } } },
        });
        // Internal message attachment portal ke liye kabhi nahi (404, no leak).
        if (!attachment || attachment.message?.isInternal) {
            return res.status(404).json({ error: 'Attachment not found' });
        }

        const stream = await StorageService.getFileStream(attachment.filePath, actor.companyId);
        if (!stream) return res.status(404).json({ error: 'Attachment not found' });

        const storedMime = (attachment.mimeType || '').toLowerCase();
        res.setHeader('Content-Type', SAFE_DOWNLOAD_MIME_TYPES.has(storedMime) ? storedMime : 'application/octet-stream');
        res.setHeader('Content-Disposition', buildContentDisposition(attachment.fileName));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'private, no-store');

        return stream.pipe(res);
    } catch (error) {
        console.error('Download Portal Ticket Attachment Error:', error);
        return res.status(500).json({ error: 'Failed to download attachment' });
    }
};
