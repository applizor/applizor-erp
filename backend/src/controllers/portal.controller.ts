import { Response } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../prisma/client';
import { ClientAuthRequest } from '../middleware/client.auth';
import { PDFService } from '../services/pdf.service';
import { NotificationService } from '../services/notification.service';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { sanitizeCompanyForPortal } from '../utils/company-safe';
import { sanitizeImageDataUri } from '../utils/html';
import { accessibleProjectWhere, getProjectAccess, isMainClient } from '../utils/portal-access';
import { isTaskVisibleToPortal, portalTaskVisibilityWhere } from '../utils/task-visibility';
import { escapeCsvFormula, withCsvBom } from '../utils/csv';
import { buildContentDisposition } from '../utils/http';
import { TICKET_ATTACHMENT_DENIED_MIME_TYPES, TICKET_ATTACHMENT_EXTENSIONS } from '../utils/upload';
import { getPlanFeatures } from '../middleware/enforcePlanLimit';
import paymentService from '../services/payment.service';
import { resolveApiActor, resolveWorkspaceCapabilities } from '../services/api-access.service';
import fs from 'fs';
import path from 'path';

const INLINE_PREVIEW_MIME_TYPES = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
    'text/plain',
    'text/csv',
    'text/markdown',
    'application/json',
]);

async function hasPortalApiWorkspaceAccess(actor: NonNullable<ClientAuthRequest['portalActor']>, projectId: string): Promise<boolean> {
    try {
        const apiActor = resolveApiActor({ portalActor: actor });
        if (!apiActor) return false;
        const caps = await resolveWorkspaceCapabilities(apiActor, projectId);
        if (!caps.settings.clientApiEnabled) return false;
        if (caps.canViewCollections || caps.canExecute || caps.defaultCollectionLevel || caps.defaultDocLevel) {
            return true;
        }
        if (apiActor.kind === 'client_member') {
            const [colGrant, fldGrant, docGrant] = await Promise.all([
                prisma.apiCollectionAccess?.findFirst?.({
                    where: { clientTeamMemberId: apiActor.memberId, collection: { projectId } },
                    select: { id: true },
                }),
                prisma.apiFolderAccess?.findFirst?.({
                    where: { clientTeamMemberId: apiActor.memberId, folder: { collection: { projectId } } },
                    select: { id: true },
                }),
                prisma.apiDocAccess?.findFirst?.({
                    where: { clientTeamMemberId: apiActor.memberId, doc: { projectId } },
                    select: { id: true },
                }),
            ]);
            return Boolean(colGrant || fldGrant || docGrant);
        }
        return false;
    } catch {
        return false;
    }
}

const AMOUNT_TOLERANCE = 0.01;

const validatePortalUploadFile = (file: Express.Multer.File): string | null => {
    const ext = path.extname(file.originalname || '').slice(1).toLowerCase();
    if (!ext || !TICKET_ATTACHMENT_EXTENSIONS.includes(ext)) return 'File type not allowed';
    if (TICKET_ATTACHMENT_DENIED_MIME_TYPES.has((file.mimetype || '').toLowerCase())) return 'File type not allowed';
    return null;
};

const safeQuotationOwnerWhere = (clientId?: string, clientEmail?: string | null, companyId?: string) => {
    const normalizedEmail = typeof clientEmail === 'string' ? clientEmail.trim().toLowerCase() : '';
    return {
        ...(companyId ? { companyId } : {}),
        status: { not: 'draft' },
        OR: [
            { clientId },
            ...(normalizedEmail
                ? [{ clientId: null, lead: { email: { equals: normalizedEmail, mode: 'insensitive' as const } } }]
                : []),
        ],
    };
};

const isOwnedQuotation = <T extends { clientId?: string | null; companyId?: string | null; status?: string | null; lead?: { email?: string | null } | null }>(
    quotation: T | null,
    clientId?: string,
    clientEmail?: string | null,
    companyId?: string,
): quotation is T => {
    if (!quotation || quotation.status === 'draft') return false;
    if (companyId && quotation.companyId !== companyId) return false;
    if (quotation.clientId && quotation.clientId === clientId) return true;
    const normalizedClientEmail = typeof clientEmail === 'string' ? clientEmail.trim().toLowerCase() : '';
    const normalizedLeadEmail = typeof quotation.lead?.email === 'string' ? quotation.lead.email.trim().toLowerCase() : '';
    return !quotation.clientId && Boolean(normalizedClientEmail) && normalizedClientEmail === normalizedLeadEmail;
};

const clampPage = (raw: unknown): number => {
    const n = Number(raw);
    return Number.isFinite(n) && n >= 1 ? Math.floor(n) : 1;
};

const clampLimit = (raw: unknown, fallback = 10, max = 100): number => {
    const n = Number(raw);
    if (!Number.isFinite(n) || n < 1) return fallback;
    return Math.min(max, Math.floor(n));
};

const PORTAL_SAFE_PROJECT_SELECT = {
    id: true,
    name: true,
    description: true,
    status: true,
    priority: true,
    startDate: true,
    endDate: true,
    currency: true,
    isBillable: true,
    clientId: true,
    createdAt: true,
    updatedAt: true,
} as const;

const PORTAL_SAFE_LEAD_SELECT = {
    id: true,
    name: true,
    company: true,
    email: true,
    phone: true,
} as const;

const isTodoCategoryStatus = async (projectId: string, status?: string | null): Promise<boolean> => {
    if (!status) return false;
    const row = await prisma.projectStatus.findFirst({
        where: { projectId, key: status },
        select: { category: true },
    });
    if (row) return row.category === 'todo' || row.category === 'backlog';
    return status === 'todo' || status === 'backlog';
};

export const getDashboardSummary = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const actor = req.portalActor!;
        const projectScope = { ...accessibleProjectWhere(actor), companyId: actor.companyId, archivedAt: null };
        const mainClient = isMainClient(actor);
        const invoicesPromise: Promise<Array<{ total: unknown; paidAmount: unknown; status: string; currency: string | null }>> = mainClient
            ? prisma.invoice.findMany({
                where: { clientId, status: { not: 'draft' } },
                select: { total: true, paidAmount: true, status: true, currency: true }
            })
            : Promise.resolve([]);

        const accessibleProjects = await prisma.project.findMany({
            where: projectScope,
            select: {
                id: true,
                status: true,
                statuses: { select: { key: true, category: true, portalVisible: true } },
            },
        });
        const projectIds = accessibleProjects.map((p) => p.id);
        const hiddenByProject = new Map<string, Set<string>>();
        const categoryByProject = new Map<string, Map<string, string>>();
        for (const p of accessibleProjects) {
            hiddenByProject.set(
                p.id,
                new Set(p.statuses.filter((s) => !s.portalVisible).map((s) => s.key)),
            );
            categoryByProject.set(p.id, new Map(p.statuses.map((s) => [s.key, s.category])));
        }
        const activeProjectsCount = accessibleProjects.filter((p) => p.status === 'active').length;

        const [invoices, visibleTasks, recentComments] = await Promise.all([
            invoicesPromise,
            projectIds.length > 0
                ? prisma.task.findMany({
                    where: {
                        projectId: { in: projectIds },
                        ...portalTaskVisibilityWhere(),
                    },
                    select: { projectId: true, status: true },
                })
                : Promise.resolve([]),
            projectIds.length > 0
                ? prisma.taskComment.findMany({
                    where: {
                        isInternal: false,
                        clientId: null,
                        clientMemberId: null,
                        task: {
                            projectId: { in: projectIds },
                            ...portalTaskVisibilityWhere(),
                        },
                    },
                    orderBy: { createdAt: 'desc' },
                    take: 20,
                    include: {
                        user: { select: { firstName: true, lastName: true } },
                        task: { select: { id: true, title: true, projectId: true, status: true } },
                    },
                })
                : Promise.resolve([]),
        ]);

        let tasksInReview = 0;
        let tasksInProgress = 0;
        let tasksBlocked = 0;

        for (const t of visibleTasks) {
            const hidden = hiddenByProject.get(t.projectId || '');
            if (hidden && hidden.has(t.status)) continue;
            const catMap = categoryByProject.get(t.projectId || '');
            const cat = catMap?.get(t.status);
            if (cat === 'review' || (!cat && t.status === 'review')) {
                tasksInReview += 1;
            } else if (cat === 'blocked' || (!cat && ['blocked', 'on-hold', 'on_hold'].includes(t.status))) {
                tasksBlocked += 1;
                tasksInProgress += 1;
            } else if (
                cat === 'backlog' ||
                cat === 'todo' ||
                cat === 'in_progress' ||
                (!cat && ['todo', 'backlog', 'in-progress'].includes(t.status))
            ) {
                tasksInProgress += 1;
            }
        }

        const safeComments = recentComments
            .filter((c) => {
                const hidden = hiddenByProject.get(c.task.projectId || '');
                return !hidden || !hidden.has(c.task.status);
            })
            .slice(0, 5);

        const pendingInvoices = mainClient
            ? invoices.filter((inv) => ['sent', 'partial', 'overdue'].includes(inv.status))
            : [];
        const totalDue = pendingInvoices.reduce(
            (sum, inv) => sum + Math.max(0, Number(inv.total) - Number(inv.paidAmount || 0)),
            0,
        );

        const currency = req.client?.currency || req.client?.company?.currency || invoices[0]?.currency || 'INR';

        res.json({
            activeProjects: activeProjectsCount,
            pendingInvoicesCount: pendingInvoices.length,
            totalDue,
            currency,
            tasksInReview,
            tasksInProgress,
            tasksBlocked,
            recentActivities: safeComments.map((c) => {
                const author = [c.user?.firstName, c.user?.lastName].filter(Boolean).join(' ').trim() || 'Delivery Team';
                return {
                    id: c.id,
                    type: 'comment',
                    user: author,
                    taskTitle: c.task.title,
                    taskId: c.task.id,
                    projectId: c.task.projectId,
                    content: c.content || '',
                    createdAt: c.createdAt,
                };
            }),
        });

    } catch (error) {
        console.error('Portal stats error:', error);
        res.status(500).json({ error: 'Failed to fetch dashboard stats' });
    }
};

