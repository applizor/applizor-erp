import prisma from '../prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import * as accountingService from './accounting.service';
import { CurrencyService } from './currency.service';
import { buildInvoicePdfPayload } from '../utils/pdf-payload';

/**
 * Error carrying an HTTP status so controllers can answer 400/404 instead of a
 * generic 500 (e.g. quotation conversion gaps that are user-fixable).
 */
export class InvoiceServiceError extends Error {
    statusCode: number;

    constructor(message: string, statusCode = 400) {
        super(message);
        this.name = 'InvoiceServiceError';
        this.statusCode = statusCode;
    }
}

// Money is only ever handled as Decimal at 2 decimal places, rounded half-up.
const round2 = (value: Decimal.Value): Decimal =>
    new Decimal(value).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

interface TaxLine {
    taxRateId: string | null;
    name: string;
    percentage: Decimal;
    amount: Decimal;
}

/**
 * Splits a 2dp tax total across tax lines proportionally to their percentage.
 * Every line is rounded half-up and the rounding remainder is applied to the
 * last line, so the sum of the lines always equals `taxTotal` exactly.
 */
const distributeTax = (
    taxTotal: Decimal,
    taxes: { taxRateId: string | null; name: string; percentage: Decimal.Value }[]
): TaxLine[] => {
    if (taxes.length === 0) return [];

    const totalPercent = taxes.reduce((sum, t) => sum.plus(new Decimal(t.percentage)), new Decimal(0));
    const lines: TaxLine[] = taxes.map(t => ({
        taxRateId: t.taxRateId,
        name: t.name,
        percentage: new Decimal(t.percentage),
        amount: totalPercent.gt(0)
            ? round2(taxTotal.mul(t.percentage).div(totalPercent))
            : round2(taxTotal.div(taxes.length)),
    }));

    const distributed = lines.reduce((sum, line) => sum.plus(line.amount), new Decimal(0));
    const remainder = taxTotal.minus(distributed);
    if (!remainder.isZero() && lines.length > 0) {
        lines[lines.length - 1].amount = lines[lines.length - 1].amount.plus(remainder);
    }

    return lines;
};

export interface InvoiceItemInput {
    description: string;
    quantity: number;
    rate: number;
    taxRateIds?: string[]; // Multiple tax rates
    hsnSacCode?: string;
    discount?: number; // Optional item-level discount percentage
    explicitAppliedTaxes?: any[]; // For strictly converting quotations with snapshot taxes
}

export interface CreateInvoiceInput {
    companyId: string;
    clientId: string;
    invoiceDate: Date;
    dueDate: Date;
    items: (InvoiceItemInput & { unit?: string; taxRateId?: string })[];
    currency?: string;
    notes?: string;
    terms?: string;
    discount?: number; // Overall discount amount
    type?: string;
    projectId?: string;
    isRecurring?: boolean;
    recurringInterval?: string;
    recurringStartDate?: Date;
    recurringEndDate?: Date;
    recurringNextRun?: Date;
    includeBankDetails?: boolean;
    subscriptionDetails?: {
        planId: string;
        name: string;
    };
    customPaymentUrl?: string;
    isTaxInclusive?: boolean;
}

export class InvoiceService {
    /**
     * Centralized sequence number generator for Invoices and Quotations.
     * The sequence row is claimed with an atomic upsert increment, so
     * concurrent callers (inside or outside a transaction) always get
     * distinct values. Pass the create transaction as `tx` to make the
     * number claim and the document insert one atomic unit.
     */
    static async generateNextNumber(
        companyId: string,
        prefix: 'INV' | 'QTN' | 'QUO' = 'INV',
        year: number = new Date().getFullYear(),
        tx?: any
    ): Promise<string> {
        const db = tx || prisma;
        const padLen = prefix === 'QUO' ? 4 : 5;

        // 1. Atomically claim the next sequence value (row lock + increment).
        const sequence = await db.invoiceSequence.upsert({
            where: {
                companyId_prefix_year: { companyId, prefix, year }
            },
            update: { lastSeq: { increment: 1 } },
            create: { companyId, prefix, year, lastSeq: 1 }
        });

        let candidateSeq: number = sequence.lastSeq;

        // 2. Self-heal: if the DB already holds a higher number (restore/import/
        // manual data), continue after it so the sequence never duplicates one.
        const prefixYearPattern = `${prefix}-${year}-`;

        let highestDbSeq = 0;
        if (prefix === 'QUO') {
            const maxQuotation = await db.quotation.findFirst({
                where: {
                    companyId,
                    quotationNumber: { startsWith: prefixYearPattern }
                },
                orderBy: { quotationNumber: 'desc' },
                select: { quotationNumber: true }
            });
            if (maxQuotation?.quotationNumber) {
                const parts = maxQuotation.quotationNumber.split('-');
                if (parts.length >= 3) {
                    const parsed = parseInt(parts[parts.length - 1], 10);
                    if (!isNaN(parsed)) highestDbSeq = parsed;
                }
            }
        } else {
            const maxInvoice = await db.invoice.findFirst({
                where: {
                    companyId,
                    invoiceNumber: { startsWith: prefixYearPattern }
                },
                orderBy: { invoiceNumber: 'desc' },
                select: { invoiceNumber: true }
            });
            if (maxInvoice?.invoiceNumber) {
                const parts = maxInvoice.invoiceNumber.split('-');
                if (parts.length >= 3) {
                    const parsed = parseInt(parts[parts.length - 1], 10);
                    if (!isNaN(parsed)) highestDbSeq = parsed;
                }
            }
        }

        if (highestDbSeq >= candidateSeq) {
            candidateSeq = highestDbSeq + 1;
        }

        // 3. Skip numbers that already exist (e.g. after a rolled-back retry).
        let candidateNumber = `${prefix}-${year}-${String(candidateSeq).padStart(padLen, '0')}`;
        let attempts = 0;
        while (attempts < 1000) {
            let exists = false;
            if (prefix === 'QUO') {
                const existing = await db.quotation.findFirst({
                    where: { companyId, quotationNumber: candidateNumber },
                    select: { id: true }
                });
                exists = !!existing;
            } else {
                const existing = await db.invoice.findFirst({
                    where: { companyId, invoiceNumber: candidateNumber },
                    select: { id: true }
                });
                exists = !!existing;
            }

            if (!exists) break;

            candidateSeq++;
            candidateNumber = `${prefix}-${year}-${String(candidateSeq).padStart(padLen, '0')}`;
            attempts++;
        }

        // 4. Persist the final value when self-heal/skip advanced past the claim.
        if (candidateSeq > sequence.lastSeq) {
            await db.invoiceSequence.update({
                where: {
                    companyId_prefix_year: { companyId, prefix, year }
                },
                data: { lastSeq: candidateSeq }
            });
        }

        return candidateNumber;
    }

