import { Response } from 'express';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import { InvoiceService } from '../services/invoice.service';
import { CurrencyService } from '../services/currency.service';
import { nextReminderDate, normalizeReminderFrequency } from '../utils/reminder-frequency';

// Create Quotation
// Create Quotation
export const createQuotation = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        if (!user.companyId) {
            return res.status(400).json({ error: 'User must belong to a company' });
        }

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Quotation' });
        }

        const {
            leadId,
            clientId,
            dealId,
            title,
            description,
            validUntil,
            items,
            paymentTerms,
            deliveryTerms,
            notes,
            discount, // Extract overall discount
            reminderFrequency,
            maxReminders
        } = req.body;

        // Canonical lowercase store ('daily'|'weekly'|'3_days'); legacy uppercase bhi normalize.
        const normalizedReminderFrequency = normalizeReminderFrequency(reminderFrequency);
        if (reminderFrequency && !normalizedReminderFrequency) {
            return res.status(400).json({ error: 'Invalid reminderFrequency. Allowed: daily, weekly, 3_days' });
        }

        // Optional deal link must belong to the caller's company.
        let linkedDeal: { id: string; currency: string } | null = null;
        if (dealId) {
            linkedDeal = await prisma.deal.findFirst({
                where: { id: dealId, companyId: user.companyId },
                select: { id: true, currency: true }
            });
            if (!linkedDeal) {
                return res.status(400).json({ error: 'Invalid deal' });
            }
        }

        // Generate quotation number
        const currentYear = new Date().getFullYear();
        const quotationNumber = await InvoiceService.generateNextNumber(user.companyId, 'QUO', currentYear);

        const requestedTaxRateIds = items.flatMap((item: any) => item.taxRateIds || []);
        const taxRates = await prisma.taxRate.findMany({
            where: {
                id: { in: requestedTaxRateIds },
                companyId: user.companyId,
                isActive: true
            }
        });
        const missingTaxRateIds = [...new Set(requestedTaxRateIds)]
            .filter((id: any) => !taxRates.some(t => t.id === id));
        if (missingTaxRateIds.length > 0) {
            return res.status(400).json({ error: `Invalid or inactive tax rate(s): ${missingTaxRateIds.join(', ')}` });
        }

        const isTaxInclusive = req.body.isTaxInclusive === true || req.body.isTaxInclusive === 'true';

        // Calculate totals
        let subtotal = 0;
        let totalTax = 0;
        let totalDiscount = 0;

        const processedItems = items.map((item: any) => {
            const quantity = Number(item.quantity || 0);
            const unitPrice = Number(item.unitPrice || 0);
            const grossAmount = quantity * unitPrice;
            const discountPercentage = Number(item.discount || 0);
            const itemDiscount = grossAmount * (discountPercentage / 100);
            const netInclusive = grossAmount - itemDiscount;

            let totalTaxPercent = 0;
            (item.taxRateIds || []).forEach((taxId: string) => {
                const taxConfig = taxRates.find(t => t.id === taxId);
                if (taxConfig) totalTaxPercent += Number(taxConfig.percentage || 0);
            });

            let taxableAmount = 0;
            let itemTotalTax = 0;
            let baseGross = 0;
            let baseDiscount = 0;

            if (isTaxInclusive && totalTaxPercent > 0) {
                taxableAmount = netInclusive / (1 + totalTaxPercent / 100);
                itemTotalTax = netInclusive - taxableAmount;
                baseGross = grossAmount / (1 + totalTaxPercent / 100);
                baseDiscount = baseGross * (discountPercentage / 100);
            } else {
                taxableAmount = grossAmount - itemDiscount;
                baseGross = grossAmount;
                baseDiscount = itemDiscount;
            }

            const appliedTaxes = (item.taxRateIds || []).map((taxId: string) => {
                const taxConfig = taxRates.find(t => t.id === taxId);
                const taxPercentage = taxConfig ? Number(taxConfig.percentage) : 0;
                const taxAmount = taxableAmount * (taxPercentage / 100);
                if (!isTaxInclusive) {
                    itemTotalTax += taxAmount;
                }
                return {
                    taxRateId: taxId,
                    name: taxConfig?.name || 'Tax',
                    percentage: taxPercentage,
                    amount: taxAmount
                };
            });

            subtotal += baseGross;
            totalTax += itemTotalTax;
            totalDiscount += baseDiscount;

            return {
                ...item,
                appliedTaxes,
                total: isTaxInclusive ? netInclusive : (taxableAmount + itemTotalTax)
            };
        });

        const overallDiscount = Number(discount || 0);
        const total = subtotal + totalTax - totalDiscount - overallDiscount;

        // Fetch company currency

        // Fetch Client, Lead or Deal to determine currency (client → lead → deal → company)
        let currency = 'INR';
        if (clientId) {
            const client = await prisma.client.findUnique({
                where: { id: clientId },
                select: { currency: true }
            });
            if (client?.currency) currency = client.currency;
        } else if (leadId) {
            const lead = await prisma.lead.findUnique({
                where: { id: leadId },
                select: { currency: true }
            });
            if (lead?.currency) currency = lead.currency;
        } else if (linkedDeal) {
            if (linkedDeal.currency) currency = linkedDeal.currency;
        } else {
            const company = await prisma.company.findUnique({
                where: { id: user.companyId },
                select: { currency: true }
            });
            if (company?.currency) currency = company.currency;
        }

        // Calculate next reminder date if frequency is set
        const nextReminderAt = nextReminderDate(normalizedReminderFrequency);

        // Calculate exchange rate and base currency amount
        let exchangeRate = 1.0;
        let baseCurrencyAmount = total;
        const company = await prisma.company.findUnique({
            where: { id: user.companyId },
            select: { currency: true }
        });
        if (company && company.currency && company.currency.toUpperCase() !== currency.toUpperCase()) {
            const rateInfo = await CurrencyService.convert(total, currency, company.currency, new Date());
            exchangeRate = rateInfo.rate;
            baseCurrencyAmount = rateInfo.convertedAmount;
        }

        // Create quotation
        const quotation = await prisma.quotation.create({
            data: {
                companyId: user.companyId,
                createdBy: user.id,
                leadId,
                clientId,
                dealId,
                quotationNumber,
                title,
                description,
                quotationDate: new Date(),
                validUntil: new Date(validUntil),
                exchangeRate,
                baseCurrencyAmount,
                isTaxInclusive,
                subtotal,
                tax: totalTax,
                discount: overallDiscount,
                total,
                currency: currency, // Store determined currency
                paymentTerms,
                deliveryTerms,
                notes,
                reminderFrequency: normalizedReminderFrequency,
                maxReminders: maxReminders ? parseInt(maxReminders) : 3,
                nextReminderAt,
                items: {
                    create: processedItems.map((item: any) => ({
                        description: item.description,
                        quantity: item.quantity,
                        unit: item.unit,
                        unitPrice: item.unitPrice,
                        hsnSacCode: item.hsnSacCode,
                        discount: item.discount,
                        total: item.total,
                        appliedTaxes: {
                            create: item.appliedTaxes
                        }
                    }))
                }
            },
            include: {
                items: true
            }
        });

        res.status(201).json({
            message: 'Quotation created successfully',
            quotation
        });
    } catch (error: any) {
        console.error('Create quotation error:', error);
        res.status(500).json({ error: 'Failed to create quotation', details: error.message });
    }
};