export const getMyInvoices = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const page = clampPage(req.query.page);
        const limit = clampLimit(req.query.limit, 10, 100);
        const skip = (page - 1) * limit;

        const { search, status, startDate, endDate, projectId } = req.query;

        const where: any = { clientId, status: { not: 'draft' } };

        if (status && status !== 'all') {
            if (status === 'draft') {
                return res.json({ invoices: [], total: 0, pages: 0 });
            }
            where.status = status;
        }

        if (projectId && projectId !== 'all') {
            where.projectId = projectId;
        }

        if (startDate && endDate) {
            where.invoiceDate = {
                gte: new Date(startDate as string),
                lte: new Date(endDate as string)
            };
        }

        if (search) {
            where.invoiceNumber = {
                contains: search as string,
                mode: 'insensitive'
            };
        }

        const [invoices, total] = await Promise.all([
            prisma.invoice.findMany({
                where,
                orderBy: { invoiceDate: 'desc' },
                skip,
                take: limit,
                include: { items: true, project: { select: { id: true, name: true, status: true } } }
            }),
            prisma.invoice.count({ where })
        ]);

        res.json({ invoices, total, pages: Math.ceil(total / limit) });
    } catch (error) {
        console.error('Get invoices error:', error);
        res.status(500).json({ error: 'Failed to fetch invoices' });
    }
};

const buildPortalProjectSelect = (isMain: boolean): any => {
    const projectSelect: any = {
        ...PORTAL_SAFE_PROJECT_SELECT,
        // Read internally inside decoratePortalProjects to check portal visibility flags; stripped before response.
        settings: true,
        statuses: { select: { key: true, portalVisible: true } },
        members: {
            select: {
                id: true,
                role: true,
                employee: { select: { id: true, firstName: true, lastName: true } },
            },
        },
        _count: { select: { members: true } },
        clientMembers: {
            select: {
                id: true,
                role: true,
                canManageTasks: true,
                canReviewMilestones: true,
                canUploadDocuments: true,
                canComment: true,
                canViewBudget: true,
                clientTeamMember: {
                    select: isMain
                        ? { id: true, name: true, email: true, status: true }
                        : { id: true, name: true, status: true },
                },
            },
        },
    };
    if (isMain) {
        projectSelect.invoices = {
            where: { status: { not: 'draft' } },
            select: {
                id: true,
                invoiceNumber: true,
                invoiceDate: true,
                total: true,
                paidAmount: true,
                status: true,
                subtotal: true,
                tax: true,
            },
        };
    }
    return projectSelect;
};

const decoratePortalProjects = async (projects: any[]) => {
    if (projects.length === 0) return [];
    const projectIds = projects.map((p) => p.id);
    const taskCounts = await prisma.task.groupBy({
        by: ['projectId', 'status'],
        where: { projectId: { in: projectIds }, ...portalTaskVisibilityWhere() },
        _count: { id: true },
    });
    const visibleCountMap = new Map<string, number>();
    const hiddenMap = new Map<string, Set<string>>();
    for (const p of projects) {
        hiddenMap.set(p.id, new Set((p.statuses || []).filter((s: any) => !s.portalVisible).map((s: any) => s.key)));
    }
    for (const row of taskCounts) {
        if (!row.projectId) continue;
        if (hiddenMap.get(row.projectId)?.has(row.status)) continue;
        visibleCountMap.set(row.projectId, (visibleCountMap.get(row.projectId) || 0) + row._count.id);
    }
    return projects.map(({ statuses: _statuses, settings, members, ...p }) => {
        const showDeliveryTeamInPortal = settings?.portal?.showDeliveryTeam === true;
        return {
            ...p,
            showDeliveryTeamInPortal,
            members: showDeliveryTeamInPortal ? (members || []) : [],
            _count: {
                ...p._count,
                tasks: visibleCountMap.get(p.id) || 0,
            },
        };
    });
};

export const getMyProjects = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const isMain = isMainClient(actor);

        const projects = await prisma.project.findMany({
            where: { ...accessibleProjectWhere(actor), companyId: actor.companyId, archivedAt: null },
            orderBy: { updatedAt: 'desc' },
            select: buildPortalProjectSelect(isMain),
        });
        const decorated = await decoratePortalProjects(projects);
        res.json(sanitizeCompanyForPortal(decorated));
    } catch (error) {
        console.error('Get portal projects error:', error);
        res.status(500).json({ error: 'Failed to fetch projects' });
    }
};

export const getMyProjectById = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const { id } = req.params;
        const access = await getProjectAccess(actor, id);
        if (!access) return res.status(404).json({ error: 'Project not found' });

        const project = await prisma.project.findFirst({
            where: { id: access.project.id, companyId: actor.companyId, archivedAt: null },
            select: buildPortalProjectSelect(isMainClient(actor)),
        });
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const [decorated] = await decoratePortalProjects([project]);
        const apiWorkspaceVisible = await hasPortalApiWorkspaceAccess(actor, access.project.id);
        res.json(sanitizeCompanyForPortal({ ...decorated, apiWorkspaceVisible }));
    } catch (error) {
        console.error('Get portal project error:', error);
        res.status(500).json({ error: 'Failed to fetch project' });
    }
};

export const getPortalProjectStatuses = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const { id } = req.params;
        const access = await getProjectAccess(actor, id);
        if (!access) return res.status(404).json({ error: 'Project not found' });

        const rows = await prisma.projectStatus.findMany({
            where: { projectId: access.project.id, portalVisible: true },
            orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
            select: { id: true, key: true, name: true, color: true, category: true, order: true, portalVisible: true },
        });

        const statuses = rows.map((s) => ({
            id: s.id,
            key: s.key,
            name: s.name,
            label: s.name,
            color: s.color,
            category: s.category,
            order: s.order,
            portalVisible: s.portalVisible,
        }));

        if (statuses.length === 0) {
            return res.json([
                { id: 'default-todo', key: 'todo', name: 'To Do', label: 'To Do', color: '#64748b', category: 'todo', order: 0, portalVisible: true },
                { id: 'default-in-progress', key: 'in-progress', name: 'In Progress', label: 'In Progress', color: '#2563eb', category: 'in_progress', order: 1, portalVisible: true },
                { id: 'default-review', key: 'review', name: 'Review', label: 'Review', color: '#f59e0b', category: 'review', order: 2, portalVisible: true },
                { id: 'default-done', key: 'done', name: 'Done', label: 'Done', color: '#10b981', category: 'done', order: 3, portalVisible: true },
            ]);
        }
        res.json(statuses);
    } catch (error) {
        console.error('Get portal project statuses error:', error);
        res.status(500).json({ error: 'Failed to fetch project statuses' });
    }
};

