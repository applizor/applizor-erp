import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { NotificationService } from '../services/notification.service';
import { notifyUserEvent } from '../services/notification-preference.service';
import { notifyNewTicket, notifyTicketReply } from '../services/email.service';

/**
 * Helpdesk ko dekhnay wale users (assignee/support): company-scoped roles
 * jinke paas Ticket update scope 'all' ya 'added' hai.
 */
const resolveSupportUsers = async (companyId: string, excludeUserId?: string) => {
    return prisma.user.findMany({
        where: {
            companyId,
            isActive: true,
            ...(excludeUserId ? { id: { not: excludeUserId } } : {}),
            roles: {
                some: {
                    role: {
                        permissions: {
                            some: { module: 'Ticket', updateLevel: { in: ['all', 'added'] } },
                        },
                    },
                },
            },
        },
        select: { id: true, email: true },
    });
};

/**
 * Helpdesk Ticket Controller (Enhanced)
 * Supports: Tickets, Replies (Thread), Status Workflow, Permissions
 */

// --- 1. Create Ticket ---
export const createTicket = async (req: AuthRequest, res: Response) => {
    try {
        const { subject, description, priority, category } = req.body;
        const user = req.user!;

        // Permission Check
        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'create')) {
            return res.status(403).json({ error: 'Access denied: Cannot create tickets' });
        }

        const ticket = await prisma.ticket.create({
            data: {
                companyId: user.companyId,
                subject,
                description,
                priority: priority || 'medium',
                category: category || 'General',
                status: 'open',
                createdById: user.id
            }
        });

        // Notify Support (preference-aware in-app + email; fallback env address jab koi support user na ho)
        try {
            const supportUsers = await resolveSupportUsers(user.companyId, user.id);
            for (const agent of supportUsers) {
                await notifyUserEvent(agent.id, 'ticket_created', {
                    title: `New Ticket: ${ticket.subject}`,
                    message: `${user.firstName} ${user.lastName} created a support ticket.`,
                    link: `/helpdesk/${ticket.id}`,
                    emailSender: agent.email
                        ? (email) => notifyNewTicket(ticket, `${user.firstName} ${user.lastName}`, email)
                        : undefined,
                });
            }
            if (supportUsers.length === 0) {
                const supportEmail = process.env.SUPPORT_EMAIL || process.env.EMAIL_FROM || '';
                if (supportEmail) {
                    await notifyNewTicket(ticket, `${user.firstName} ${user.lastName}`, supportEmail);
                }
            }
        } catch (emailError) {
            console.error('Failed to send new ticket email:', emailError);
        }

        res.status(201).json(ticket);
    } catch (error) {
        console.error('Create Ticket Error:', error);
        res.status(500).json({ error: 'Failed to create ticket' });
    }
};

// --- 2. Get Tickets (with filters) ---
export const getTickets = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user!;
        const { status, priority, mine } = req.query;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const where: any = {
            companyId: user.companyId
        };

        if (status && status !== 'all') where.status = String(status);
        if (priority) where.priority = String(priority);

        // Scope Filter (Own vs All)
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user,
            'Ticket',
            'read',
            'Ticket',
            'createdById',
            'assignedToId'
        );

        const tickets = await prisma.ticket.findMany({
            where: {
                AND: [
                    where,
                    scopeFilter
                ]
            },
            include: {
                creator: { select: { id: true, firstName: true, lastName: true, email: true } },
                assignee: { select: { id: true, firstName: true, lastName: true } },
                _count: { select: { messages: true } }
            },
            orderBy: { createdAt: 'desc' }
        });

        res.json(tickets);
    } catch (error) {
        console.error('Get Tickets Error:', error);
        res.status(500).json({ error: 'Failed to fetch tickets' });
    }
};

// --- 3. Get Single Ticket (with Messages) ---
export const getTicketById = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user!;

        // We check read permission first
        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const ticket = await prisma.ticket.findFirst({
            where: { id, companyId: user.companyId },
            include: {
                creator: { select: { id: true, firstName: true, lastName: true } },
                assignee: { select: { id: true, firstName: true, lastName: true } },
                messages: {
                    include: {
                        sender: { select: { id: true, firstName: true, lastName: true } }
                    },
                    orderBy: { createdAt: 'asc' }
                }
            }
        });

        if (!ticket) return res.status(404).json({ error: 'Ticket not found' });

        // Verify ownership/scope if strictly private (Optional: PermissionService handles list filtering, but direct access needs check too)
        // For now, assuming if list permission passes, direct access is okay or we rely on 'read' check above.
        // Ideally, we re-verify scope:
        // if (ticket.companyId !== user.companyId) return 403;

        res.json(ticket);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch ticket' });
    }
};