// Get Quotations
export const getQuotations = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        if (!user.companyId) {
            return res.status(400).json({ error: 'User must belong to a company' });
        }

        const { status, leadId, clientId, dealId, page = 1, limit = 10 } = req.query;

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Base filter
        let where: any = {
            companyId: user.companyId
        };

        // Apply Scope
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'read', 'Quotation', 'createdBy', 'assignedTo'
        );
        where = { ...where, ...scopeFilter };

        if (status) where.status = status;
        if (leadId) where.leadId = leadId;
        if (dealId) where.dealId = dealId;
        if (clientId) {
            where.OR = [
                { clientId: clientId },
                { lead: { convertedToClientId: clientId } }
            ];
        }

        const [quotations, total] = await Promise.all([
            prisma.quotation.findMany({
                where,
                include: {
                    items: true,
                    lead: true,
                    client: true
                },
                orderBy: { createdAt: 'desc' },
                skip: (Number(page) - 1) * Number(limit),
                take: Number(limit)
            }),
            prisma.quotation.count({ where })
        ]);

        res.json({
            quotations,
            pagination: {
                page: Number(page),
                limit: Number(limit),
                total,
                totalPages: Math.ceil(total / Number(limit))
            }
        });
    } catch (error: any) {
        console.error('Get quotations error:', error);
        res.status(500).json({ error: 'Failed to fetch quotations', details: error.message });
    }
};