export const payPortalInvoice = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const { id } = req.params;

        const features = await getPlanFeatures(actor.companyId);
        if (!features?.whiteLabel) {
            return res.status(403).json({ error: 'Online payment links are not enabled for this workspace.' });
        }

        const invoice = await prisma.invoice.findFirst({
            where: { id, clientId: actor.clientId, companyId: actor.companyId, status: { not: 'draft' } },
            include: { client: true },
        });
        if (!invoice) return res.status(404).json({ error: 'Invoice not found' });
        if (['paid', 'cancelled'].includes(invoice.status)) {
            return res.status(400).json({ error: `Invoice is already ${invoice.status}` });
        }

        const balance = Number(invoice.total) - Number(invoice.paidAmount || 0);
        if (!Number.isFinite(balance) || balance <= AMOUNT_TOLERANCE) {
            return res.status(400).json({ error: 'No pending balance due on this invoice' });
        }

        const company = await prisma.company.findUnique({
            where: { id: actor.companyId },
            select: { paymentConfig: true },
        });
        const paymentConfig = (company?.paymentConfig as any) || {};
        const preferredGateway = paymentConfig.preferredGateway || 'razorpay';

        if (preferredGateway === 'cashfree' && String(invoice.currency || '').toUpperCase() !== 'INR') {
            return res.status(400).json({ error: 'Cashfree supports INR invoices only' });
        }

        const requested = req.body?.amount !== undefined ? Number(req.body.amount) : balance;
        const finalAmount = paymentConfig.allowPartialPayments === false ? balance : requested;
        if (!Number.isFinite(finalAmount) || finalAmount <= 0 || finalAmount > balance + AMOUNT_TOLERANCE) {
            return res.status(400).json({ error: 'Payment amount exceeds invoice balance' });
        }

        const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
        let paymentLinkData: { id: string; short_url: string; amount: number };

        if (preferredGateway === 'cashfree') {
            const returnUrl = `${frontendUrl}/payment/callback?gateway=cashfree`;
            const cfOrder = await paymentService.createCashfreeOrder(
                finalAmount,
                invoice.clientId || 'guest',
                invoice.client.phone || '9999999999',
                invoice.client.email || 'customer@example.com',
                returnUrl,
                paymentConfig,
            );
            const isProd = process.env.NODE_ENV === 'production';
            paymentLinkData = {
                id: cfOrder.order_id ?? '',
                short_url: isProd
                    ? `https://api.cashfree.com/pg/view/checkout?session_id=${cfOrder.payment_session_id}`
                    : `https://sandbox.cashfree.com/pg/view/checkout?session_id=${cfOrder.payment_session_id}`,
                amount: finalAmount,
            };
        } else if (preferredGateway === 'paypal') {
            const paypalOrder = await paymentService.createPaypalOrder(finalAmount, invoice.currency || 'USD', paymentConfig);
            const approveLink = paypalOrder.links.find((l: any) => l.rel === 'approve')?.href;
            if (!approveLink) throw new Error('PayPal approval link missing');
            paymentLinkData = { id: paypalOrder.id, short_url: approveLink, amount: finalAmount };
        } else {
            const rzpLink = await paymentService.createPaymentLink(
                {
                    amount: finalAmount,
                    currency: invoice.currency || 'INR',
                    description: `Payment for Invoice ${invoice.invoiceNumber}`,
                    customer: {
                        name: invoice.client.name,
                        email: invoice.client.email || '',
                        contact: invoice.client.phone || '',
                    },
                    notes: { invoiceId: invoice.id, invoiceNumber: invoice.invoiceNumber },
                    callback_url: `${frontendUrl}/payment/callback?gateway=razorpay`,
                },
                paymentConfig,
            );
            paymentLinkData = {
                id: rzpLink.id,
                short_url: rzpLink.short_url,
                amount: Number(rzpLink.amount) / 100,
            };
        }

        const payment = await prisma.payment.create({
            data: {
                invoiceId: invoice.id,
                amount: finalAmount,
                paymentDate: new Date(),
                paymentMethod: preferredGateway,
                gateway: preferredGateway,
                gatewayOrderId: paymentLinkData.id,
                status: 'pending',
            },
        });

        res.json({ message: 'Payment link created successfully', paymentLink: paymentLinkData, payment });
    } catch (error: any) {
        console.error('Portal pay invoice error:', error?.message || error);
        res.status(500).json({ error: 'Failed to create payment link' });
    }
};

export const getInvoiceDetails = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const { id } = req.params;

        const invoice = await prisma.invoice.findUnique({
            where: { id },
            include: {
                items: {
                    include: { appliedTaxes: true }
                },
                payments: { orderBy: { createdAt: 'desc' } },
                project: { select: { id: true, name: true, status: true } },
                company: true
            }
        });

        if (!invoice || invoice.clientId !== clientId || invoice.status === 'draft') {
            return res.status(404).json({ error: 'Invoice not found' });
        }

        // Hydrate appliedTaxes for legacy items
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: invoice.companyId } });
        const taxMap = new Map<number, any>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t));

        const hydratedItems = invoice.items.map((item: any) => {
            if ((!item.appliedTaxes || item.appliedTaxes.length === 0) && (Number(item.taxRate) > 0 || Number(item.tax) > 0)) {
                const rate = Number(item.taxRate || item.tax);
                const taxConfig = taxMap.get(rate);

                if (rate > 0) {
                    const quantity = Number(item.quantity);
                    const rateVal = Number(item.rate);
                    const discount = Number(item.discount || 0);
                    const taxableAmount = quantity * rateVal * (1 - discount / 100);
                    const amount = (taxableAmount * rate) / 100;
                    return {
                        ...item,
                        appliedTaxes: [{
                            id: 'legacy-hydrate',
                            invoiceItemId: item.id,
                            taxRateId: taxConfig?.id || 'legacy',
                            name: taxConfig?.name || 'Tax',
                            percentage: new Decimal(rate),
                            amount: new Decimal(amount)
                        }]
                    };
                }
            }
            return item;
        });

        // Timeline Logic
        const timeline = [
            { status: 'Draft', date: invoice.createdAt, completed: true },
            { status: 'Sent', date: invoice.invoiceDate || invoice.createdAt, completed: invoice.status !== 'draft' },
            { status: 'Paid', date: invoice.payments[0]?.createdAt, completed: invoice.status === 'paid' }
        ];

        // Log Activity & Update Stats
        try {
            const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
            const userAgent = req.headers['user-agent'] || 'unknown';

            await prisma.$transaction([
                prisma.invoice.update({
                    where: { id: invoice.id },
                    data: {
                        viewCount: { increment: 1 },
                        lastViewedAt: new Date()
                    }
                }),
                prisma.invoiceActivity.create({
                    data: {
                        invoiceId: invoice.id,
                        type: 'VIEWED',
                        ipAddress,
                        userAgent,
                        deviceType: userAgent.toLowerCase().includes('mobile') ? 'Mobile' : 'Desktop',
                        browser: 'Portal'
                    }
                })
            ]);
        } catch (logError) {
            console.error('Failed to log portal invoice view:', logError);
        }

        res.json({ invoice: sanitizeCompanyForPortal({ ...invoice, items: hydratedItems }), timeline });
    } catch (error) {
        console.error('Get invoice details error:', error);
        res.status(500).json({ error: 'Failed to fetch invoice details' });
    }
};