    /**
     * Computes 2dp-rounded line/header money for invoice items.
     * - Tax-inclusive: taxable = round2(line value / (1 + Σtax%)), tax lines split
     *   the rounded remainder, so taxable + Σtax lines == the line value exactly.
     * - Tax-exclusive: taxable = round2(line value after item discount), tax lines
     *   are rounded per rate and the header tax is their exact sum.
     * - Snapshot taxes (quotation conversion / recurring clone) keep their stored
     *   percentages and amounts instead of being repriced from live TaxRate rows.
     */
    private static computeTotals(
        items: (InvoiceItemInput & { unit?: string; taxRateId?: string })[],
        isTaxInclusive: boolean,
        taxRates: { id: string; name: string; percentage: any }[]
    ) {
        let subtotal = new Decimal(0);
        let totalTax = new Decimal(0);

        const processedItems = items.map(item => {
            const quantity = new Decimal(item.quantity || 0);
            const rate = new Decimal(item.rate || 0);
            const grossAmount = quantity.mul(rate);
            const discountPercentage = new Decimal(item.discount || 0);
            const itemDiscount = grossAmount.mul(discountPercentage).div(100);
            const netAmount = grossAmount.minus(itemDiscount); // inclusive of tax when isTaxInclusive

            const hasSnapshot = Array.isArray(item.explicitAppliedTaxes) && item.explicitAppliedTaxes.length > 0;

            let taxLines: TaxLine[];
            let taxableAmount: Decimal;
            let itemTax: Decimal;

            if (hasSnapshot) {
                taxLines = item.explicitAppliedTaxes!.map(t => ({
                    taxRateId: t.taxRateId ?? null,
                    name: t.name || 'Tax',
                    percentage: new Decimal(t.percentage || 0),
                    amount: round2(t.amount || 0),
                }));
                const snapshotTax = taxLines.reduce((sum, line) => sum.plus(line.amount), new Decimal(0));
                if (isTaxInclusive) {
                    // The inclusive line value is authoritative: taxable is the remainder.
                    taxableAmount = round2(netAmount).minus(snapshotTax);
                    itemTax = snapshotTax;
                } else {
                    taxableAmount = round2(netAmount);
                    itemTax = snapshotTax;
                }
            } else {
                const taxes = (item.taxRateIds || [])
                    .map(id => {
                        const cfg = taxRates.find(t => t.id === id);
                        return cfg
                            ? { taxRateId: id, name: cfg.name || 'Tax', percentage: new Decimal(cfg.percentage || 0) }
                            : null;
                    })
                    .filter((t): t is { taxRateId: string; name: string; percentage: Decimal } => !!t && t.percentage.gt(0));
                const totalPercent = taxes.reduce((sum, t) => sum.plus(t.percentage), new Decimal(0));

                if (isTaxInclusive && totalPercent.gt(0)) {
                    taxableAmount = round2(netAmount.div(totalPercent.plus(100).div(100)));
                    itemTax = round2(netAmount).minus(taxableAmount);
                    taxLines = distributeTax(itemTax, taxes);
                } else {
                    taxableAmount = round2(netAmount);
                    taxLines = distributeTax(round2(taxableAmount.mul(totalPercent).div(100)), taxes);
                    itemTax = taxLines.reduce((sum, line) => sum.plus(line.amount), new Decimal(0));
                }
            }

            subtotal = subtotal.plus(taxableAmount);
            totalTax = totalTax.plus(itemTax);

            return {
                ...item,
                discount: discountPercentage,
                amount: taxableAmount, // taxable amount, net of item discount
                appliedTaxes: taxLines
            };
        });

        return { processedItems, subtotal, totalTax };
    }

