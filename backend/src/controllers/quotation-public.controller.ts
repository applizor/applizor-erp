import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { sanitizeCompanyIn } from '../utils/company-safe';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { v4 as uuidv4 } from 'uuid';
import { Decimal } from '@prisma/client/runtime/library';
import { PDFService } from '../services/pdf.service';
import { sanitizeImageDataUri } from '../utils/html';

// Generate Public Link for Quotation
export const generatePublicLink = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;
        const { expiresInDays = 30 } = req.body;

        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Verify access to quotation
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'update', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or access denied' });
        }

        // Generate unique token
        const publicToken = uuidv4();
        const publicExpiresAt = new Date();
        publicExpiresAt.setDate(publicExpiresAt.getDate() + expiresInDays);

        // Update quotation
        const updated = await prisma.quotation.update({
            where: { id },
            data: {
                publicToken,
                publicExpiresAt,
                isPublicEnabled: true,
                status: 'sent'  // Mark as sent when public link is generated
            }
        });

        // Generate public URL
        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
        const publicUrl = `${frontendUrl}/public/quotations/${publicToken}`;

        res.json({
            message: 'Public link generated successfully',
            publicToken,
            publicUrl,
            expiresAt: publicExpiresAt
        });
    } catch (error: any) {
        console.error('Generate public link error:', error);
        res.status(500).json({ error: 'Failed to generate public link', details: error.message });
    }
};

// Revoke Public Link
export const revokePublicLink = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;

        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Verify access
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'update', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or access denied' });
        }

        // Revoke link
        await prisma.quotation.update({
            where: { id },
            data: {
                isPublicEnabled: false,
                publicToken: null,
                publicExpiresAt: null
            }
        });

        res.json({ message: 'Public link revoked successfully' });
    } catch (error: any) {
        console.error('Revoke public link error:', error);
        res.status(500).json({ error: 'Failed to revoke public link', details: error.message });
    }
};