export const getInvoicePdf = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const { id } = req.params;

        const invoice = await prisma.invoice.findUnique({
            where: { id },
            include: {
                client: true,
                company: true,
                items: {
                    include: { appliedTaxes: true }
                },
            }
        });

        if (!invoice || invoice.clientId !== clientId || invoice.status === 'draft') {
            return res.status(404).json({ error: 'Invoice not found' });
        }

        // Hydrate appliedTaxes for legacy items
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: invoice.companyId } });
        const taxMap = new Map<number, any>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t));

        const hydratedItems = invoice.items.map((item: any) => {
            if ((!item.appliedTaxes || item.appliedTaxes.length === 0) && (Number(item.taxRate) > 0 || Number(item.tax) > 0)) {
                const rate = Number(item.taxRate || item.tax);
                const taxConfig = taxMap.get(rate);

                if (rate > 0) {
                    const amount = (Number(item.quantity) * Number(item.rate) * rate) / 100;
                    return {
                        ...item,
                        appliedTaxes: [{
                            id: 'legacy-hydrate',
                            invoiceItemId: item.id,
                            taxRateId: taxConfig?.id || 'legacy',
                            name: taxConfig?.name || 'Tax',
                            percentage: new Decimal(rate),
                            amount: new Decimal(amount)
                        }]
                    };
                }
            }
            return item;
        });

        // Calculate Tax Breakdown from Hydrated Items
        const taxBreakdown: Record<string, { name: string; percentage: number; amount: number }> = {};

        hydratedItems.forEach((item: any) => {
            if (item.appliedTaxes && item.appliedTaxes.length > 0) {
                item.appliedTaxes.forEach((tax: any) => {
                    const key = `${tax.name}_${tax.percentage}`;
                    if (!taxBreakdown[key]) {
                        taxBreakdown[key] = {
                            name: tax.name,
                            percentage: Number(tax.percentage),
                            amount: 0
                        };
                    }
                    taxBreakdown[key].amount += Number(tax.amount);
                });
            }
        });

        const pdfBuffer = await PDFService.generateInvoicePDF({
            invoiceNumber: invoice.invoiceNumber,
            invoiceDate: invoice.invoiceDate,
            dueDate: invoice.dueDate || undefined,
            notes: invoice.notes || undefined,
            terms: (invoice as any).terms || undefined,
            currency: invoice.currency,
            subtotal: Number(invoice.subtotal),
            tax: Number(invoice.tax),
            discount: Number(invoice.discount),
            total: Number(invoice.total),
            client: invoice.client ? {
                name: invoice.client.name,
                company: invoice.client.companyName || undefined,
                email: invoice.client.email || undefined,
                phone: invoice.client.phone || undefined,
                mobile: invoice.client.mobile || undefined,
                address: invoice.client.address || undefined,
                city: invoice.client.city || undefined,
                state: invoice.client.state || undefined,
                country: invoice.client.country || undefined,
                pincode: invoice.client.pincode || undefined,
                gstin: invoice.client.gstin || undefined,
                pan: invoice.client.pan || undefined,
                website: invoice.client.website || undefined,
            } : undefined,
            items: hydratedItems.map((item: any) => ({
                description: item.description,
                quantity: Number(item.quantity),
                unit: item.unit || undefined,
                rate: Number(item.rate || item.unitPrice || 0),
                discount: Number(item.discount || 0),
                hsnSacCode: item.hsnSacCode || undefined,
                appliedTaxes: (item.appliedTaxes as any[] || []).map(t => ({
                    name: t.name,
                    percentage: Number(t.percentage),
                    amount: Number(t.amount)
                }))
            })),
            taxBreakdown: Object.values(taxBreakdown),
            company: {
                name: invoice.company.name,
                logo: invoice.company.logo || undefined,
                address: invoice.company.address || undefined,
                city: invoice.company.city || undefined,
                state: invoice.company.state || undefined,
                country: invoice.company.country || undefined,
                pincode: invoice.company.pincode || undefined,
                email: invoice.company.email || undefined,
                phone: invoice.company.phone || undefined,
                gstin: invoice.company.gstin || undefined,
                digitalSignature: invoice.company.digitalSignature || undefined,
                letterhead: invoice.company.letterhead || undefined,
                continuationSheet: invoice.company.continuationSheet || undefined,
                pdfMarginTop: (invoice.company as any).pdfMarginTop || undefined,
                pdfMarginBottom: (invoice.company as any).pdfMarginBottom || undefined,
                pdfMarginLeft: (invoice.company as any).pdfMarginLeft || undefined,
                pdfMarginRight: (invoice.company as any).pdfMarginRight || undefined,
                pdfContinuationTop: (invoice.company as any).pdfContinuationTop || undefined
            },
            useLetterhead: true
        });

        // Log Activity
        try {
            const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
            const userAgent = req.headers['user-agent'] || 'unknown';

            await prisma.invoiceActivity.create({
                data: {
                    invoiceId: invoice.id,
                    type: 'DOWNLOADED',
                    ipAddress,
                    userAgent,
                    deviceType: userAgent.toLowerCase().includes('mobile') ? 'Mobile' : 'Desktop',
                    browser: 'Portal'
                }
            });
        } catch (logError) {
            console.error('Failed to log portal invoice download:', logError);
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(`Invoice-${invoice.invoiceNumber}.pdf`));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(pdfBuffer);

    } catch (error) {
        console.error('Get PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF' });
    }
};

export const exportInvoices = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const { search, status, startDate, endDate, projectId } = req.query;

        const where: any = { clientId, status: { not: 'draft' } };

        if (status && status !== 'all') where.status = status;
        if (projectId && projectId !== 'all') where.projectId = projectId;
        if (startDate && endDate) {
            where.invoiceDate = {
                gte: new Date(startDate as string),
                lte: new Date(endDate as string)
            };
        }
        if (search) {
            where.invoiceNumber = {
                contains: search as string,
                mode: 'insensitive'
            };
        }

        const invoices = await prisma.invoice.findMany({
            where,
            orderBy: { invoiceDate: 'desc' },
            take: 1000,
            include: { items: true, project: { select: { id: true, name: true } } }
        });

        // Generate CSV
        const csvRows = [
            ['Invoice Number', 'Date', 'Project', 'Status', 'Total', 'Currency']
        ];

        invoices.forEach(inv => {
            csvRows.push([
                `"${escapeCsvFormula(inv.invoiceNumber)}"`,
                new Date(inv.invoiceDate).toLocaleDateString(),
                `"${escapeCsvFormula(inv.project?.name || 'N/A')}"`,
                escapeCsvFormula(inv.status),
                inv.total.toString(),
                escapeCsvFormula(inv.currency)
            ]);
        });

        const csvString = csvRows.map(row => row.join(',')).join('\n');

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', `attachment; filename="invoices_export.csv"`);
        res.send(withCsvBom(csvString));

    } catch (error) {
        console.error('Export error:', error);
        res.status(500).json({ error: 'Failed to export invoices' });
    }
};

// ==========================================
// Quotations
// ==========================================


export const getMyQuotations = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const clientEmail = req.client?.email;
        const companyId = req.portalActor!.companyId;
        const page = clampPage(req.query.page);
        const limit = clampLimit(req.query.limit, 10, 100);
        const skip = (page - 1) * limit;

        const { search, status } = req.query;

        const where: any = safeQuotationOwnerWhere(clientId, clientEmail, companyId);

        if (status && status !== 'all') {
            if (status === 'draft') {
                return res.json({ quotations: [], total: 0, pages: 0 });
            }
            where.status = status;
        }

        if (search) {
            where.quotationNumber = {
                contains: search as string,
                mode: 'insensitive'
            };
        }

        const [quotations, total] = await Promise.all([
            prisma.quotation.findMany({
                where,
                orderBy: { quotationDate: 'desc' },
                skip,
                take: limit,
                include: { items: true, lead: { select: PORTAL_SAFE_LEAD_SELECT }, company: true }
            }),
            prisma.quotation.count({ where })
        ]);

        res.json(sanitizeCompanyForPortal({ quotations, total, pages: Math.ceil(total / limit) }));
    } catch (error) {
        console.error('Get quotations error:', error);
        res.status(500).json({ error: 'Failed to fetch quotations' });
    }
};

