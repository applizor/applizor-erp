import { Response } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../prisma/client';
import { ClientAuthRequest } from '../middleware/client.auth';
import { PDFService } from '../services/pdf.service';
import { NotificationService } from '../services/notification.service';
import { PermissionService } from '../services/permission.service';
import { StorageService } from '../services/storage.service';
import { sanitizeCompanyIn } from '../utils/company-safe';
import { sanitizeImageDataUri } from '../utils/html';
import { accessibleProjectWhere, getProjectAccess, isMainClient } from '../utils/portal-access';
import { portalTaskVisibilityWhere } from '../utils/task-visibility';
import { escapeCsvFormula, withCsvBom } from '../utils/csv';
import fs from 'fs';
import path from 'path';

export const getDashboardSummary = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const actor = req.portalActor!;
        // Project-scoped widgets actor ke accessible projects se; billing widgets
        // sirf main client ke liye (member invoice routes requireMainClient hain).
        const projectScope = { ...accessibleProjectWhere(actor), companyId: actor.companyId };
        const mainClient = isMainClient(actor);
        const invoicesPromise: Promise<Array<{ total: unknown; status: string; currency: string | null }>> = mainClient
            ? prisma.invoice.findMany({
                where: { clientId },
                select: { total: true, status: true, currency: true }
            })
            : Promise.resolve([]);

        // Fetch basic stats and task metrics in parallel
        const [invoices, projects, taskStats, recentComments] = await Promise.all([
            // 1. Invoices (main client only)
            invoicesPromise,
            // 2. Active Projects count
            prisma.project.count({
                where: { ...projectScope, status: 'active' }
            }),
            // 3. Task Counts (In Progress & Review)
            prisma.task.groupBy({
                by: ['status'],
                where: {
                    project: projectScope,
                    // Sirf client-visible ya client-created tasks (internal tasks portal par nahi).
                    ...portalTaskVisibilityWhere(),
                    status: { not: 'done' } // generalized check, specific buckets below
                },
                _count: { id: true }
            }),
            // 4. Recent Comments (Activity Feed) - exluding client's own comments
            prisma.taskComment.findMany({
                where: {
                    task: { project: projectScope },
                    clientId: { equals: null } // Only show comments by internal users (staff)
                },
                orderBy: { createdAt: 'desc' },
                take: 5,
                include: {
                    user: { select: { firstName: true, lastName: true } },
                    task: { select: { id: true, title: true, projectId: true } }
                }
            })
        ]);

        // Process Task Stats
        let tasksInReview = 0;
        let tasksInProgress = 0;

        taskStats.forEach(bucket => {
            if (bucket.status === 'review') {
                tasksInReview += bucket._count.id;
            } else if (['todo', 'in-progress'].includes(bucket.status)) {
                tasksInProgress += bucket._count.id;
            }
        });

        // Process Invoices — member ke liye compute nahi, 0 (billing surfaces main client only).
        const pendingInvoices = mainClient
            ? invoices.filter(inv => inv.status !== 'paid' && inv.status !== 'cancelled')
            : [];
        const totalDue = pendingInvoices.reduce((sum, inv) => sum + Number(inv.total), 0);

        const currency = req.client?.currency || req.client?.company?.currency || invoices[0]?.currency || 'USD';

        res.json({
            activeProjects: projects,
            pendingInvoicesCount: pendingInvoices.length,
            totalDue,
            currency,
            tasksInReview,
            tasksInProgress,
            recentActivities: recentComments.map(c => ({
                id: c.id,
                type: 'comment',
                user: `${c.user?.firstName} ${c.user?.lastName}`,
                taskTitle: c.task.title,
                taskId: c.task.id,
                projectId: c.task.projectId,
                content: c.content,
                createdAt: c.createdAt
            }))
        });

    } catch (error) {
        console.error('Portal stats error:', error);
        res.status(500).json({ error: 'Failed to fetch dashboard stats' });
    }
};