// Get Single Quotation
// Get Single Quotation
export const getQuotation = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'read')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Scope check
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'read', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] },
            include: {
                items: {
                    include: {
                        appliedTaxes: true
                    }
                },
                lead: true,
                client: true,
                deal: {
                    select: {
                        id: true,
                        name: true
                    }
                },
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
            return res.status(404).json({ error: 'Quotation not found or access denied' });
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

        res.json({ quotation: { ...quotation, items: hydratedItems } });
    } catch (error: any) {
        console.error('Get quotation error:', error);
        res.status(500).json({ error: 'Failed to fetch quotation', details: error.message });
    }
};

// Update Quotation
export const updateQuotation = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'update')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Scope check
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'update', 'Quotation', 'createdBy', 'assignedTo'
        );
        const count = await prisma.quotation.count({
            where: { AND: [{ id }, scopeFilter] }
        });
        if (count === 0) return res.status(403).json({ error: 'Access denied' });

        const {
            title,
            description,
            validUntil,
            status,
            paymentTerms,
            deliveryTerms,
            notes,
            discount, // Extract overall discount
            items,
            reminderFrequency,
            maxReminders
        } = req.body;

        // Prepare update data
        const updateData: any = {
            title,
            description,
            validUntil: validUntil ? new Date(validUntil) : undefined,
            status,
            paymentTerms,
            deliveryTerms,
            notes
        };

        // Recalculate next reminder if frequency changed (canonical lowercase; legacy uppercase normalize).
        if (reminderFrequency) {
            const normalizedReminderFrequency = normalizeReminderFrequency(reminderFrequency);
            if (!normalizedReminderFrequency) {
                return res.status(400).json({ error: 'Invalid reminderFrequency. Allowed: daily, weekly, 3_days' });
            }
            updateData.reminderFrequency = normalizedReminderFrequency;
            updateData.nextReminderAt = nextReminderDate(normalizedReminderFrequency);
        }

        if (maxReminders !== undefined) {
            updateData.maxReminders = parseInt(maxReminders);
        }

        // If items are provided, recalculate totals and update items
        if (items && Array.isArray(items)) {
            const existingQuotation = await prisma.quotation.findFirst({
                where: { id, companyId: user.companyId },
                select: { currency: true, isTaxInclusive: true, companyId: true }
            });

            const currentIsTaxInclusive = req.body.isTaxInclusive !== undefined
                ? (req.body.isTaxInclusive === true || req.body.isTaxInclusive === 'true')
                : Boolean(existingQuotation?.isTaxInclusive);

            if (req.body.isTaxInclusive !== undefined) {
                updateData.isTaxInclusive = currentIsTaxInclusive;
            }

            const taxCompanyId = existingQuotation?.companyId || user.companyId;
            const requestedTaxRateIds = items.flatMap((item: any) => item.taxRateIds || []);
            const taxRates = await prisma.taxRate.findMany({
                where: {
                    id: { in: requestedTaxRateIds },
                    companyId: taxCompanyId,
                    isActive: true
                }
            });
            const missingTaxRateIds = [...new Set(requestedTaxRateIds)]
                .filter((id: any) => !taxRates.some(t => t.id === id));
            if (missingTaxRateIds.length > 0) {
                return res.status(400).json({ error: `Invalid or inactive tax rate(s): ${missingTaxRateIds.join(', ')}` });
            }

            // Calculate totals
            let subtotal = 0;
            let totalTax = 0;
            let totalDiscount = 0;

            const processedItems = items.map((item: any) => {
                const quantity = Number(item.quantity || 0);
                const unitPrice = Number(item.unitPrice || 0);
                const grossAmount = quantity * unitPrice;
                const discountPercentage = Number(item.discount || 0);
                const itemDiscount = grossAmount * (discountPercentage / 100);
                const netInclusive = grossAmount - itemDiscount;

                let totalTaxPercent = 0;
                (item.taxRateIds || []).forEach((taxId: string) => {
                    const taxConfig = taxRates.find(t => t.id === taxId);
                    if (taxConfig) totalTaxPercent += Number(taxConfig.percentage || 0);
                });

                let taxableAmount = 0;
                let itemTotalTax = 0;
                let baseGross = 0;
                let baseDiscount = 0;

                if (currentIsTaxInclusive && totalTaxPercent > 0) {
                    taxableAmount = netInclusive / (1 + totalTaxPercent / 100);
                    itemTotalTax = netInclusive - taxableAmount;
                    baseGross = grossAmount / (1 + totalTaxPercent / 100);
                    baseDiscount = baseGross * (discountPercentage / 100);
                } else {
                    taxableAmount = grossAmount - itemDiscount;
                    baseGross = grossAmount;
                    baseDiscount = itemDiscount;
                }

                const appliedTaxes = (item.taxRateIds || []).map((taxId: string) => {
                    const taxConfig = taxRates.find(t => t.id === taxId);
                    const taxPercentage = taxConfig ? Number(taxConfig.percentage) : 0;
                    const taxAmount = taxableAmount * (taxPercentage / 100);
                    if (!currentIsTaxInclusive) {
                        itemTotalTax += taxAmount;
                    }
                    return {
                        taxRateId: taxId,
                        name: taxConfig?.name || 'Tax',
                        percentage: taxPercentage,
                        amount: taxAmount
                    };
                });

                subtotal += baseGross;
                totalTax += itemTotalTax;
                totalDiscount += baseDiscount;

                return {
                    ...item,
                    appliedTaxes,
                    total: currentIsTaxInclusive ? netInclusive : (taxableAmount + itemTotalTax)
                };
            });

            const overallDiscount = Number(discount || 0);
            const total = subtotal + totalTax - totalDiscount - overallDiscount;

            // Recalculate exchange rate and base currency amount
            const quoCurrency = existingQuotation?.currency || 'INR';

            const company = await prisma.company.findUnique({
                where: { id: user.companyId },
                select: { currency: true }
            });

            let exchangeRate = 1.0;
            let baseCurrencyAmount = total;

            if (company && company.currency && company.currency.toUpperCase() !== quoCurrency.toUpperCase()) {
                const rateInfo = await CurrencyService.convert(total, quoCurrency, company.currency, new Date());
                exchangeRate = rateInfo.rate;
                baseCurrencyAmount = rateInfo.convertedAmount;
            }

            updateData.subtotal = subtotal;
            updateData.tax = totalTax;
            updateData.discount = overallDiscount;
            updateData.total = total;
            updateData.exchangeRate = exchangeRate;
            updateData.baseCurrencyAmount = baseCurrencyAmount;

            // Delete existing items and create new ones
            // We wrap this replacement in a transaction to prevent partial updates / data loss on failure
            const quotation = await prisma.$transaction(async (tx) => {
                await tx.quotationItem.deleteMany({
                    where: { quotationId: id }
                });

                updateData.items = {
                    create: processedItems.map((item: any) => ({
                        description: item.description,
                        quantity: item.quantity,
                        unit: item.unit,
                        unitPrice: item.unitPrice,
                        hsnSacCode: item.hsnSacCode,
                        discount: item.discount,
                        total: item.total,
                        appliedTaxes: {
                            create: item.appliedTaxes
                        }
                    }))
                };

                return await tx.quotation.update({
                    where: { id },
                    data: updateData,
                    include: {
                        items: {
                            include: {
                                appliedTaxes: true
                            }
                        }
                    }
                });
            });

            return res.json({
                message: 'Quotation updated successfully',
                quotation
            });
        }

        const quotation = await prisma.quotation.update({
            where: { id },
            data: updateData,
            include: {
                items: {
                    include: {
                        appliedTaxes: true
                    }
                }
            }
        });

        res.json({
            message: 'Quotation updated successfully',
            quotation
        });
    } catch (error: any) {
        console.error('Update quotation error:', error);
        res.status(500).json({ error: 'Failed to update quotation', details: error.message });
    }
};