export const getQuotationDetails = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId;
        const clientEmail = req.client?.email;
        const companyId = req.portalActor!.companyId;

        const quotation = await prisma.quotation.findUnique({
            where: { id },
            include: {
                items: {
                    include: { appliedTaxes: true }
                },
                lead: { select: PORTAL_SAFE_LEAD_SELECT },
                company: true
            }
        });

        if (!isOwnedQuotation(quotation, clientId, clientEmail, companyId)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }
        const ownedQuotation = quotation!;

        // Hydrate appliedTaxes for legacy items
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: quotation.companyId } });
        const taxMap = new Map<number, any>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t));

        const hydratedItems = quotation.items.map((item: any) => {
            if ((!item.appliedTaxes || item.appliedTaxes.length === 0)) {
                const legacyRate = Number(item.tax) || 0;
                if (legacyRate > 0) {
                    const taxConfig = taxMap.get(legacyRate);
                    const quantity = Number(item.quantity);
                    const unitPrice = Number(item.unitPrice || 0);
                    const amount = (quantity * unitPrice * legacyRate) / 100;

                    return {
                        ...item,
                        appliedTaxes: [{
                            id: 'legacy-hydrate',
                            quotationItemId: item.id,
                            taxRateId: taxConfig?.id || 'legacy',
                            name: taxConfig?.name || 'Tax',
                            percentage: new Decimal(legacyRate),
                            amount: new Decimal(amount)
                        }]
                    };
                }
            }
            return item;
        });

        // Capture Analytics Data
        const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
        const userAgent = req.headers['user-agent'] || 'unknown';

        // Update View Statistics & Activity Log
        await prisma.$transaction(async (tx) => {
            // 1. Update Quotation Stats
            await tx.quotation.update({
                where: { id: quotation.id },
                data: {
                    viewCount: { increment: 1 },
                    lastViewedAt: new Date(),
                    ...(quotation.status === 'sent' ? {
                        status: 'viewed',
                        clientViewedAt: new Date()
                    } : {})
                }
            });

            // 2. Log Activity
            await tx.quotationActivity.create({
                data: {
                    quotationId: quotation.id,
                    type: 'VIEWED',
                    ipAddress,
                    userAgent,
                    deviceType: userAgent.toLowerCase().includes('mobile') ? 'Mobile' : 'Desktop',
                    browser: 'Portal'
                }
            });
        });

        res.json({ quotation: sanitizeCompanyForPortal({ ...quotation, items: hydratedItems }) });
    } catch (error) {
        console.error('Get quotation details error:', error);
        res.status(500).json({ error: 'Failed to fetch quotation details' });
    }
};

export const acceptQuotation = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId;
        const clientEmail = req.client?.email;
        const { signature, email, name, comments } = req.body;

        // Validate required fields
        if (!signature || !email || !name) {
            return res.status(400).json({ error: 'Signature, email, and name are required' });
        }
        const signatureDataUri = sanitizeImageDataUri(signature);
        if (!signatureDataUri) {
            return res.status(400).json({ error: 'Invalid signature format' });
        }

        const quotation = await prisma.quotation.findUnique({
            where: { id },
            include: { lead: { select: PORTAL_SAFE_LEAD_SELECT } }
        });

        if (!isOwnedQuotation(quotation, clientId, clientEmail, req.portalActor!.companyId)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

        if (quotation!.clientAcceptedAt) {
            return res.status(400).json({ error: 'This quotation has already been accepted' });
        }
        if (quotation!.clientRejectedAt) {
            return res.status(400).json({ error: 'This quotation has already been rejected' });
        }

        // Update quotation
        const updated = await prisma.quotation.update({
            where: { id: quotation!.id },
            data: {
                clientAcceptedAt: new Date(),
                clientSignature: signatureDataUri,
                clientEmail: email,
                clientName: name,
                clientComments: comments || null,
                status: 'accepted'
            },
            include: {
                lead: { select: PORTAL_SAFE_LEAD_SELECT },
                company: true,
                client: true
            }
        });

        // Send acceptance emails
        try {
            const { sendQuotationAcceptanceToClient, sendQuotationAcceptanceToCompany } = await import('../services/email.service');
            await sendQuotationAcceptanceToClient(updated);
            if (updated.lead?.email && updated.lead.email !== email) {
                await sendQuotationAcceptanceToClient({
                    ...updated,
                    clientEmail: updated.lead.email,
                    clientName: updated.lead.name
                });
            }
            await sendQuotationAcceptanceToCompany(updated);
        } catch (emailError) {
            console.error('Failed to send acceptance emails:', emailError);
        }

        // Create activity log
        try {
            const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
            const userAgent = req.headers['user-agent'] || 'unknown';

            await prisma.quotationActivity.create({
                data: {
                    quotationId: quotation!.id,
                    type: 'STATUS_CHANGE',
                    ipAddress,
                    userAgent,
                    deviceType: userAgent.toLowerCase().includes('mobile') ? 'Mobile' : 'Desktop',
                    browser: 'Portal',
                    metadata: {
                        new_status: 'accepted',
                        client_action: true,
                        portal_user: req.client?.name || 'Client'
                    }
                }
            });
        } catch (logError) {
            console.error('Failed to log acceptance activity:', logError);
        }

        res.json({
            message: 'Quotation accepted successfully',
            quotation: sanitizeCompanyForPortal(updated)
        });
    } catch (error: any) {
        console.error('Accept quotation error:', error);
        res.status(500).json({ error: 'Failed to accept quotation' });
    }
};

export const rejectQuotation = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId;
        const clientEmail = req.client?.email;
        const { email, name, comments } = req.body;

        // Validate required fields
        if (!email || !name) {
            return res.status(400).json({ error: 'Email and name are required' });
        }

        const quotation = await prisma.quotation.findUnique({
            where: { id },
            include: { lead: { select: PORTAL_SAFE_LEAD_SELECT } }
        });

        if (!isOwnedQuotation(quotation, clientId, clientEmail, req.portalActor!.companyId)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

        if (quotation!.clientAcceptedAt) {
            return res.status(400).json({ error: 'This quotation has already been accepted' });
        }
        if (quotation!.clientRejectedAt) {
            return res.status(400).json({ error: 'This quotation has already been rejected' });
        }

        const updated = await prisma.quotation.update({
            where: { id: quotation!.id },
            data: {
                clientRejectedAt: new Date(),
                clientEmail: email,
                clientName: name,
                clientComments: comments || null,
                status: 'rejected'
            },
            include: {
                company: true
            }
        });

        try {
            const { sendQuotationRejectionToCompany } = await import('../services/email.service');
            await sendQuotationRejectionToCompany(updated);
        } catch (emailError) {
            console.error('Failed to send rejection email:', emailError);
        }

        try {
            const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
            const userAgent = req.headers['user-agent'] || 'unknown';

            await prisma.quotationActivity.create({
                data: {
                    quotationId: quotation!.id,
                    type: 'STATUS_CHANGE',
                    ipAddress,
                    userAgent,
                    deviceType: userAgent.toLowerCase().includes('mobile') ? 'Mobile' : 'Desktop',
                    browser: 'Portal',
                    metadata: {
                        new_status: 'rejected',
                        client_action: true,
                        portal_user: req.client?.name || 'Client'
                    }
                }
            });
        } catch (logError) {
            console.error('Failed to log rejection activity:', logError);
        }

        res.json({
            message: 'Quotation rejected',
            quotation: sanitizeCompanyForPortal(updated)
        });
    } catch (error: any) {
        console.error('Reject quotation error:', error);
        res.status(500).json({ error: 'Failed to reject quotation' });
    }
};