export const getMyInvoices = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        const page = Number(req.query.page) || 1;
        const limit = Number(req.query.limit) || 10;
        const skip = (page - 1) * limit;

        const { search, status, startDate, endDate, projectId } = req.query;

        const where: any = { clientId };

        if (status && status !== 'all') {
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
                include: { items: true, project: true }
            }),
            prisma.invoice.count({ where })
        ]);

        res.json({ invoices, total, pages: Math.ceil(total / limit) });
    } catch (error) {
        console.error('Get invoices error:', error);
        res.status(500).json({ error: 'Failed to fetch invoices' });
    }
};

export const getMyProjects = async (req: ClientAuthRequest, res: Response) => {
    try {
        const actor = req.portalActor!;
        // Main client => apne client ke projects; member => sirf assigned projects.
        // companyId AND defense-in-depth (P1 QA note).
        // PM-1: poora project row kabhi nahi — explicit DTO. Budget/actuals/settings/git
        // fields select hi nahi hote; invoices sirf main client (billing) ke liye.
        const isMain = isMainClient(actor);

        const projectSelect: any = {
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
            _count: { select: { tasks: true, members: true } },
            clientMembers: {
                select: {
                    id: true,
                    role: true,
                    canManageTasks: true,
                    canReviewMilestones: true,
                    canViewBudget: true,
                    clientTeamMember: { select: { id: true, name: true, email: true } },
                },
            },
        };
        if (isMain) {
            projectSelect.invoices = {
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

        const projects = await prisma.project.findMany({
            where: { ...accessibleProjectWhere(actor), companyId: actor.companyId },
            orderBy: { updatedAt: 'desc' },
            select: projectSelect,
        });
        res.json(sanitizeCompanyIn(projects));
    } catch (error) {
        console.error('Get portal projects error:', error);
        res.status(500).json({ error: 'Failed to fetch projects' });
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
                project: true,
                company: true
            }
        });

        if (!invoice || invoice.clientId !== clientId) {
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

        res.json({ invoice: sanitizeCompanyIn({ ...invoice, items: hydratedItems }), timeline });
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

        if (!invoice || invoice.clientId !== clientId) {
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
        res.setHeader('Content-Disposition', `attachment; filename="Invoice-${invoice.invoiceNumber}.pdf"`);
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

        const where: any = { clientId };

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
            include: { items: true, project: true }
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
        const page = Number(req.query.page) || 1;
        const limit = Number(req.query.limit) || 10;
        const skip = (page - 1) * limit;

        const { search, status } = req.query;

        // Filter by lead email matching client email
        // Note: Prisma where clause structure depends on schema. 
        // Assuming Quotation -> Lead -> email
        const where: any = {
            OR: [
                { clientId },
                { lead: { email: clientEmail } }
            ]
        };

        if (status && status !== 'all') {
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
                include: { items: true, lead: true, company: true }
            }),
            prisma.quotation.count({ where })
        ]);

        res.json(sanitizeCompanyIn({ quotations, total, pages: Math.ceil(total / limit) }));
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

        const quotation = await prisma.quotation.findUnique({
            where: { id },
            include: {
                items: {
                    include: { appliedTaxes: true }
                },
                lead: true,
                company: true
            }
        });

        // Security check: Ensure quotation belongs to this client
        if (!quotation || (quotation.clientId !== clientId && quotation.lead?.email !== clientEmail)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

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

        res.json({ quotation: sanitizeCompanyIn({ ...quotation, items: hydratedItems }) });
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
            include: { lead: true }
        });

        // Security check
        if (!quotation || (quotation.clientId !== clientId && quotation.lead?.email !== clientEmail)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

        // Check if already accepted/rejected
        if (quotation.clientAcceptedAt) {
            return res.status(400).json({ error: 'This quotation has already been accepted' });
        }
        if (quotation.clientRejectedAt) {
            return res.status(400).json({ error: 'This quotation has already been rejected' });
        }

        // Update quotation
        const updated = await prisma.quotation.update({
            where: { id: quotation.id },
            data: {
                clientAcceptedAt: new Date(),
                clientSignature: signatureDataUri,
                clientEmail: email,
                clientName: name,
                clientComments: comments || null,
                status: 'accepted'
            },
            include: {
                lead: true,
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
                    quotationId: quotation.id,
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
            quotation: sanitizeCompanyIn(updated)
        });
    } catch (error: any) {
        console.error('Accept quotation error:', error);
        res.status(500).json({ error: 'Failed to accept quotation', details: error.message });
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
            include: { lead: true }
        });

        // Security check
        if (!quotation || (quotation.clientId !== clientId && quotation.lead?.email !== clientEmail)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

        // Check if already accepted/rejected
        if (quotation.clientAcceptedAt) {
            return res.status(400).json({ error: 'This quotation has already been accepted' });
        }
        if (quotation.clientRejectedAt) {
            return res.status(400).json({ error: 'This quotation has already been rejected' });
        }

        // Update quotation
        const updated = await prisma.quotation.update({
            where: { id: quotation.id },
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

        // Send rejection notification email to company
        try {
            const { sendQuotationRejectionToCompany } = await import('../services/email.service');
            await sendQuotationRejectionToCompany(updated);
        } catch (emailError) {
            console.error('Failed to send rejection email:', emailError);
        }

        // Create activity log
        try {
            const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
            const userAgent = req.headers['user-agent'] || 'unknown';

            await prisma.quotationActivity.create({
                data: {
                    quotationId: quotation.id,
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
            quotation: sanitizeCompanyIn(updated)
        });
    } catch (error: any) {
        console.error('Reject quotation error:', error);
        res.status(500).json({ error: 'Failed to reject quotation', details: error.message });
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
                lead: true,
                company: true,
                client: true,
                items: {
                    include: { appliedTaxes: true }
                }
            }
        });

        if (!quotation || (quotation.clientId !== clientId && quotation.lead?.email !== clientEmail)) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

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
        res.setHeader('Content-Disposition', `attachment; filename="Quotation-${quotation.quotationNumber}.pdf"`);
        res.send(pdfBuffer);
    } catch (error) {
        console.error('Get Quotation PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF' });
    }
};