    /**
     * Create a new invoice with its items
     */
    static async createInvoice(data: CreateInvoiceInput) {
        // Explicitly remove createdBy and subscriptionDetails if present in the input
        const { items: rawItems, createdBy, subscriptionDetails, ...invoiceData } = data as any;
        const items = rawItems as (InvoiceItemInput & { unit?: string; taxRateId?: string })[];

        // Ensure dates are valid Date objects
        const invoiceDate = new Date(invoiceData.invoiceDate);
        const dueDate = new Date(invoiceData.dueDate);

        // Fetch tax rates only if needed (if explicit taxes are NOT provided)
        const taxRateIdsToFetch = items
            .filter(item => !item.explicitAppliedTaxes && item.taxRateIds)
            .flatMap(item => item.taxRateIds || []);

        const taxRates = await prisma.taxRate.findMany({
            where: {
                id: { in: taxRateIdsToFetch },
                companyId: invoiceData.companyId,
                isActive: true
            }
        });

        const missingTaxRateIds = [...new Set(taxRateIdsToFetch)]
            .filter(id => !taxRates.some(t => t.id === id));
        if (missingTaxRateIds.length > 0) {
            throw new Error(`Invalid or inactive tax rate(s): ${missingTaxRateIds.join(', ')}`);
        }

        const isTaxInclusive = Boolean((invoiceData as any).isTaxInclusive);
        const { processedItems, subtotal, totalTax } = InvoiceService.computeTotals(items, isTaxInclusive, taxRates);

        const overallDiscount = round2(invoiceData.discount || 0);
        const total = round2(subtotal.plus(totalTax).minus(overallDiscount));

        // Invoice numbering happens inside the create transaction (atomic claim).
        const prefix = invoiceData.type === 'quotation' ? 'QTN' : 'INV';
        const currentYear = new Date().getFullYear();

        // Check currency and calculate conversion
        let exchangeRate: Decimal | null = null;
        let baseCurrencyAmount: Decimal | null = null;
        if (invoiceData.currency) {
            const company = await prisma.company.findUnique({
                where: { id: invoiceData.companyId },
                select: { currency: true }
            });
            if (company && company.currency && company.currency.toUpperCase() !== invoiceData.currency.toUpperCase()) {
                const rateInfo = await CurrencyService.convert(Number(total), invoiceData.currency, company.currency, invoiceDate);
                exchangeRate = new Decimal(rateInfo.rate);
                baseCurrencyAmount = new Decimal(rateInfo.convertedAmount);
            } else {
                exchangeRate = new Decimal(1.0);
                baseCurrencyAmount = new Decimal(total);
            }
        }

        // Strip empty/invalid projectId to avoid foreign key violation
        const { projectId: _rawProjectId, ...restInvoiceData } = invoiceData as any;
        const cleanInvoiceData = _rawProjectId ? { ...restInvoiceData, projectId: _rawProjectId } : restInvoiceData;

        const executeCreate = () => prisma.$transaction(async (tx) => {
            // Claim the number inside the same transaction as the insert, so the
            // sequence increment and the invoice row commit (or roll back) together.
            const invoiceNumber = await InvoiceService.generateNextNumber(
                invoiceData.companyId,
                prefix as any,
                currentYear,
                tx
            );

            const invoice = await tx.invoice.create({
                data: {
                    ...cleanInvoiceData,
                    invoiceDate, // Use explicitly parsed date
                    dueDate,     // Use explicitly parsed date
                    invoiceNumber,
                    subtotal,
                    tax: totalTax,
                    discount: overallDiscount,
                    total,
                    exchangeRate,
                    baseCurrencyAmount,
                    status: invoiceData.type === 'quotation' ? 'sent' : 'draft',
                    isRecurring: invoiceData.isRecurring || false,
                    recurringInterval: invoiceData.recurringInterval,
                    recurringStartDate: invoiceData.recurringStartDate ? new Date(invoiceData.recurringStartDate) : undefined,
                    recurringEndDate: invoiceData.recurringEndDate ? new Date(invoiceData.recurringEndDate) : undefined,
                    recurringNextRun: invoiceData.recurringNextRun ? new Date(invoiceData.recurringNextRun) : (invoiceData.isRecurring ? new Date(invoiceData.recurringStartDate || Date.now()) : undefined),
                    nextOccurrence: invoiceData.recurringNextRun ? new Date(invoiceData.recurringNextRun) : (invoiceData.isRecurring ? new Date(invoiceData.recurringStartDate || Date.now()) : undefined),
                    recurringStatus: invoiceData.isRecurring ? 'active' : undefined,
                    items: {
                        create: processedItems.map(item => ({
                            description: item.description,
                            quantity: new Decimal(item.quantity),
                            rate: new Decimal(item.rate),
                            unit: item.unit,
                            amount: item.amount,
                            hsnSacCode: item.hsnSacCode,
                            discount: item.discount,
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
                    client: true,
                    items: {
                        include: {
                            appliedTaxes: true
                        }
                    }
                }
            });

            // Log activity
            await tx.auditLog.create({
                data: {
                    companyId: invoiceData.companyId,
                    action: 'CREATE',
                    module: 'INVOICE',
                    entityType: 'Invoice',
                    entityId: invoice.id,
                    details: `Created invoice ${invoiceNumber}`
                }
            });

            // Create Subscription Record if this is a new subscription
            if (subscriptionDetails) {
                const subDetails = subscriptionDetails;
                await tx.subscription.create({
                    data: {
                        companyId: invoiceData.companyId,
                        clientId: invoiceData.clientId,
                        name: subDetails.name,
                        plan: subDetails.name, // Legacy fallback
                        planId: subDetails.planId,
                        amount: new Decimal(total), // Use invoice total as subscription amount
                        billingCycle: invoiceData.recurringInterval || 'monthly',
                        startDate: invoiceData.recurringStartDate || new Date(),
                        status: 'active',
                        nextBillingDate: invoiceData.recurringNextRun
                    }
                });
            }

            // Auto-post inside transaction for atomic safety
            if (invoice.type !== 'quotation' && invoice.status === 'sent') {
                await accountingService.postInvoiceToLedger(invoice.id, invoice.companyId, tx);
            }

            return invoice;
        });

        // Retry on a unique-number collision (P2002): another writer took the
        // number between our claim and insert. Max 3 attempts, then surface it.
        const MAX_ATTEMPTS = 3;
        for (let attempt = 1; ; attempt++) {
            try {
                return await executeCreate();
            } catch (error: any) {
                if (error?.code !== 'P2002' || attempt >= MAX_ATTEMPTS) {
                    console.error('Create Invoice Transaction Failed:', error);
                    throw error;
                }
                console.warn(`Invoice number collision (attempt ${attempt}/${MAX_ATTEMPTS}), retrying with the next number...`);
            }
        }
    }

    /**
     * Delete an invoice — HARD DELETE only allowed for draft invoices.
     * Non-draft invoices must be cancelled instead (GST compliance: invoice numbers cannot be reused).
     */
    static async deleteInvoice(id: string, companyId: string) {
        const invoice = await prisma.invoice.findFirst({
            where: { id, companyId },
        });

        if (!invoice) {
            throw new Error('Invoice not found');
        }

        // Only draft invoices can be hard-deleted (number was never filed with GST)
        if (invoice.status !== 'draft') {
            throw new Error(
                'Cannot delete a non-draft invoice. Please cancel it instead. ' +
                'Invoice numbers are permanent for GST compliance and cannot be reused.'
            );
        }

        return await prisma.$transaction(async (tx) => {
            // Unlink any quotation that was converted to this invoice
            await tx.quotation.updateMany({
                where: { convertedToInvoiceId: id },
                data: {
                    status: 'sent',
                    convertedToInvoiceId: null,
                    convertedAt: null
                }
            });

            // Log deletion
            await tx.auditLog.create({
                data: {
                    companyId,
                    action: 'DELETE',
                    module: 'INVOICE',
                    entityType: 'Invoice',
                    entityId: id,
                    details: `Deleted draft invoice ${invoice.invoiceNumber}`
                }
            });

            // Cleanup ledger
            await accountingService.deleteLedgerPostings(invoice.invoiceNumber, invoice.companyId, tx);

            return await tx.invoice.delete({
                where: { id }
            });
        });
    }

    /**
     * Cancel an invoice (soft delete) — sets status to 'cancelled'.
     * The invoice number is permanently reserved and NEVER reused (GST compliance).
     * Cancelled invoices appear in GSTR-1 filings.
     */
    static async cancelInvoice(id: string, companyId: string, reason?: string) {
        const invoice = await prisma.invoice.findFirst({
            where: { id, companyId },
        });

        if (!invoice) {
            throw new Error('Invoice not found');
        }

        if (invoice.status === 'cancelled') {
            throw new Error('Invoice is already cancelled');
        }

        if (invoice.status === 'draft') {
            throw new Error('Draft invoices should be deleted, not cancelled');
        }

        return await prisma.$transaction(async (tx) => {
            // Update invoice status to cancelled
            const updated = await tx.invoice.update({
                where: { id },
                data: {
                    status: 'cancelled',
                    cancelledAt: new Date(),
                    cancelledReason: reason || null
                }
            });

            // Unlink any quotation that was converted to this invoice
            await tx.quotation.updateMany({
                where: { convertedToInvoiceId: id },
                data: {
                    status: 'sent',
                    convertedToInvoiceId: null,
                    convertedAt: null
                }
            });

            // Log cancellation
            await tx.auditLog.create({
                data: {
                    companyId,
                    action: 'CANCEL',
                    module: 'INVOICE',
                    entityType: 'Invoice',
                    entityId: id,
                    details: `Cancelled invoice ${invoice.invoiceNumber}${reason ? ` — Reason: ${reason}` : ''}`
                }
            });

            // Cleanup payment ledger entries FIRST (before invoice ledger)
            // Payment reference format: PAY-{full paymentId} (collision-free)
            const payments = await tx.payment.findMany({
                where: { invoiceId: id, status: 'success' }
            });
            for (const payment of payments) {
                const paymentRef = accountingService.paymentLedgerReference(payment.id);
                await accountingService.deleteLedgerPostings(paymentRef, invoice.companyId, tx);
            }

            // Cleanup invoice ledger postings (Sales + GST entries)
            await accountingService.deleteLedgerPostings(invoice.invoiceNumber, invoice.companyId, tx);

            // Invoice number is NEVER reused — critical for GST compliance.
            // Cancelled invoices are removed from GST reports (ledger entries deleted)
            // but remain in the database with their original number for audit trail.

            return updated;
        });
    }

    /**
     * Get invoice dashboard statistics
     */
    static async getDashboardStats(companyId: string) {
        const stats = await prisma.invoice.groupBy({
            by: ['status'],
            where: { companyId },
            _sum: {
                total: true,
                paidAmount: true
            },
            _count: true
        });

        const overdueCount = await prisma.invoice.count({
            where: {
                companyId,
                status: { notIn: ['paid', 'cancelled'] },
                dueDate: { lt: new Date() }
            }
        });

        // Overdue outstanding amount (status filter ke saath consistent).
        const overdueAgg = await prisma.invoice.aggregate({
            where: {
                companyId,
                status: { notIn: ['paid', 'cancelled'] },
                dueDate: { lt: new Date() }
            },
            _sum: { total: true, paidAmount: true }
        });
        const overdueAmount = Number(overdueAgg._sum.total ?? 0) - Number(overdueAgg._sum.paidAmount ?? 0);

        return {
            byStatus: stats,
            overdueCount,
            overdueAmount: Math.max(0, overdueAmount)
        };
    }

    /**
     * Record a payment for an invoice
     */
    static async recordPayment(invoiceId: string, amount: number, paymentMethod: string, transactionId?: string, companyId?: string, paymentDate?: Date | string) {
        const result = await prisma.$transaction(async (tx) => {
            const invoice = await tx.invoice.findFirst({
                where: { id: invoiceId, companyId }
            });

            if (!invoice) throw new Error('Invoice not found');

            if (invoice.status === 'cancelled') {
                throw new Error('Cannot record payment on a cancelled invoice');
            }

            // Overpay / non-positive guard: invoice balance se zyada payment Debtors corrupt karti hai
            const remainingBalance = Number(invoice.total) - Number(invoice.paidAmount);
            if (!Number.isFinite(amount) || amount <= 0 || amount > remainingBalance + 0.01) {
                throw new Error('Payment amount exceeds invoice balance');
            }

            const newPaidAmount = Number(invoice.paidAmount) + amount;
            let status = invoice.status;

            if (newPaidAmount >= Number(invoice.total)) {
                status = 'paid';
            } else if (newPaidAmount > 0) {
                status = 'partial';
            }

            const existingInvoice = await tx.invoice.findFirst({ where: { id: invoiceId, companyId } });
            if (!existingInvoice) throw new Error('Invoice not found');

            const updatedInvoice = await tx.invoice.update({
                where: { id: invoiceId },
                data: {
                    paidAmount: new Decimal(newPaidAmount),
                    status
                }
            });

            const pay = await tx.payment.create({
                data: {
                    invoiceId,
                    amount: new Decimal(amount),
                    paymentMethod,
                    transactionId,
                    paymentDate: paymentDate ? new Date(paymentDate) : new Date(),
                    status: 'success'
                }
            });

            // Post to Ledger inside the transaction
            if (companyId) {
                await accountingService.postPaymentToLedger(pay.id, companyId, tx);
                if (status !== 'draft') {
                    await accountingService.postInvoiceToLedger(invoiceId, companyId, tx);
                }
            }

            return updatedInvoice;
        });

        return result;
    }

    /**
     * Process all recurring invoices that are due for generation
     */
    static async processRecurringInvoices() {
        const today = new Date();
        const dueInvoices = await prisma.invoice.findMany({
            where: {
                isRecurring: true,
                recurringStatus: 'active',
                status: { notIn: ['cancelled'] },
                OR: [
                    { nextOccurrence: { lte: today } },
                    { recurringNextRun: { lte: today } }
                ],
                AND: [
                    {
                        OR: [
                            { recurringEndDate: null },
                            { recurringEndDate: { gte: today } }
                        ]
                    }
                ]
            },
            include: {
                items: {
                    include: {
                        appliedTaxes: true
                    }
                },
            }
        });

        const results = [];
        for (const source of dueInvoices) {
            try {
                // Clone the invoice
                const newInvoice = await InvoiceService.createInvoice({
                    companyId: source.companyId,
                    clientId: source.clientId,
                    invoiceDate: new Date(),
                    dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000), // Default 30 days
                    items: source.items.map(item => ({
                        description: item.description,
                        quantity: Number(item.quantity),
                        rate: Number(item.rate),
                        hsnSacCode: item.hsnSacCode || undefined,
                        unit: item.unit || undefined,
                        discount: Number(item.discount),
                        // Keep the original tax snapshot; never reprice from live TaxRate rows
                        explicitAppliedTaxes: item.appliedTaxes.length > 0
                            ? item.appliedTaxes.map(at => ({
                                taxRateId: at.taxRateId,
                                name: at.name,
                                percentage: Number(at.percentage),
                                amount: Number(at.amount),
                            }))
                            : undefined,
                    })),
                    currency: source.currency,
                    notes: source.notes || undefined,
                    terms: source.terms || undefined,
                    discount: Number(source.discount),
                    isTaxInclusive: source.isTaxInclusive,
                    type: 'invoice'
                });

                // Update the source invoice's next occurrence
                const nextDate = InvoiceService.calculateNextOccurrence(source.recurringNextRun || source.nextOccurrence || new Date(), source.recurringInterval || 'monthly');

                await prisma.invoice.update({
                    where: { id: source.id },
                    data: {
                        recurringNextRun: nextDate,
                        nextOccurrence: nextDate, // Keep both in sync for now
                    }
                });

                results.push({ sourceId: source.id, newId: newInvoice.id });
            } catch (error) {
                console.error(`Failed to generate recurring invoice for ${source.id}:`, error);
            }
        }
        return results;
    }

    private static calculateNextOccurrence(startDate: Date, interval: string): Date {
        const date = new Date(startDate);
        switch (interval.toLowerCase()) {
            case 'daily': date.setDate(date.getDate() + 1); break;
            case 'weekly': date.setDate(date.getDate() + 7); break;
            case 'monthly': date.setMonth(date.getMonth() + 1); break;
            case 'quarterly': date.setMonth(date.getMonth() + 3); break;
            case 'yearly': date.setFullYear(date.getFullYear() + 1); break;
            default: date.setMonth(date.getMonth() + 1);
        }
        return date;
    }

    /**
     * Convert a quotation into a full invoice.
     * Single source of truth for both conversion endpoints:
     * - preserves isTaxInclusive and the quotation's tax snapshot amounts,
     * - falls back to legacy scalar tax (taxRateId / tax %) when no snapshot rows exist,
     * - resolves the client from the quotation, its deal or the converted lead
     *   (self-heal via lead.convertedToClientId), otherwise a clear 400 (never an FK 500),
     * - idempotent: a converted quotation returns the same invoice on repeat calls.
     */
    static async convertQuotationToInvoice(quotationId: string, companyId: string) {
        const quotation = await prisma.quotation.findFirst({
            where: { id: quotationId, companyId },
            include: {
                deal: {
                    select: { clientId: true }
                },
                items: {
                    include: {
                        appliedTaxes: true
                    }
                }
            }
        });

        if (!quotation) {
            throw new InvoiceServiceError('Quotation not found', 404);
        }

        // Idempotency: one quotation converts to exactly one invoice.
        if (quotation.convertedToInvoiceId) {
            const existingInvoice = await prisma.invoice.findFirst({
                where: { id: quotation.convertedToInvoiceId, companyId }
            });
            if (existingInvoice) {
                return existingInvoice;
            }
            // Invoice was deleted → allow re-conversion.
        }

        // Resolve the client: direct field, the linked deal's client, or self-heal from the converted lead.
        let clientId = quotation.clientId ?? quotation.deal?.clientId ?? null;
        if (!clientId && quotation.leadId) {
            const lead = await prisma.lead.findFirst({ where: { id: quotation.leadId, companyId } });
            if (lead?.convertedToClientId) {
                clientId = lead.convertedToClientId;
            }
        }
        if (!clientId) {
            throw new InvoiceServiceError(
                'Quotation has no client. Convert the linked lead to a client first.',
                400
            );
        }

        const client = await prisma.client.findFirst({ where: { id: clientId, companyId } });
        if (!client) {
            throw new InvoiceServiceError('Quotation client not found in this company', 400);
        }
        if (clientId !== quotation.clientId) {
            // Self-heal so downstream screens see the resolved client.
            await prisma.quotation.update({
                where: { id: quotation.id },
                data: { clientId }
            });
        }

        // Legacy/tax-exclusive quotes may carry a stale overall discount.
        let overallDiscount = new Decimal(quotation.discount || 0);
        if (!quotation.isTaxInclusive) {
            const totalItemDiscount = quotation.items.reduce((acc, item) => {
                const gross = new Decimal(item.quantity).mul(item.unitPrice);
                return acc.plus(gross.mul(item.discount || 0).div(100));
            }, new Decimal(0));
            const legacyCalcDiscount = new Decimal(quotation.subtotal)
                .plus(quotation.tax)
                .minus(totalItemDiscount)
                .minus(quotation.total);
            if (legacyCalcDiscount.gte(0) && legacyCalcDiscount.minus(overallDiscount).abs().gt(0.01)) {
                overallDiscount = legacyCalcDiscount;
            }
        }

        // Legacy scalar-tax items without appliedTaxes rows: match the stored % to a company rate.
        const needsPercentMatch = quotation.items.filter(item =>
            (item.appliedTaxes?.length || 0) === 0 && !item.taxRateId && Number(item.tax) > 0
        );
        const companyTaxRates = needsPercentMatch.length > 0
            ? await prisma.taxRate.findMany({ where: { companyId, isActive: true } })
            : [];

        const items = quotation.items.map(item => {
            const appliedTaxes = item.appliedTaxes || [];
            const mapped: InvoiceItemInput & { unit?: string } = {
                description: item.description,
                quantity: Number(item.quantity),
                rate: Number(item.unitPrice),
                unit: item.unit || undefined,
                discount: Number(item.discount || 0),
                hsnSacCode: item.hsnSacCode || undefined,
            };

            if (appliedTaxes.length > 0) {
                // Snapshot amounts are preserved verbatim (never recomputed from %).
                mapped.explicitAppliedTaxes = appliedTaxes.map(t => ({
                    taxRateId: t.taxRateId,
                    name: t.name,
                    percentage: Number(t.percentage),
                    amount: Number(t.amount),
                }));
            } else if (item.taxRateId) {
                mapped.taxRateIds = [item.taxRateId];
            } else if (Number(item.tax) > 0) {
                const match = companyTaxRates.find(r => Number(r.percentage) === Number(item.tax));
                if (!match) {
                    throw new InvoiceServiceError(
                        `Quotation item "${item.description}" has ${Number(item.tax)}% tax but no matching TaxRate is configured`,
                        400
                    );
                }
                mapped.taxRateIds = [match.id];
            }

            return mapped;
        });

        const invoice = await InvoiceService.createInvoice({
            companyId: quotation.companyId,
            clientId,
            invoiceDate: new Date(),
            dueDate: new Date(Date.now() + 15 * 24 * 60 * 60 * 1000), // Default 15 days for converted
            items,
            currency: quotation.currency,
            notes: quotation.notes || undefined,
            terms: quotation.paymentTerms || undefined, // Map paymentTerms to terms
            discount: Math.max(0, Number(overallDiscount)),
            isTaxInclusive: Boolean(quotation.isTaxInclusive),
            type: 'invoice'
        });

        // Claim the conversion. If a concurrent request won the race, discard our
        // duplicate draft and return the winner's invoice instead.
        const claimed = await prisma.quotation.updateMany({
            where: { id: quotationId, companyId, convertedToInvoiceId: null },
            data: {
                status: 'accepted',
                convertedToInvoiceId: invoice.id,
                convertedAt: new Date()
            }
        });

        if (claimed.count === 0) {
            const current = await prisma.quotation.findFirst({
                where: { id: quotationId, companyId },
                select: { convertedToInvoiceId: true }
            });
            if (current?.convertedToInvoiceId && current.convertedToInvoiceId !== invoice.id) {
                await prisma.invoice.deleteMany({ where: { id: invoice.id, status: 'draft' } });
                const winner = await prisma.invoice.findFirst({
                    where: { id: current.convertedToInvoiceId, companyId }
                });
                if (winner) return winner;
            }
        }

        return invoice;
    }

    /**
     * Send email reminders for all overdue invoices
     */
    static async sendOverdueReminders() {
        const today = new Date();
        const overdueInvoices = await prisma.invoice.findMany({
            where: {
                status: { in: ['sent', 'partial'] },
                dueDate: { lt: today },
            },
            include: { client: true, company: true, items: { include: { appliedTaxes: true } } }
        });

        const results = [];
        for (const invoice of overdueInvoices) {
            if (invoice.client?.email) {
                try {
                    const pdfBuffer = await (require('./pdf.service').PDFService.generateInvoicePDF(
                        buildInvoicePdfPayload(invoice, { useLetterhead: true })
                    ));
                    // Use public invoice URL if available for direct payment
                    const reminderUrl = (invoice as any).isPublicEnabled && (invoice as any).publicToken
                        ? `${process.env.FRONTEND_URL || 'http://localhost:3000'}/public/invoices/${(invoice as any).publicToken}`
                        : undefined;
                    await (require('./email.service').sendInvoiceEmail(invoice.client.email, invoice, pdfBuffer, true, reminderUrl));
                    results.push(invoice.id);
                } catch (e) {
                    console.error(`Failed to send reminder for ${invoice.invoiceNumber}`, e);
                }
            }
        }
        return results;
    }

    /**
     * Update an existing invoice
     */
    static async updateInvoice(id: string, data: CreateInvoiceInput) {
        // Explicitly remove createdBy if present in the input
        const { items: rawItems, createdBy, ...invoiceData } = data as any;
        const items = rawItems as (InvoiceItemInput & { unit?: string })[];

        // Ensure dates are valid Date objects
        const invoiceDate = new Date(invoiceData.invoiceDate);
        const dueDate = new Date(invoiceData.dueDate);

        // Calculate subtotal and total tax (same 2dp pipeline as create)
        const existingInvoice = await prisma.invoice.findUnique({
            where: { id },
            select: { isTaxInclusive: true, companyId: true }
        });

        const isTaxInclusive = invoiceData.isTaxInclusive !== undefined
            ? Boolean(invoiceData.isTaxInclusive)
            : Boolean(existingInvoice?.isTaxInclusive);

        const taxCompanyId = invoiceData.companyId || existingInvoice?.companyId;
        if (!taxCompanyId) {
            throw new Error('Company context is required to validate tax rates');
        }

        const requestedTaxRateIds = items.flatMap(item => item.taxRateIds || []);
        const taxRates = await prisma.taxRate.findMany({
            where: {
                id: { in: requestedTaxRateIds },
                companyId: taxCompanyId,
                isActive: true
            }
        });

        const missingTaxRateIds = [...new Set(requestedTaxRateIds)]
            .filter(id => !taxRates.some(t => t.id === id));
        if (missingTaxRateIds.length > 0) {
            throw new Error(`Invalid or inactive tax rate(s): ${missingTaxRateIds.join(', ')}`);
        }

        const { processedItems, subtotal, totalTax } = InvoiceService.computeTotals(items, isTaxInclusive, taxRates);

        const overallDiscount = round2(invoiceData.discount || 0);
        const total = round2(subtotal.plus(totalTax).minus(overallDiscount));

        // Check currency and calculate conversion
        let exchangeRate: Decimal | null = null;
        let baseCurrencyAmount: Decimal | null = null;
        if (invoiceData.currency) {
            const company = await prisma.company.findUnique({
                where: { id: invoiceData.companyId },
                select: { currency: true }
            });
            if (company && company.currency && company.currency.toUpperCase() !== invoiceData.currency.toUpperCase()) {
                const rateInfo = await CurrencyService.convert(Number(total), invoiceData.currency, company.currency, invoiceDate);
                exchangeRate = new Decimal(rateInfo.rate);
                baseCurrencyAmount = new Decimal(rateInfo.convertedAmount);
            } else {
                exchangeRate = new Decimal(1.0);
                baseCurrencyAmount = new Decimal(total);
            }
        }

        const result = await prisma.$transaction(async (tx) => {
            const existingInvoice = await tx.invoice.findFirst({ where: { id, companyId: invoiceData.companyId } });
            if (!existingInvoice) throw new Error('Invoice not found');

            await tx.invoiceItem.deleteMany({
                where: {
                    invoiceId: id,
                    invoice: { companyId: invoiceData.companyId }
                }
            });

            // Strip empty/invalid projectId to avoid foreign key violation
            const { projectId: _rawProjectId2, ...restUpdateData } = invoiceData as any;
            const cleanUpdateData = _rawProjectId2 ? { ...restUpdateData, projectId: _rawProjectId2 } : restUpdateData;

            const invoice = await tx.invoice.update({
                where: { id },
                data: {
                    ...cleanUpdateData,
                    isTaxInclusive,
                    invoiceDate,
                    dueDate,
                    subtotal,
                    tax: totalTax,
                    discount: overallDiscount, // Only store the overall/global discount
                    total,
                    exchangeRate,
                    baseCurrencyAmount,
                    isRecurring: invoiceData.isRecurring || false,
                    recurringInterval: invoiceData.recurringInterval,
                    recurringStartDate: invoiceData.recurringStartDate ? new Date(invoiceData.recurringStartDate) : undefined,
                    recurringEndDate: invoiceData.recurringEndDate ? new Date(invoiceData.recurringEndDate) : null,
                    nextOccurrence: invoiceData.nextOccurrence ? new Date(invoiceData.nextOccurrence) : undefined,
                    items: {
                        create: processedItems.map(item => ({
                            description: item.description,
                            quantity: new Decimal(item.quantity),
                            rate: new Decimal(item.rate),
                            unit: item.unit,
                            amount: item.amount,
                            hsnSacCode: item.hsnSacCode,
                            discount: item.discount,
                            appliedTaxes: {
                                create: item.appliedTaxes
                            }
                        }))
                    }
                },
                include: {
                    client: true,
                    items: {
                        include: {
                            appliedTaxes: true
                        }
                    }
                }
            });

            // Log activity
            await tx.auditLog.create({
                data: {
                    companyId: invoiceData.companyId,
                    action: 'UPDATE',
                    module: 'INVOICE',
                    entityType: 'Invoice',
                    entityId: invoice.id,
                    details: `Updated invoice ${invoice.invoiceNumber}`
                }
            });

            // Sync ledger inside transaction for safety
            await accountingService.postInvoiceToLedger(id, invoiceData.companyId, tx);

            return invoice;
        });

        return result;
    }
}

export const invoiceService = new InvoiceService();