export const getQuotationPdf = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId;
        const clientEmail = req.client?.email;

        const quotation = await prisma.quotation.findUnique({
            where: { id },
            include: {
                lead: { select: PORTAL_SAFE_LEAD_SELECT },
                company: true,
                client: true,
                items: {
                    include: { appliedTaxes: true }
                }
            }
        });

        if (!isOwnedQuotation(quotation, clientId, clientEmail, req.portalActor!.companyId)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }
        const ownedQuotation = quotation!;
        void ownedQuotation;

        // Hydrate appliedTaxes for legacy items
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: quotation.companyId } });
        const taxMap = new Map<number, any>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t));

        const hydratedItems = quotation.items.map((item: any) => {
            if ((!item.appliedTaxes || item.appliedTaxes.length === 0)) {
                const legacyRate = Number(item.tax) || 0;
                if (legacyRate > 0) {
                    const taxConfig = taxMap.get(legacyRate);
                    const quantity = Number(item.quantity);
                    const unitPrice = Number(item.unitPrice || 0);
                    const amount = (quantity * unitPrice * legacyRate) / 100;

                    return {
                        ...item,
                        appliedTaxes: [{
                            id: 'legacy-hydrate',
                            quotationItemId: item.id,
                            taxRateId: taxConfig?.id || 'legacy',
                            name: taxConfig?.name || 'Tax',
                            percentage: new Decimal(legacyRate),
                            amount: new Decimal(amount)
                        }]
                    };
                }
            }
            return item;
        });

        // Calculate Tax Breakdown from Hydrated Items
        const taxBreakdown: Record<string, { name: string; percentage: number; amount: number }> = {};

        hydratedItems.forEach((item: any) => {
            if (item.appliedTaxes && item.appliedTaxes.length > 0) {
                item.appliedTaxes.forEach((tax: any) => {
                    const key = `${tax.name}_${tax.percentage}`;
                    if (!taxBreakdown[key]) {
                        taxBreakdown[key] = {
                            name: tax.name,
                            percentage: Number(tax.percentage),
                            amount: 0
                        };
                    }
                    taxBreakdown[key].amount += Number(tax.amount);
                });
            }
        });

        // Use appropriate PDF generation (signed if accepted?)
        // Use signed template if quotation is accepted
        const generateMethod = quotation.clientAcceptedAt && quotation.clientSignature ? 'generateSignedQuotationPDF' : 'generateQuotationPDF';

        const pdfBuffer = await (PDFService as any)[generateMethod]({
            quotationNumber: quotation.quotationNumber,
            quotationDate: quotation.quotationDate,
            validUntil: quotation.validUntil || undefined,
            title: quotation.title || undefined,
            description: quotation.description || undefined,
            notes: quotation.notes || undefined,
            paymentTerms: (quotation as any).paymentTerms || undefined,
            deliveryTerms: (quotation as any).deliveryTerms || undefined,
            currency: quotation.currency,
            subtotal: Number(quotation.subtotal),
            tax: Number(quotation.tax),
            discount: Number(quotation.discount),
            total: Number(quotation.total),
            client: quotation.client ? {
                name: quotation.client.name,
                company: quotation.client.companyName || undefined,
                email: quotation.client.email || undefined,
                phone: quotation.client.phone || undefined,
                mobile: quotation.client.mobile || undefined,
                address: quotation.client.address || undefined,
                city: quotation.client.city || undefined,
                state: quotation.client.state || undefined,
                country: quotation.client.country || undefined,
                pincode: quotation.client.pincode || undefined,
                gstin: quotation.client.gstin || undefined,
                pan: quotation.client.pan || undefined,
                website: quotation.client.website || undefined,
            } : undefined,
            lead: quotation.lead ? {
                name: quotation.lead.name,
                company: quotation.lead.company || undefined,
                email: quotation.lead.email || undefined,
                phone: quotation.lead.phone || undefined
            } : undefined,
            items: hydratedItems.map((item: any) => ({
                description: item.description,
                quantity: Number(item.quantity),
                unit: item.unit || undefined,
                rate: Number(item.unitPrice || 0),
                discount: Number(item.discount || 0),
                hsnSacCode: item.hsnSacCode || undefined,
                appliedTaxes: (item.appliedTaxes as any[] || []).map(t => ({
                    name: t.name,
                    percentage: Number(t.percentage),
                    amount: Number(t.amount)
                }))
            })),
            taxBreakdown: Object.values(taxBreakdown),
            company: {
                name: quotation.company.name,
                logo: quotation.company.logo || undefined,
                address: quotation.company.address || undefined,
                city: quotation.company.city || undefined,
                state: quotation.company.state || undefined,
                country: quotation.company.country || undefined,
                pincode: quotation.company.pincode || undefined,
                email: quotation.company.email || undefined,
                phone: quotation.company.phone || undefined,
                gstin: quotation.company.gstin || undefined,
                digitalSignature: quotation.company.digitalSignature || undefined,
                letterhead: quotation.company.letterhead || undefined,
                continuationSheet: quotation.company.continuationSheet || undefined,
                pdfMarginTop: (quotation.company as any).pdfMarginTop || undefined,
                pdfMarginBottom: (quotation.company as any).pdfMarginBottom || undefined,
                pdfMarginLeft: (quotation.company as any).pdfMarginLeft || undefined,
                pdfMarginRight: (quotation.company as any).pdfMarginRight || undefined,
                pdfContinuationTop: (quotation.company as any).pdfContinuationTop || undefined
            },
            clientSignature: quotation.clientSignature || undefined,
            clientName: quotation.clientName || undefined,
            clientAcceptedAt: quotation.clientAcceptedAt || undefined,
            signatureToken: quotation.publicToken || undefined,
            useLetterhead: true
        });

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(`Quotation-${quotation.quotationNumber}.pdf`));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(pdfBuffer);
    } catch (error) {
        console.error('Get Quotation PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF' });
    }
};

export const getContractPdf = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId;

        const contract = await prisma.contract.findUnique({
            where: { id },
            include: {
                client: true,
                company: true,
            }
        });

        if (!contract || contract.clientId !== clientId || contract.status === 'draft') {
            return res.status(404).json({ error: 'Contract not found' });
        }

        const pdfBuffer = await PDFService.generateContractPDF({ ...contract, useLetterhead: true });

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', buildContentDisposition(`Contract-${contract.title}.pdf`));
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.send(pdfBuffer);
    } catch (error) {
        console.error('Get Contract PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF' });
    }
};

export const getMyContracts = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const where: any = { clientId: clientId, status: { not: 'draft' } };

        if (req.query.search) {
            where.title = { contains: req.query.search as string, mode: 'insensitive' };
        }

        const contracts = await prisma.contract.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: 1000,
            include: { company: true }
        });

        res.json(sanitizeCompanyForPortal(contracts));
    } catch (error) {
        console.error('Get contracts error:', error);
        res.status(500).json({ error: 'Failed to fetch contracts' });
    }
};

export const getContractDetails = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId;

        const contract = await prisma.contract.findUnique({
            where: { id },
            include: { company: true }
        });

        if (!contract || contract.clientId !== clientId || contract.status === 'draft') {
            return res.status(404).json({ error: 'Contract not found' });
        }
        res.json(sanitizeCompanyForPortal(contract));
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch contract' });
    }
};

// ============================================
// DOCUMENTS (CLIENT UPLOAD)
// ============================================

// Client ko sirf final documents ya apne uploads dikhte hain - staff drafts nahi.
const CLIENT_VISIBLE_DOCUMENT_STATUSES = ['final', 'approved', 'issued'];

const clientDocumentVisibilityWhere = (clientId: string) => ({
    OR: [
        { status: { in: CLIENT_VISIBLE_DOCUMENT_STATUSES } },
        { clientId, uploadedById: null }, // client-uploaded (portal uploads me uploadedById set nahi hota)
    ],
});

/** Same rule as list filter, by-id checks (download) ke liye. */
const isClientVisibleDocument = (
    document: { status?: string | null; clientId?: string | null; uploadedById?: string | null },
    clientId: string,
): boolean =>
    CLIENT_VISIBLE_DOCUMENT_STATUSES.includes(document.status || '')
    || (document.clientId === clientId && !document.uploadedById);

/**
 * Document list responses me filePath ki jagah short-lived signed URL deta hai
 * (private bucket). Public/local paths par StorageService khud fallback karta hai.
 */
const withSignedDocumentUrls = async <T extends { filePath?: string | null }>(
    documents: T[],
    companyId: string,
): Promise<T[]> =>
    Promise.all(
        documents.map(async (document) => ({
            ...document,
            filePath: document.filePath
                ? await StorageService.getSignedFileUrl(document.filePath, companyId)
                : document.filePath,
        })),
    );