// Get Quotation by Public Token (No Auth Required)
export const getQuotationByToken = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;

        const quotation = await prisma.quotation.findFirst({
            where: {
                publicToken: token,
                isPublicEnabled: true
            },
            include: {
                items: {
                    include: {
                        appliedTaxes: true
                    }
                },
                lead: true,
                client: true,
                company: {
                    select: {
                        id: true,
                        name: true,
                        legalName: true,
                        email: true,
                        phone: true,
                        address: true,
                        city: true,
                        state: true,
                        country: true,
                        pincode: true,
                        gstin: true,
                        pan: true,
                        tan: true,
                        invoiceSettings: true,
                        logo: true,
                        digitalSignature: true,
                        letterhead: true,
                        continuationSheet: true,
                        pdfMarginTop: true,
                        pdfMarginBottom: true,
                        pdfMarginLeft: true,
                        pdfMarginRight: true,
                        pdfContinuationTop: true
                    }
                }
            }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or link expired' });
        }

        const { StorageService } = await import('../services/storage.service');

        if (quotation.company) {
            if (quotation.company.logo) quotation.company.logo = await StorageService.getFileUrl(quotation.company.logo, quotation.companyId) as any;
            if (quotation.company.digitalSignature) quotation.company.digitalSignature = await StorageService.getFileUrl(quotation.company.digitalSignature, quotation.companyId) as any;
            if (quotation.company.letterhead) quotation.company.letterhead = await StorageService.getFileUrl(quotation.company.letterhead, quotation.companyId) as any;
            if (quotation.company.continuationSheet) quotation.company.continuationSheet = await StorageService.getFileUrl(quotation.company.continuationSheet, quotation.companyId) as any;
        }

        // Hydrate appliedTaxes for legacy items
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: quotation.companyId } });
        const taxMap = new Map<number, any>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t));

        const hydratedItems = quotation.items.map((item: any) => {
            // Check for legacy tax rate if appliedTaxes is empty
            if ((!item.appliedTaxes || item.appliedTaxes.length === 0)) {
                const legacyRate = Number(item.tax) || 0;

                if (legacyRate > 0) {
                    const taxConfig = taxMap.get(legacyRate);
                    const quantity = Number(item.quantity);
                    const unitPrice = Number(item.unitPrice || 0);
                    const discount = Number(item.discount || 0);
                    const taxableAmount = quantity * unitPrice * (1 - discount / 100);
                    const amount = (taxableAmount * legacyRate) / 100;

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

        const hydratedQuotation = { ...quotation, items: hydratedItems };

        // Check expiration
        if (quotation.publicExpiresAt && new Date() > quotation.publicExpiresAt) {
            // Mark as expired
            await prisma.quotation.update({
                where: { id: quotation.id },
                data: { status: 'expired', isPublicEnabled: false }
            });
            return res.status(410).json({ error: 'This quotation link has expired' });
        }

        // Capture Analytics Data
        const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
        const userAgent = req.headers['user-agent'] || 'unknown';

        // Update View Statistics & Activity Log
        // We use a transaction to ensure both happen or neither
        await prisma.$transaction(async (tx) => {
            // 1. Update Quotation Stats
            await tx.quotation.update({
                where: { id: quotation.id },
                data: {
                    viewCount: { increment: 1 },
                    lastViewedAt: new Date(),
                    // Mark as viewed status if not already (first time view)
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
                    deviceType: userAgent.toLowerCase().includes('mobile') ? 'Mobile' : 'Desktop', // Simple check
                    browser: 'Browser' // Can be parsed more detailed if needed, but simple is fine for now
                }
            });
        });

        res.json({ quotation: sanitizeCompanyIn(hydratedQuotation) });
    } catch (error: any) {
        console.error('Get quotation by token error:', error);
        res.status(500).json({ error: 'Failed to fetch quotation', details: error.message });
    }
};

// Client Accept Quotation
export const acceptQuotation = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;
        const { signature, email, name, comments } = req.body;

        // Validate required fields
        if (!signature || !email || !name) {
            return res.status(400).json({ error: 'Signature, email, and name are required' });
        }
        const signatureDataUri = sanitizeImageDataUri(signature);
        if (!signatureDataUri) {
            return res.status(400).json({ error: 'Invalid signature format' });
        }

        const quotation = await prisma.quotation.findFirst({
            where: {
                publicToken: token,
                isPublicEnabled: true
            }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or link expired' });
        }

        // Check expiration
        if (quotation.publicExpiresAt && new Date() > quotation.publicExpiresAt) {
            return res.status(410).json({ error: 'This quotation link has expired' });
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

            // Send to signature email (the email client entered during acceptance)
            await sendQuotationAcceptanceToClient(updated);

            // Also send to original lead email if different from signature email
            if (updated.lead?.email && updated.lead.email !== email) {
                await sendQuotationAcceptanceToClient({
                    ...updated,
                    clientEmail: updated.lead.email,
                    clientName: updated.lead.name
                });
            }

            // Send notification to company
            await sendQuotationAcceptanceToCompany(updated);
        } catch (emailError) {
            console.error('Failed to send acceptance emails:', emailError);
            // Don't fail the request if email fails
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
                    browser: 'PublicLink',
                    metadata: {
                        new_status: 'accepted',
                        client_action: true,
                        public_form: true
                    }
                }
            });
        } catch (logError) {
            console.error('Failed to log public acceptance activity:', logError);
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

// Client Reject Quotation
export const rejectQuotation = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;
        const { email, name, comments } = req.body;

        // Validate required fields
        if (!email || !name) {
            return res.status(400).json({ error: 'Email and name are required' });
        }

        const quotation = await prisma.quotation.findFirst({
            where: {
                publicToken: token,
                isPublicEnabled: true
            }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or link expired' });
        }

        // Check expiration
        if (quotation.publicExpiresAt && new Date() > quotation.publicExpiresAt) {
            return res.status(410).json({ error: 'This quotation link has expired' });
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
            // Don't fail the request if email fails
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
                    browser: 'PublicLink',
                    metadata: {
                        new_status: 'rejected',
                        client_action: true,
                        public_form: true
                    }
                }
            });
        } catch (logError) {
            console.error('Failed to log public rejection activity:', logError);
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

// Download Signed Quotation PDF (Public - No Auth Required)
export const downloadSignedQuotationPDFPublic = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;

        const quotation = await prisma.quotation.findFirst({
            where: {
                publicToken: token,
                isPublicEnabled: true
            },
            include: {
                items: {
                    include: {
                        appliedTaxes: true
                    }
                },
                lead: true,
                company: true,
                client: true
            }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or link expired' });
        }

        // Check expiration
        if (quotation.publicExpiresAt && new Date() > quotation.publicExpiresAt) {
            return res.status(410).json({ error: 'This quotation link has expired' });
        }

        // Check if quotation has been accepted
        if (!quotation.clientAcceptedAt || !quotation.clientSignature) {
            return res.status(400).json({ error: 'Quotation has not been accepted by client yet' });
        }

        // Import PDF service dynamically
        const { PDFService } = await import('../services/pdf.service');

        // Calculate Tax Breakdown
        const taxBreakdown: Record<string, { name: string; percentage: number; amount: number }> = {};
        quotation.items.forEach((item: any) => {
            if (item.appliedTaxes) {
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

        // Generate signed PDF
        const pdfBuffer = await PDFService.generateSignedQuotationPDF({
            taxBreakdown: Object.values(taxBreakdown),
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
            company: {
                name: quotation.company.name,
                logo: quotation.company.logo || undefined,
                address: quotation.company.address || undefined,
                city: quotation.company.city || undefined,
                state: quotation.company.state || undefined,
                country: quotation.company.country,
                pincode: quotation.company.pincode || undefined,
                email: quotation.company.email || undefined,
                phone: quotation.company.phone || undefined,
                gstin: quotation.company.gstin || undefined,
                pan: quotation.company.pan || undefined,
                tan: quotation.company.tan || undefined,
                invoiceSettings: quotation.company.invoiceSettings || undefined,
                digitalSignature: quotation.company.digitalSignature || undefined,
                letterhead: quotation.company.letterhead || undefined,
                continuationSheet: quotation.company.continuationSheet || undefined,
                pdfMarginTop: (quotation.company as any).pdfMarginTop || undefined,
                pdfMarginBottom: (quotation.company as any).pdfMarginBottom || undefined,
                pdfMarginLeft: (quotation.company as any).pdfMarginLeft || undefined,
                pdfMarginRight: (quotation.company as any).pdfMarginRight || undefined,
                pdfContinuationTop: (quotation.company as any).pdfContinuationTop || undefined
            },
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
                taxName: quotation.client.taxName || undefined
            } : undefined,
            lead: quotation.lead ? {
                name: quotation.lead.name,
                company: quotation.lead.company || undefined,
                email: quotation.lead.email || undefined,
                phone: quotation.lead.phone || undefined
            } : undefined,
            items: quotation.items.map(item => ({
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
            clientSignature: quotation.clientSignature,
            clientName: quotation.clientName || undefined,
            clientAcceptedAt: quotation.clientAcceptedAt,
            signatureToken: quotation.publicToken || undefined,
            useLetterhead: true
        });

        // Set headers for PDF download
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Quotation-${quotation.quotationNumber}-Signed.pdf"`);
        res.send(pdfBuffer);
    } catch (error: any) {
        console.error('Download signed quotation PDF (public) error:', error);
        res.status(500).json({ error: 'Failed to generate signed PDF', details: error.message });
    }
};

/**
 * Download public quotation PDF by token
 */
export const downloadPDFPublic = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;

        const quotation = await prisma.quotation.findFirst({
            where: {
                publicToken: token,
                isPublicEnabled: true,
                OR: [
                    { publicExpiresAt: null },
                    { publicExpiresAt: { gt: new Date() } }
                ]
            },
            include: {
                company: true,
                client: true,
                lead: true,
                items: {
                    include: {
                        appliedTaxes: true
                    }
                },
            },
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or link expired' });
        }

        // Calculate Tax Breakdown
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: quotation.companyId } });
        const taxMap = new Map<number, string>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t.name));

        const taxBreakdown: Record<string, { name: string; percentage: number; amount: number }> = {};

        ((quotation as any).items || []).forEach((item: any) => {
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
            } else if (item.taxRate || item.tax) {
                const rate = Number(item.taxRate || item.tax);
                if (rate > 0) {
                    const key = `Tax_${rate}`;
                    if (!taxBreakdown[key]) {
                        const resolvedName = taxMap.get(rate) || 'Tax';
                        taxBreakdown[key] = {
                            name: resolvedName,
                            percentage: rate,
                            amount: 0
                        };
                    }
                    const amount = (Number(item.quantity) * Number(item.unitPrice || item.unitPrice) * rate) / 100;
                    taxBreakdown[key].amount += amount;
                }
            }
        });

        const pdfBuffer = await PDFService.generateQuotationPDF({
            taxBreakdown: Object.values(taxBreakdown),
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
            company: {
                name: quotation.company.name,
                logo: quotation.company.logo || undefined,
                address: quotation.company.address || undefined,
                city: quotation.company.city || undefined,
                state: quotation.company.state || undefined,
                country: quotation.company.country,
                pincode: quotation.company.pincode || undefined,
                email: quotation.company.email || undefined,
                phone: quotation.company.phone || undefined,
                gstin: quotation.company.gstin || undefined,
                pan: quotation.company.pan || undefined,
                tan: quotation.company.tan || undefined,
                invoiceSettings: quotation.company.invoiceSettings || undefined,
                digitalSignature: quotation.company.digitalSignature || undefined,
                letterhead: quotation.company.letterhead || undefined,
                continuationSheet: quotation.company.continuationSheet || undefined,
                pdfMarginTop: (quotation.company as any).pdfMarginTop || undefined,
                pdfMarginBottom: (quotation.company as any).pdfMarginBottom || undefined,
                pdfMarginLeft: (quotation.company as any).pdfMarginLeft || undefined,
                pdfMarginRight: (quotation.company as any).pdfMarginRight || undefined,
                pdfContinuationTop: (quotation.company as any).pdfContinuationTop || undefined
            },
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
                taxName: quotation.client.taxName || undefined,
            } : undefined,
            lead: quotation.lead ? {
                name: quotation.lead.name,
                company: quotation.lead.company || undefined,
                email: quotation.lead.email || undefined,
                phone: quotation.lead.phone || undefined
            } : undefined,
            items: quotation.items.map(item => ({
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
            useLetterhead: true
        });

        // Log Activity
        try {
            const ipAddress = (req.headers['x-forwarded-for'] as string) || req.socket.remoteAddress || 'unknown';
            const userAgent = req.headers['user-agent'] || 'unknown';
            await prisma.quotationActivity.create({
                data: {
                    quotationId: quotation.id,
                    type: 'DOWNLOADED',
                    ipAddress,
                    userAgent,
                    deviceType: userAgent.toLowerCase().includes('mobile') ? 'Mobile' : 'Desktop',
                    browser: 'PublicLink'
                }
            });
        } catch (logError) {
            console.error('Failed to log public download activity:', logError);
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Quotation-${quotation.quotationNumber}.pdf"`);
        res.send(pdfBuffer);
    } catch (error: any) {
        console.error('Download public PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF', details: error.message });
    }
};