// Convert Quotation to Invoice
export const convertQuotationToInvoice = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        if (!user.companyId) {
            return res.status(400).json({ error: 'User must belong to a company' });
        }

        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'update')) {
            return res.status(403).json({ error: 'Access denied: Cannot update Quotation' });
        }
        if (!PermissionService.hasBasicPermission(user, 'Invoice', 'create')) {
            return res.status(403).json({ error: 'Access denied: Cannot create Invoice' });
        }

        // Scope check for Quotation access
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'update', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] },
            include: {
                items: {
                    include: {
                        appliedTaxes: true
                    }
                }
            }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

        // All conversion logic lives in InvoiceService (single source of truth).
        const invoice = await InvoiceService.convertQuotationToInvoice(id, user.companyId);

        res.json({
            message: 'Quotation converted to invoice successfully',
            invoice
        });
    } catch (error: any) {
        console.error('Convert quotation error:', error);
        const status = typeof error?.statusCode === 'number' ? error.statusCode : 500;
        res.status(status).json({ error: error.message || 'Failed to convert quotation' });
    }
};

// Delete Quotation
export const deleteQuotation = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user;
        if (!user) return res.status(401).json({ error: 'Unauthorized' });

        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'delete')) {
            return res.status(403).json({ error: 'Access denied' });
        }

        // Scope check
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'delete', 'Quotation', 'createdBy', 'assignedTo'
        );
        const count = await prisma.quotation.count({
            where: { AND: [{ id }, scopeFilter] }
        });
        if (count === 0) return res.status(403).json({ error: 'Access denied' });

        await prisma.quotation.delete({
            where: { id }
        });

        res.json({ message: 'Quotation deleted successfully' });
    } catch (error: any) {
        console.error('Delete quotation error:', error);
        res.status(500).json({ error: 'Failed to delete quotation', details: error.message });
    }
};