export const getDocuments = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const documents = await prisma.document.findMany({
            where: {
                AND: [
                    {
                        OR: [
                            // Direct client-level docs ONLY (prevents restricted-project doc leaks to client_member).
                            { clientId: actor.clientId, projectId: null },
                            { project: { ...accessibleProjectWhere(actor), companyId: actor.companyId } }
                        ]
                    },
                    clientDocumentVisibilityWhere(actor.clientId),
                ]
            },
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                name: true,
                type: true,
                status: true,
                projectId: true,
                clientMemberId: true,
                uploadedById: true,
                createdAt: true,
                fileSize: true,
                filePath: true,
                mimeType: true,
                rejectionReason: true
            }
        });
        res.json(await withSignedDocumentUrls(documents, actor.companyId));
    } catch (error) {
        console.error('Get Documents Error:', error);
        res.status(500).json({ error: 'Failed to fetch documents' });
    }
};

export const uploadDocument = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        const clientId = req.clientId!;
        const { name, type, projectId } = req.body || {};

        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }
        const fileError = validatePortalUploadFile(req.file);
        if (fileError) {
            return res.status(400).json({ error: fileError });
        }

        let verifiedProjectId: string | null = null;
        if (projectId && typeof projectId === 'string' && projectId.trim()) {
            const access = await getProjectAccess(actor, projectId.trim());
            if (!access) {
                return res.status(404).json({ error: 'Project not found' });
            }
            if (!access.isMainClient && !access.membership?.canUploadDocuments) {
                return res.status(403).json({ error: 'You do not have permission to upload documents to this project' });
            }
            verifiedProjectId = access.project.id;
        } else if (actor.actorType === 'client_member') {
            return res.status(403).json({ error: 'Only the client admin can upload client-level documents' });
        }

        const client = await prisma.client.findUnique({
            where: { id: clientId },
            include: { company: { select: { email: true } } }
        });

        if (!client) return res.status(404).json({ error: 'Client not found' });

        const safeName = (name || req.file.originalname).replace(/[^a-zA-Z0-9-_]/g, '_');
        const ext = (path.extname(req.file.originalname).replace(/^\./, '') || 'pdf').toLowerCase();
        const finalFileName = verifiedProjectId
            ? `projects/${verifiedProjectId}/client_${client.id}_${safeName}_${Date.now()}.${ext}`
            : `documents/client_${client.id}_${safeName}_${Date.now()}.${ext}`;

        const fileUrl = await StorageService.uploadFile(req.file.buffer, finalFileName, req.file.mimetype);

        const document = await prisma.document.create({
            data: {
                companyId: client.companyId,
                clientId: client.id,
                projectId: verifiedProjectId,
                clientMemberId: actor.actorType === 'client_member' ? actor.memberId ?? null : null,
                name: name || req.file.originalname,
                type: type || 'Client Upload',
                filePath: fileUrl,
                fileSize: req.file.size,
                mimeType: req.file.mimetype,
                status: 'submitted',
                workflowType: 'standard',
            }
        });

        // Notify Company Email Configure in Settings
        if (client.company?.email) {
            try {
                const { notifyDocumentUploaded } = await import('../services/email.service');
                await notifyDocumentUploaded(document, client.name, client.company.email);
            } catch (emailError) {
                console.error('Failed to send document upload notification:', emailError);
            }
        }

        // Notify All Admins In-App
        try {
            const adminUsers = await prisma.user.findMany({
                where: {
                    companyId: client.companyId,
                    roles: {
                        some: {
                            role: { name: 'Admin' }
                        }
                    }
                }
            });

            const { NotificationService } = await import('../services/notification.service');
            for (const admin of adminUsers) {
                await NotificationService.createNotification({
                    companyId: client.companyId,
                    userId: admin.id,
                    title: 'New Client Document',
                    message: `${client.name} uploaded a new document: ${document.name}`,
                    type: 'info',
                    link: `/clients/${client.id}`
                });
            }
        } catch (adminNotifError) {
            console.error('Failed to notify admins of document upload:', adminNotifError);
        }

        // Phase 2.5: team member ne upload kiya to main client ko in-app notification
        // (`client:{id}` room). Main client ke apne upload par self-notification nahi.
        try {
            const actor = req.portalActor;
            if (actor?.actorType === 'client_member') {
                await NotificationService.createNotification({
                    companyId: client.companyId,
                    clientId: client.id,
                    title: 'New team document',
                    message: `${req.clientTeamMember?.name || 'A team member'} uploaded "${document.name}".`,
                    type: 'info',
                    link: '/portal/documents',
                });
            }
        } catch (clientNotifError) {
            console.error('Failed to notify client of team document upload:', clientNotifError);
        }

        if (verifiedProjectId) {
            NotificationService.emitProjectUpdate(verifiedProjectId, 'PORTAL_DOCUMENT_UPDATED', { id: document.id, projectId: verifiedProjectId }, client.companyId);
        }

        res.status(201).json(document);
    } catch (error) {
        console.error('Portal upload document error:', error);
        res.status(500).json({ error: 'Failed to upload document' });
    }
};

// ============================================
// PROJECT EXTENSIONS (ROADMAP & FILES)
// ============================================

export const getPortalProjectMilestones = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id: projectId } = req.params;

        // Main client => apne projects; member => sirf member projects (company-scoped).
        const access = await getProjectAccess(req.portalActor!, projectId);

        if (!access) {
            return res.status(404).json({ error: 'Project not found' });
        }

        // PM-1: milestone amount sirf main client ya canViewBudget member ko.
        const canViewBudget = access.isMainClient || !!access.membership?.canViewBudget;
        const isMainClient = access.isMainClient;

        const milestones = await prisma.milestone.findMany({
            where: { projectId: access.project.id, project: { companyId: access.project.companyId } },
            orderBy: { order: 'asc' },
            include: {
                _count: {
                    select: { tasks: true }
                },
                // Invoice link (billing) sirf main client ko.
                ...(isMainClient ? { invoice: { select: { id: true, invoiceNumber: true } } } : {}),
            }
        });

        res.json(milestones.map((m: any) => {
            const { invoice, outlookEventId: _outlook, ...rest } = m;
            const row: any = { ...rest };
            if (isMainClient) {
                row.invoiceNumber = invoice?.invoiceNumber ?? null;
            } else {
                delete row.invoiceId;
                delete row.invoiceNumber;
            }
            if (!canViewBudget) row.amount = null;
            return row;
        }));
    } catch (error) {
        console.error('Get Portal Milestones Error:', error);
        res.status(500).json({ error: 'Failed to fetch milestones' });
    }
};