// --- 4. Update Ticket (Status, Assignee) ---
const TICKET_UPDATABLE_FIELDS = ['subject', 'description', 'priority', 'status', 'category', 'assignedToId'] as const;

export const updateTicket = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const body = req.body || {};
        const user = req.user!;

        if (!PermissionService.hasBasicPermission(user, 'Ticket', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        const existing = await prisma.ticket.findFirst({
            where: { id, companyId: user.companyId }
        });
        if (!existing) return res.status(404).json({ error: 'Ticket not found' });

        // Mass-assignment band: sirf whitelisted fields.
        const data: Record<string, any> = {};
        for (const field of TICKET_UPDATABLE_FIELDS) {
            if (body[field] === undefined) continue;
            if (field !== 'assignedToId' && typeof body[field] !== 'string') {
                return res.status(400).json({ error: `Invalid value for ${field}` });
            }
            data[field] = body[field];
        }

        if (data.assignedToId !== undefined) {
            if (data.assignedToId === null || data.assignedToId === '') {
                data.assignedToId = null;
            } else {
                if (typeof data.assignedToId !== 'string') {
                    return res.status(400).json({ error: 'Invalid assignee' });
                }
                const assignee = await prisma.user.findFirst({
                    where: { id: data.assignedToId, companyId: user.companyId },
                    select: { id: true }
                });
                if (!assignee) return res.status(400).json({ error: 'Assignee not found in this company' });
            }
        }

        if (Object.keys(data).length === 0) return res.json(existing);

        const ticket = await prisma.ticket.update({
            where: { id },
            data
        });

        res.json(ticket);
    } catch (error) {
        console.error('Update Ticket Error:', error);
        res.status(500).json({ error: 'Failed to update ticket' });
    }
};

// --- 5. Add Reply (Thread) ---
export const addReply = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { content, isInternal } = req.body;
        const user = req.user!;

        // Any user who can READ the ticket can likely reply (requester or agent)
        // Or we enforce 'update' permission? Usually 'read' is enough to comment for requester.
        // Let's assume if you can see it, you can reply.

        // Verify ticket belongs to user's company
        const ticketExists = await prisma.ticket.findFirst({
            where: { id, companyId: user.companyId }
        });
        if (!ticketExists) return res.status(404).json({ error: 'Ticket not found' });

        const message = await prisma.ticketMessage.create({
            data: {
                ticketId: id,
                senderId: user.id,
                content,
                isInternal: isInternal || false
            },
            include: {
                sender: { select: { id: true, firstName: true, lastName: true } }
            }
        });

        // Optionally update ticket updated_at
        await prisma.ticket.update({
            where: { id },
            data: { updatedAt: new Date() }
        });

        // Notify relevant party (preference-aware; sender ko chhod kar creator + assignee)
        try {
            const ticket = await prisma.ticket.findUnique({
                where: { id },
                include: {
                    creator: { select: { id: true, email: true, firstName: true } },
                    assignee: { select: { id: true, email: true, firstName: true } }
                }
            });

            if (ticket) {
                const recipients = new Map<string, { id: string; email: string; firstName: string }>();
                for (const candidate of [ticket.creator, ticket.assignee]) {
                    if (candidate && candidate.id !== user.id) recipients.set(candidate.id, candidate);
                }

                for (const recipient of recipients.values()) {
                    await notifyUserEvent(recipient.id, 'ticket_reply', {
                        title: `New reply on ticket: ${ticket.subject}`,
                        message: `${user.firstName} ${user.lastName} replied to ticket #${ticket.id.slice(0, 8)}.`,
                        link: `/helpdesk/${ticket.id}`,
                        emailSender: recipient.email
                            ? (email) => notifyTicketReply(ticket, message, email)
                            : undefined,
                    });
                }

                // Koi staff recipient nahi (e.g. assignee unassigned) → purana support fallback.
                if (recipients.size === 0) {
                    const supportEmail = process.env.SUPPORT_EMAIL || '';
                    if (supportEmail) await notifyTicketReply(ticket, message, supportEmail);
                }
            }
        } catch (emailError) {
            console.error('Failed to send ticket reply email:', emailError);
        }

        res.json(message);
    } catch (error) {
        res.status(500).json({ error: 'Failed to add reply' });
    }
};