// Download Quotation PDF
export const downloadQuotationPDF = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const { id } = req.params;

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Quotation' });
        }

        // Scope check
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'read', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] },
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

        // Use hydrated items for breakdowns
        (quotation as any).items = hydratedItems;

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

        // Generate PDF
        const pdfBuffer = await PDFService.generateQuotationPDF({
            taxBreakdown: Object.values(taxBreakdown),
            quotationNumber: quotation.quotationNumber,
            quotationDate: quotation.quotationDate,
            validUntil: quotation.validUntil || undefined,
            title: quotation.title || undefined,
            description: quotation.description || undefined,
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
                pdfMarginTop: quotation.company.pdfMarginTop || undefined,
                pdfMarginBottom: quotation.company.pdfMarginBottom || undefined,
                pdfMarginLeft: quotation.company.pdfMarginLeft || undefined,
                pdfMarginRight: quotation.company.pdfMarginRight || undefined,
                pdfContinuationTop: quotation.company.pdfContinuationTop || undefined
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
                tan: quotation.client.tan || undefined,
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
            subtotal: Number(quotation.subtotal),
            tax: Number(quotation.tax),
            discount: Number(quotation.discount),
            total: Number(quotation.total),
            currency: quotation.currency,
            notes: quotation.notes || undefined,
            paymentTerms: quotation.paymentTerms || undefined,
            deliveryTerms: quotation.deliveryTerms || undefined,
            useLetterhead: req.query.useLetterhead === 'true'
        });

        // Set headers for PDF download
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Quotation-${quotation.quotationNumber}.pdf"`);
        res.send(pdfBuffer);
    } catch (error: any) {
        console.error('Download quotation PDF error:', error);
        res.status(500).json({ error: 'Failed to generate PDF', details: error.message });
    }
};