export const reviewPortalMilestone = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id: milestoneId } = req.params;
        const { action, remarks } = req.body || {}; // action: 'approve' | 'reject'

        if (!['approve', 'reject'].includes(action)) {
            return res.status(400).json({ error: 'Invalid action' });
        }
        const safeRemarks = typeof remarks === 'string' ? remarks.trim().slice(0, 2000) : '';
        if (remarks !== undefined && typeof remarks !== 'string') {
            return res.status(400).json({ error: 'Remarks must be a string' });
        }

        const milestone = await prisma.milestone.findFirst({
            where: { id: milestoneId },
            include: { project: { select: { id: true, name: true, companyId: true } } }
        });

        if (!milestone) {
            return res.status(404).json({ error: 'Milestone not found' });
        }

        const access = await getProjectAccess(req.portalActor!, milestone.projectId);
        if (!access) {
            return res.status(404).json({ error: 'Milestone not found' });
        }

        if (!access.isMainClient && !access.membership?.canReviewMilestones) {
            return res.status(403).json({ error: 'You do not have permission to review milestones' });
        }

        if (milestone.reviewStatus === 'approved' && action === 'approve') {
            return res.status(400).json({ error: 'This milestone has already been approved' });
        }
        if (milestone.reviewStatus === 'rejected' && action === 'reject') {
            return res.status(400).json({ error: 'Changes have already been requested for this milestone' });
        }

        const updatedMilestone = await prisma.milestone.update({
            where: { id: milestoneId },
            data: {
                reviewStatus: action === 'approve' ? 'approved' : 'rejected',
                status: action === 'approve' ? 'completed' : milestone.status,
                description: safeRemarks ? `${milestone.description || ''}\n\n[Client Feedback]: ${safeRemarks}` : milestone.description
            }
        });

        const { outlookEventId: _outlook, ...sanitizedMilestone } = updatedMilestone as any;
        NotificationService.emitProjectUpdate(milestone.projectId, 'MILESTONE_UPDATED', sanitizedMilestone);

        const projectWithManagers = await prisma.project.findUnique({
            where: { id: milestone.projectId },
            select: {
                companyId: true,
                members: { where: { role: { in: ['manager', 'admin'] } }, select: { employee: { select: { userId: true } } } },
            },
        });

        if (projectWithManagers && projectWithManagers.members.length > 0) {
            for (const member of projectWithManagers.members) {
                if (member.employee.userId) {
                    await NotificationService.createNotification({
                        companyId: projectWithManagers.companyId,
                        userId: member.employee.userId,
                        title: `Milestone ${action === 'approve' ? 'Approved' : 'Correction Requested'}`,
                        message: `Client has ${action}ed the milestone: "${milestone.title}" in ${milestone.project.name}.`,
                        type: action === 'approve' ? 'success' : 'warning',
                        link: `/projects/${milestone.projectId}`
                    });
                }
            }
        }

        if (req.portalActor?.actorType === 'client_member') {
            await NotificationService.createNotification({
                companyId: req.portalActor.companyId,
                clientId: req.portalActor.clientId,
                title: `Milestone ${action === 'approve' ? 'Approved' : 'Correction Requested'}`,
                message: `${req.clientTeamMember?.name || 'A team member'} ${action === 'approve' ? 'approved' : 'requested corrections on'} "${milestone.title}" in ${milestone.project.name}.`,
                type: action === 'approve' ? 'success' : 'warning',
                link: `/portal/projects/${milestone.projectId}`,
            });
        }

        const canViewBudget = access.isMainClient || !!access.membership?.canViewBudget;
        const responseMilestone: any = { ...sanitizedMilestone };
        if (!access.isMainClient) delete responseMilestone.invoiceId;
        if (!canViewBudget) responseMilestone.amount = null;

        res.json({
            message: `Milestone ${action}ed successfully`,
            milestone: responseMilestone,
        });
    } catch (error) {
        console.error('Review Portal Milestone Error:', error);
        res.status(500).json({ error: 'Failed to review milestone' });
    }
};

export const getPortalProjectDocuments = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id: projectId } = req.params;
        const actor = req.portalActor!;

        // Main client => apne projects; member => sirf member projects (company-scoped).
        const access = await getProjectAccess(actor, projectId);

        if (!access) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const documents = await prisma.document.findMany({
            where: {
                AND: [
                    { projectId: access.project.id },
                    // Staff drafts client ko nahi dikhte.
                    clientDocumentVisibilityWhere(actor.clientId),
                ],
            },
            orderBy: { createdAt: 'desc' },
            select: {
                id: true,
                name: true,
                type: true,
                status: true,
                taskId: true,
                clientId: true,
                clientMemberId: true,
                createdAt: true,
                fileSize: true,
                filePath: true,
                mimeType: true,
                uploadedById: true
            }
        });

        res.json(await withSignedDocumentUrls(documents, actor.companyId));
    } catch (error) {
        console.error('Get Portal Project Documents Error:', error);
        res.status(500).json({ error: 'Failed to fetch project documents' });
    }
};

export const downloadPortalDocument = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const actor = req.portalActor!;

        const document = await prisma.document.findFirst({ where: { id } });

        if (!document) {
            return res.status(404).json({ error: 'Document not found or access denied' });
        }

        // Project document => actor ka project access; client-level document => client identity.
        if (document.projectId) {
            const access = await getProjectAccess(actor, document.projectId);
            if (!access) {
                return res.status(404).json({ error: 'Document not found or access denied' });
            }
        } else if (document.clientId !== actor.clientId) {
            return res.status(404).json({ error: 'Document not found or access denied' });
        }

        // List jaisa hi visibility rule: staff drafts by-id bhi nahi milte.
        if (!isClientVisibleDocument(document, actor.clientId)) {
            return res.status(404).json({ error: 'Document not found or access denied' });
        }

        // Defense-in-depth: task attachments belonging to internal or hidden-status tasks are never downloadable.
        if (document.taskId && document.projectId && prisma.task?.findUnique) {
            const linkedTask = await prisma.task.findUnique({
                where: { id: document.taskId },
                select: { visibility: true, createdClientId: true, status: true },
            });
            if (linkedTask) {
                if (!isTaskVisibleToPortal(linkedTask)) {
                    return res.status(404).json({ error: 'Document not found or access denied' });
                }
                if (prisma.projectStatus?.findFirst) {
                    const statusRow = await prisma.projectStatus.findFirst({
                        where: { projectId: document.projectId, key: linkedTask.status },
                        select: { portalVisible: true },
                    });
                    if (statusRow && !statusRow.portalVisible) {
                        return res.status(404).json({ error: 'Document not found or access denied' });
                    }
                }
            }
        }

        // Signed copy ho to wahi serve karo - asal unsigned original nahi.
        const fileKey = document.signedFilePath || document.filePath;
        const stream = await StorageService.getFileStream(fileKey, actor.companyId);
        if (!stream) {
            return res.status(404).json({ error: 'File not found on storage server' });
        }

        const safeMime =
            document.mimeType && !TICKET_ATTACHMENT_DENIED_MIME_TYPES.has(document.mimeType.toLowerCase())
                ? document.mimeType
                : 'application/octet-stream';
        const wantsInline = req.query.inline === '1' || req.query.inline === 'true';
        const isSafeInlineMime = INLINE_PREVIEW_MIME_TYPES.has(safeMime.toLowerCase());
        res.setHeader('Content-Type', safeMime);
        res.setHeader('Content-Disposition', buildContentDisposition(document.name, wantsInline && isSafeInlineMime ? 'inline' : 'attachment'));
        res.setHeader('X-Content-Type-Options', 'nosniff');

        stream.pipe(res);
    } catch (error) {
        console.error('Download Portal Document Error:', error);
        res.status(500).json({ error: 'Failed to download document' });
    }
};

export const deleteDocument = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const actor = req.portalActor!;

        const document = await prisma.document.findFirst({ where: { id } });

        if (!document) {
            return res.status(404).json({ error: 'Document not found or access denied' });
        }

        if (document.projectId) {
            const access = await getProjectAccess(actor, document.projectId);
            if (!access) {
                return res.status(404).json({ error: 'Document not found or access denied' });
            }
            if (!access.isMainClient && !access.membership?.canUploadDocuments) {
                return res.status(403).json({ error: 'You do not have permission to delete documents' });
            }
        } else if (document.clientId !== actor.clientId) {
            return res.status(404).json({ error: 'Document not found or access denied' });
        }

        // Sirf client ke apne upload delete ho sakte hain - staff documents nahi.
        if (document.uploadedById || document.clientId !== actor.clientId) {
            return res.status(403).json({ error: 'Only client-uploaded documents can be deleted' });
        }
        // Client team members may ONLY delete their own uploads.
        if (actor.actorType === 'client_member' && document.clientMemberId !== actor.memberId) {
            return res.status(403).json({ error: 'You can only delete documents you uploaded' });
        }

        // If document is linked to a task, restrict deletion to todo-category status
        if (document.taskId) {
            const task = await prisma.task.findUnique({
                where: { id: document.taskId },
                select: { projectId: true, status: true },
            });
            if (task?.projectId && !(await isTodoCategoryStatus(task.projectId, task.status))) {
                return res.status(400).json({ error: 'Attachments can only be deleted when task is in to do status' });
            }
        }

        // Delete from storage (signed copy bhi, agar banayi gayi ho)
        await StorageService.deleteFile(document.filePath);
        if (document.signedFilePath) {
            await StorageService.deleteFile(document.signedFilePath);
        }

        // Delete from database
        await prisma.document.delete({
            where: { id }
        });

        if (document.projectId) {
            NotificationService.emitProjectUpdate(document.projectId, 'PORTAL_DOCUMENT_UPDATED', { id, projectId: document.projectId, deleted: true }, actor.companyId);
        }

        res.json({ message: 'Document deleted successfully' });
    } catch (error) {
        console.error('Delete Portal Document Error:', error);
        res.status(500).json({ error: 'Failed to delete document' });
    }
};
