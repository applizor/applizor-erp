import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { PDFService } from '../services/pdf.service';
import paymentService from '../services/payment.service';
import { getPlanFeatures } from '../middleware/enforcePlanLimit';
import { sanitizeCompanyIn } from '../utils/company-safe';

/**
 * Get public invoice details by token
 */
export const getInvoiceByToken = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;

        const invoice = await prisma.invoice.findFirst({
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
                items: {
                    include: {
                        appliedTaxes: true
                    }
                },
                payments: {
                    orderBy: { createdAt: 'desc' }
                },
            },
        });

        if (!invoice) {
            return res.status(404).json({ error: 'Invoice not found or link expired' });
        }

        const { StorageService } = await import('../services/storage.service');

        if (invoice.company) {
            if (invoice.company.logo) invoice.company.logo = await StorageService.getFileUrl(invoice.company.logo, invoice.companyId);
            if (invoice.company.digitalSignature) invoice.company.digitalSignature = await StorageService.getFileUrl(invoice.company.digitalSignature, invoice.companyId);
            if (invoice.company.letterhead) invoice.company.letterhead = await StorageService.getFileUrl(invoice.company.letterhead, invoice.companyId);
            if (invoice.company.continuationSheet) invoice.company.continuationSheet = await StorageService.getFileUrl(invoice.company.continuationSheet, invoice.companyId);
        }

        // Update Analytics: View Count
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
                    browser: 'PublicLink'
                }
            })
        ]);

        // Hydrate appliedTaxes for legacy invoices
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: invoice.companyId } });
        const taxMap = new Map<number, any>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t));

        const hydratedItems = invoice.items.map((item: any) => {
            if ((!item.appliedTaxes || item.appliedTaxes.length === 0)) {
                const legacyRate = Number(item.taxRate) || Number(item.tax) || 0;
                if (legacyRate > 0) {
                    const taxConfig = taxMap.get(legacyRate);
                    const quantity = Number(item.quantity);
                    const unitPrice = Number(item.rate || item.unitPrice || 0);
                    const amount = (quantity * unitPrice * legacyRate) / 100;

                    return {
                        ...item,
                        appliedTaxes: [{
                            id: 'legacy-hydrate',
                            invoiceItemId: item.id,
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

        res.json({ invoice: sanitizeCompanyIn({ ...invoice, items: hydratedItems }) });
    } catch (error: any) {
        console.error('Get public invoice error:', error);
        res.status(500).json({ error: 'Failed to fetch invoice', details: error.message });
    }
};

/**
 * Download public invoice PDF by token
 */
export const downloadPDFPublic = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;

        const invoice = await prisma.invoice.findFirst({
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
                items: {
                    include: {
                        appliedTaxes: true
                    }
                },
            },
        });

        if (!invoice) {
            return res.status(404).json({ error: 'Invoice not found or link expired' });
        }

        // Calculate Tax Breakdown
        const allTaxRates = await prisma.taxRate.findMany({ where: { companyId: invoice.companyId } });
        const taxMap = new Map<number, string>();
        allTaxRates.forEach(t => taxMap.set(Number(t.percentage), t.name));

        const taxBreakdown: Record<string, { name: string; percentage: number; amount: number }> = {};

        ((invoice as any).items || []).forEach((item: any) => {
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
                    const amount = (Number(item.quantity) * Number(item.rate || item.unitPrice) * rate) / 100;
                    taxBreakdown[key].amount += amount;
                }
            }
        });

        const pdfBuffer = await PDFService.generateInvoicePDF({
            invoiceNumber: invoice.invoiceNumber,
            invoiceDate: invoice.invoiceDate,
            dueDate: invoice.dueDate || undefined,
            notes: invoice.notes || undefined,
            terms: invoice.terms || undefined,
            currency: invoice.currency,
            subtotal: Number(invoice.subtotal),
            tax: Number(invoice.tax),
            discount: Number(invoice.discount),
            total: Number(invoice.total),
            client: invoice.client ? {
                name: invoice.client.name,
                company: (invoice.client as any).companyName || undefined,
                email: invoice.client.email || undefined,
                phone: invoice.client.phone || undefined,
                mobile: (invoice.client as any).mobile || undefined,
                address: invoice.client.address || undefined,
                city: invoice.client.city || undefined,
                state: invoice.client.state || undefined,
                country: invoice.client.country || undefined,
                pincode: invoice.client.pincode || undefined,
                gstin: invoice.client.gstin || undefined,
                pan: invoice.client.pan || undefined,
                website: invoice.client.website || undefined,
            } : undefined,
            items: ((invoice as any).items || []).map((item: any) => ({
                description: item.description,
                quantity: Number(item.quantity),
                unit: item.unit || undefined,
                unitPrice: Number(item.rate || item.unitPrice || 0),
                discount: Number(item.discount || 0),
                hsnSacCode: item.hsnSacCode || undefined,
                appliedTaxes: item.appliedTaxes ? (item.appliedTaxes as any[]).map((t: any) => ({
                    name: t.name,
                    percentage: Number(t.percentage),
                    amount: Number(t.amount)
                })) : undefined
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
            invoiceSettings: (invoice.company as any).invoiceSettings || undefined,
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
                    browser: 'PublicLink'
                }
            });
        } catch (logError) {
            console.error('Failed to log public download activity:', logError);
        }

        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Invoice-${invoice.invoiceNumber}.pdf"`);
        res.send(pdfBuffer);
    } catch (error: any) {
        console.error('Download public PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF', details: error.message });
    }
};