// Download Signed Quotation PDF
export const downloadSignedQuotationPDF = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const { id } = req.params;

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Quotation' });
        }

        // Scope check
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'read', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] },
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
            return res.status(404).json({ error: 'Quotation not found' });
        }

        if (!quotation.clientAcceptedAt || !quotation.clientSignature) {
            return res.status(400).json({ error: 'Quotation has not been accepted by client' });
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
                pdfMarginTop: quotation.company.pdfMarginTop || undefined,
                pdfMarginBottom: quotation.company.pdfMarginBottom || undefined,
                pdfMarginLeft: quotation.company.pdfMarginLeft || undefined,
                pdfMarginRight: quotation.company.pdfMarginRight || undefined,
                pdfContinuationTop: quotation.company.pdfContinuationTop || undefined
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
                appliedTaxes: (item.appliedTaxes as any[] || []).map((t: any) => ({
                    name: t.name,
                    percentage: Number(t.percentage),
                    amount: Number(t.amount)
                }))
            })),
            subtotal: Number(quotation.subtotal),
            tax: Number(quotation.tax),
            discount: Number(quotation.discount),
            total: Number(quotation.total),
            currency: quotation.currency,
            notes: quotation.notes || undefined,
            paymentTerms: quotation.paymentTerms || undefined,
            deliveryTerms: quotation.deliveryTerms || undefined,
            clientSignature: quotation.clientSignature,
            clientName: quotation.clientName || undefined,
            clientAcceptedAt: quotation.clientAcceptedAt,
            signatureToken: quotation.publicToken || undefined,
            useLetterhead: req.query.useLetterhead === 'true'
        });

        // Set headers for PDF download
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="Quotation-${quotation.quotationNumber}-Signed.pdf"`);
        res.send(pdfBuffer);
    } catch (error: any) {
        console.error('Download signed quotation PDF error:', error);
        res.status(500).json({ error: 'Failed to generate signed PDF', details: error.message });
    }
};

// Send Quotation Email to Client
export const sendQuotationEmail = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const { id } = req.params;

        // Check permission
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Quotation' });
        }

        // Scope check
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'update', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] },
            include: {
                items: true,
                lead: true,
                company: true,
                client: true
            }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

        // Check if lead or client has email
        const targetEmail = quotation.lead?.email || quotation.client?.email;
        if (!targetEmail) {
            return res.status(400).json({ error: 'The associated Lead or Client does not have an email address' });
        }

        // Generate public link if not already generated
        let publicToken = quotation.publicToken;
        let publicUrl = '';

        if (!quotation.isPublicEnabled || !quotation.publicToken) {
            const { v4: uuidv4 } = await import('uuid');
            publicToken = uuidv4();
            const publicExpiresAt = new Date();
            publicExpiresAt.setDate(publicExpiresAt.getDate() + 30); // 30 days

            await prisma.quotation.update({
                where: { id },
                data: {
                    publicToken,
                    publicExpiresAt,
                    isPublicEnabled: true,
                    status: 'sent'
                }
            });
        }

        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
        publicUrl = `${frontendUrl}/public/quotations/${publicToken}`;

        // Send email
        const { sendQuotationToClient } = await import('../services/email.service');
        await sendQuotationToClient(quotation, publicUrl);

        res.json({
            message: 'Quotation email sent successfully',
            publicUrl
        });
    } catch (error: any) {
        console.error('Send quotation email error:', error);
        res.status(500).json({ error: 'Failed to send quotation email', details: error.message });
    }
};

// Get Quotation Analytics
export const getQuotationAnalytics = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const { id } = req.params;

        // Check permission (Read access required to view analytics)
        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Quotation' });
        }

        // Scope check
        const scopeFilter = await PermissionService.getScopedWhereClause(
            user, 'Quotation', 'read', 'Quotation', 'createdBy', 'assignedTo'
        );

        const quotation = await prisma.quotation.findFirst({
            where: { AND: [{ id }, scopeFilter] },
            select: {
                id: true,
                viewCount: true,
                lastViewedAt: true,
                emailOpens: true,
                lastEmailOpenedAt: true,
                status: true,
                clientViewedAt: true,
                clientAcceptedAt: true,
                clientRejectedAt: true,
                activities: {
                    orderBy: { createdAt: 'desc' },
                    take: 50
                }
            }
        });

        if (!quotation) {
            return res.status(404).json({ error: 'Quotation not found or access denied' });
        }

        res.json({ analytics: quotation });
    } catch (error: any) {
        console.error('Get quotation analytics error:', error);
        res.status(500).json({ error: 'Failed to fetch quotation analytics', details: error.message });
    }
};

export const duplicateQuotation = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user || !user.companyId) {
            return res.status(401).json({ error: 'Unauthorized' });
        }

        const { id } = req.params;

        if (!PermissionService.hasBasicPermission(user, 'Quotation', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Quotation' });
        }

        const original = await prisma.quotation.findFirst({
            where: { id, companyId: user.companyId },
            include: {
                items: {
                    include: {
                        appliedTaxes: true
                    }
                }
            }
        });

        if (!original) {
            return res.status(404).json({ error: 'Quotation not found' });
        }

        const year = new Date().getFullYear();
        const quotationNumber = await InvoiceService.generateNextNumber(user.companyId, 'QUO', year);

        const cloned = await prisma.$transaction(async (tx) => {
            return await tx.quotation.create({
                data: {
                    companyId: user.companyId,
                    createdBy: user.id,
                    leadId: original.leadId,
                    clientId: original.clientId,
                    dealId: original.dealId,
                    quotationNumber,
                    title: `${original.title} (Copy)`,
                    description: original.description,
                    quotationDate: new Date(),
                    validUntil: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
                    exchangeRate: original.exchangeRate,
                    baseCurrencyAmount: original.baseCurrencyAmount,
                    subtotal: original.subtotal,
                    tax: original.tax,
                    discount: original.discount,
                    total: original.total,
                    currency: original.currency,
                    paymentTerms: original.paymentTerms,
                    deliveryTerms: original.deliveryTerms,
                    notes: original.notes,
                    reminderFrequency: original.reminderFrequency,
                    maxReminders: original.maxReminders,
                    items: {
                        create: original.items.map(item => ({
                            description: item.description,
                            quantity: item.quantity,
                            unit: item.unit,
                            unitPrice: item.unitPrice,
                            hsnSacCode: item.hsnSacCode,
                            discount: item.discount,
                            total: item.total,
                            appliedTaxes: {
                                create: item.appliedTaxes.map(t => ({
                                    taxRateId: t.taxRateId,
                                    name: t.name,
                                    percentage: t.percentage,
                                    amount: t.amount
                                }))
                            }
                        }))
                    }
                },
                include: {
                    items: true
                }
            });
        });

        try {
            await prisma.quotationActivity.create({
                data: {
                    quotationId: cloned.id,
                    type: 'CREATED',
                    metadata: {
                        userId: user.id,
                        userName: `${user.firstName} ${user.lastName}`,
                        clonedFrom: original.quotationNumber
                    }
                }
            });
        } catch (logError) {
            console.error('Failed to log quotation duplication activity:', logError);
        }

        res.status(201).json({
            message: 'Quotation duplicated successfully',
            quotation: cloned
        });
    } catch (error: any) {
        console.error('Duplicate quotation error:', error);
        res.status(500).json({ error: 'Failed to duplicate quotation', details: error.message });
    }
};