export const getContractPdf = async (req: ClientAuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const clientId = req.clientId; // Contracts likely linked to ClientId directly

        const contract = await prisma.contract.findUnique({
            where: { id },
            include: {
                client: true
            }
        });

        if (!contract || contract.clientId !== clientId) {
            return res.status(404).json({ error: 'Contract not found' });
        }

        const pdfBuffer = await PDFService.generateContractPDF({ ...contract, useLetterhead: true });

        res.setHeader('Content-Type', 'application/pdf');
        // Contract model has 'title', not 'contractNumber'. Use title or id.
        res.setHeader('Content-Disposition', `attachment; filename="Contract-${contract.title.replace(/\s+/g, '-')}.pdf"`);
        res.send(pdfBuffer);
    } catch (error) {
        console.error('Get Contract PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF' });
    }
};

export const getMyContracts = async (req: ClientAuthRequest, res: Response) => {
    try {
        const clientId = req.clientId;
        // Search by client ID
        const where: any = { clientId: clientId };

        // Support search filter if needed in future
        if (req.query.search) {
            where.title = { contains: req.query.search as string, mode: 'insensitive' };
        }

        const contracts = await prisma.contract.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            include: { company: true }
        });

        res.json(sanitizeCompanyIn(contracts));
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

        if (!contract || contract.clientId !== clientId) {
            return res.status(404).json({ error: 'Contract not found' });
        }
        res.json(sanitizeCompanyIn(contract));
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
                            { clientId: actor.clientId }, // Directly owned (client-level)
                            // Project documents sirf accessible projects se; companyId AND defense-in-depth.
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
        const clientId = req.clientId;
        const { name, type } = req.body;

        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const client = await prisma.client.findUnique({
            where: { id: clientId },
            include: { company: { select: { email: true } } } // Fetch Company to get target email
        });

        if (!client) return res.status(404).json({ error: 'Client not found' });

        const safeName = (name || req.file.originalname).replace(/[^a-zA-Z0-9-_]/g, '_');
        const ext = req.file.originalname.split('.').pop() || 'pdf';
        const finalFileName = `documents/client_${client.id}_${safeName}_${Date.now()}.${ext}`;

        const fileUrl = await StorageService.uploadFile(req.file.buffer, finalFileName, req.file.mimetype);

        const document = await prisma.document.create({
            data: {
                companyId: client.companyId,
                clientId: client.id,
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
            const { invoice, ...rest } = m;
            const row: any = { ...rest };
            if (isMainClient) {
                row.invoiceNumber = invoice?.invoiceNumber ?? null;
            } else {
                // Member ko invoice fields kabhi nahi (amount masking alag).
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
        const { action, remarks } = req.body; // action: 'approve' | 'reject'

        if (!['approve', 'reject'].includes(action)) {
            return res.status(400).json({ error: 'Invalid action' });
        }

        const milestone = await prisma.milestone.findFirst({
            where: { id: milestoneId },
            include: { project: true }
        });

        if (!milestone) {
            return res.status(404).json({ error: 'Milestone not found' });
        }

        // Project access check (main client => own projects, member => member projects).
        const access = await getProjectAccess(req.portalActor!, milestone.projectId);
        if (!access) {
            return res.status(404).json({ error: 'Milestone not found' });
        }

        // Review role: main client ya canReviewMilestones wala member.
        if (!access.isMainClient && !access.membership?.canReviewMilestones) {
            return res.status(403).json({ error: 'You do not have permission to review milestones' });
        }

        const updatedMilestone = await prisma.milestone.update({
            where: { id: milestoneId },
            data: {
                reviewStatus: action === 'approve' ? 'approved' : 'rejected',
                status: action === 'approve' ? 'completed' : milestone.status,
                description: remarks ? `${milestone.description || ''}\n\n[Client Feedback]: ${remarks}` : milestone.description
            }
        });

        // 1. Emit real-time update to Project Room (Admins/Members)
        NotificationService.emitProjectUpdate(milestone.projectId, 'MILESTONE_UPDATED', updatedMilestone);

        // 2. Create in-app notification for the internal team (Manager/Owner)
        // We'll notify the project creator or any assigned project managers
        const projectWithManagers = await prisma.project.findUnique({
            where: { id: milestone.projectId },
            select: { companyId: true, members: { where: { role: 'manager' }, select: { employee: { select: { userId: true } } } } }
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

        // 3. Phase 2.5: member ne review kiya to main client ko bhi in-app notification
        // (`client:{id}` room) — main client apne review ka self-notification nahi paata.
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

        res.json({
            message: `Milestone ${action}ed successfully`,
            milestone: updatedMilestone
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

        // Signed copy ho to wahi serve karo - asal unsigned original nahi.
        const fileKey = document.signedFilePath || document.filePath;
        const stream = await StorageService.getFileStream(fileKey);
        if (!stream) {
            return res.status(404).json({ error: 'File not found on storage server' });
        }

        res.setHeader('Content-Type', document.mimeType || 'application/octet-stream');
        res.setHeader('Content-Disposition', `attachment; filename="${document.name}"`);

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

        // Project document => actor ka project access; client-level document => client identity.
        if (document.projectId) {
            const access = await getProjectAccess(actor, document.projectId);
            if (!access) {
                return res.status(404).json({ error: 'Document not found or access denied' });
            }
        } else if (document.clientId !== actor.clientId) {
            return res.status(404).json({ error: 'Document not found or access denied' });
        }

        // Sirf client ke apne upload delete ho sakte hain - staff documents nahi.
        if (document.uploadedById || document.clientId !== actor.clientId) {
            return res.status(403).json({ error: 'Only client-uploaded documents can be deleted' });
        }

        // If document is linked to a task, restrict deletion to 'todo' status
        if (document.taskId) {
            const task = await prisma.task.findUnique({
                where: { id: document.taskId }
            });
            if (task && task.status !== 'todo') {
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

        res.json({ message: 'Document deleted successfully' });
    } catch (error) {
        console.error('Delete Portal Document Error:', error);
        res.status(500).json({ error: 'Failed to delete document' });
    }
};