/**
 * Create a payment link for a public invoice (no auth required)
 */
export const createPublicPaymentLink = async (req: Request, res: Response) => {
    try {
        const { token } = req.params;

        const invoice = await prisma.invoice.findFirst({
            where: {
                publicToken: token,
                isPublicEnabled: true,
                status: { notIn: ['paid', 'cancelled', 'draft'] },
                OR: [
                    { publicExpiresAt: null },
                    { publicExpiresAt: { gt: new Date() } }
                ]
            },
            include: { client: true, company: true },
        });

        if (!invoice) {
            return res.status(404).json({ error: 'Invoice not found, expired, or already paid' });
        }

        // Check if payment gateway is enabled for this company
        const features = await getPlanFeatures(invoice.companyId);
        if (!features.whiteLabel) {
            return res.status(403).json({ error: 'Payment gateway is not enabled for this company' });
        }

        // Load company payment config
        const company = await prisma.company.findUnique({
            where: { id: invoice.companyId },
            select: { paymentConfig: true },
        });

        const paymentConfig = (company?.paymentConfig as any) || {};
        const preferredGateway = paymentConfig.preferredGateway || 'razorpay';

        const balance = Number(invoice.total) - Number(invoice.paidAmount);
        if (balance <= 0) {
            return res.status(400).json({ error: 'Invoice is already fully paid' });
        }

        let checkoutUrl: string;
        let orderId: string;

        if (preferredGateway === 'cashfree') {
            const returnUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/payment/callback?gateway=cashfree`;
            const cfOrder = await paymentService.createCashfreeOrder(
                balance,
                invoice.clientId || 'guest',
                invoice.client?.phone || '9999999999',
                invoice.client?.email || 'customer@acme.com',
                returnUrl,
                paymentConfig
            );
            const isProd = process.env.NODE_ENV === 'production';
            checkoutUrl = isProd
                ? `https://api.cashfree.com/pg/view/checkout?session_id=${cfOrder.payment_session_id}`
                : `https://sandbox.cashfree.com/pg/view/checkout?session_id=${cfOrder.payment_session_id}`;
            orderId = cfOrder.order_id ?? '';
        } else if (preferredGateway === 'paypal') {
            const paypalOrder = await paymentService.createPaypalOrder(
                balance,
                invoice.currency || 'USD',
                paymentConfig
            );
            const approveLink = paypalOrder.links.find((l: any) => l.rel === 'approve')?.href;
            if (!approveLink) throw new Error('PayPal approval link missing');
            checkoutUrl = approveLink;
            orderId = paypalOrder.id;
        } else {
            // Default to Razorpay
            const rzpLink = await paymentService.createPaymentLink(
                {
                    amount: balance,
                    currency: 'INR',
                    description: `Payment for Invoice ${invoice.invoiceNumber}`,
                    customer: {
                        name: invoice.client?.name || 'Customer',
                        email: invoice.client?.email || '',
                        contact: invoice.client?.phone || '',
                    },
                    notes: {
                        invoiceId: invoice.id,
                        invoiceNumber: invoice.invoiceNumber,
                    },
                    callback_url: `${process.env.FRONTEND_URL || 'http://localhost:3000'}/payment/callback?gateway=razorpay`,
                },
                paymentConfig
            );
            checkoutUrl = rzpLink.short_url;
            orderId = rzpLink.id;
        }

        // Save payment record
        await prisma.payment.create({
            data: {
                invoiceId: invoice.id,
                amount: balance,
                paymentDate: new Date(),
                paymentMethod: preferredGateway,
                gateway: preferredGateway,
                gatewayOrderId: orderId,
                status: 'pending',
            },
        });

        res.json({ checkoutUrl, orderId, amount: balance });
    } catch (error: any) {
        console.error('Create public payment link error:', error);
        res.status(500).json({ error: 'Failed to create payment link', details: error.message });
    }
};
