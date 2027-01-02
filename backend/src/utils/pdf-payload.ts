/**
 * Shared PDF payload builders for invoices and quotations across staff,
 * portal, public-link, and background email/scheduler callers.
 *
 * Ensures every caller passes `company.id` (required for tenant-scoped S3 reads
 * in public/cron paths without AsyncLocalStorage auth context), statutory IDs
 * (`gstin`, `pan`, `tan`), `bank*` fields, `invoiceSettings`, `includeBankDetails`,
 * and `isTaxInclusive` uniformly.
 */

export interface TaxBreakdownEntry {
    name: string;
    percentage: number;
    amount: number;
}

export function hydrateTaxBreakdown(
    items: any[] = [],
    taxRates: Array<{ id?: string; name: string; percentage: any }> = []
): TaxBreakdownEntry[] {
    const taxMap = new Map<number, string>();
    taxRates.forEach((t) => taxMap.set(Number(t.percentage), t.name));

    const breakdown: Record<string, TaxBreakdownEntry> = {};

    items.forEach((item: any) => {
        if (item.appliedTaxes && item.appliedTaxes.length > 0) {
            item.appliedTaxes.forEach((tax: any) => {
                const percentage = Number(tax.percentage);
                const key = `${tax.name}_${percentage}`;
                if (!breakdown[key]) {
                    breakdown[key] = { name: tax.name, percentage, amount: 0 };
                }
                breakdown[key].amount += Number(tax.amount);
            });
        } else if (item.taxRate || item.tax) {
            const rate = Number(item.taxRate || item.tax);
            if (rate > 0) {
                const key = `Tax_${rate}`;
                if (!breakdown[key]) {
                    breakdown[key] = {
                        name: taxMap.get(rate) || 'Tax',
                        percentage: rate,
                        amount: 0,
                    };
                }
                const unitPrice = Number(item.rate ?? item.unitPrice ?? 0);
                breakdown[key].amount += (Number(item.quantity || 0) * unitPrice * rate) / 100;
            }
        }
    });

    return Object.values(breakdown);
}

export function buildCompanyPdfContext(company: any) {
    if (!company) return { name: '' };
    return {
        id: company.id || undefined,
        name: company.name,
        logo: company.logo || undefined,
        address: company.address || undefined,
        city: company.city || undefined,
        state: company.state || undefined,
        country: company.country || undefined,
        pincode: company.pincode || undefined,
        email: company.email || undefined,
        phone: company.phone || undefined,
        gstin: company.gstin || undefined,
        pan: company.pan || undefined,
        tan: company.tan || undefined,
        digitalSignature: company.digitalSignature || undefined,
        letterhead: company.letterhead || undefined,
        continuationSheet: company.continuationSheet || undefined,
        pdfMarginTop: company.pdfMarginTop ?? undefined,
        pdfMarginBottom: company.pdfMarginBottom ?? undefined,
        pdfMarginLeft: company.pdfMarginLeft ?? undefined,
        pdfMarginRight: company.pdfMarginRight ?? undefined,
        pdfContinuationTop: company.pdfContinuationTop ?? undefined,
        bankName: company.bankName || undefined,
        bankAccountName: company.bankAccountName || undefined,
        bankAccountNumber: company.bankAccountNumber || undefined,
        bankIfscCode: company.bankIfscCode || undefined,
        bankBranch: company.bankBranch || undefined,
        invoiceSettings: company.invoiceSettings || undefined,
    };
}

export function buildPartyPdfContext(party: any) {
    if (!party) return undefined;
    return {
        name: party.name,
        company: party.companyName || party.company || undefined,
        email: party.email || undefined,
        phone: party.phone || undefined,
        mobile: party.mobile || undefined,
        address: party.address || undefined,
        city: party.city || undefined,
        state: party.state || undefined,
        country: party.country || undefined,
        pincode: party.pincode || undefined,
        gstin: party.gstin || undefined,
        pan: party.pan || undefined,
        tan: party.tan || undefined,
        website: party.website || undefined,
        taxName: party.taxName || undefined,
    };
}

export function buildInvoicePdfPayload(
    invoice: any,
    options: { useLetterhead: boolean; taxRates?: Array<{ id?: string; name: string; percentage: any }> }
) {
    const items = invoice.items || [];
    const taxBreakdown = hydrateTaxBreakdown(items, options.taxRates || []);

    return {
        invoiceNumber: invoice.invoiceNumber,
        invoiceDate: invoice.invoiceDate,
        dueDate: invoice.dueDate || undefined,
        notes: invoice.notes || undefined,
        terms: invoice.terms || undefined,
        currency: invoice.currency,
        isTaxInclusive: Boolean(invoice.isTaxInclusive),
        subtotal: Number(invoice.subtotal),
        tax: Number(invoice.tax),
        discount: Number(invoice.discount),
        total: Number(invoice.total),
        client: buildPartyPdfContext(invoice.client),
        items: items.map((item: any) => ({
            description: item.description,
            quantity: Number(item.quantity),
            unit: item.unit || undefined,
            rate: Number(item.rate ?? item.unitPrice ?? 0),
            discount: Number(item.discount || 0),
            hsnSacCode: item.hsnSacCode || undefined,
            appliedTaxes: (item.appliedTaxes || []).map((t: any) => ({
                name: t.name,
                percentage: Number(t.percentage),
                amount: Number(t.amount),
            })),
        })),
        taxBreakdown,
        company: buildCompanyPdfContext(invoice.company),
        invoiceSettings: invoice.company?.invoiceSettings || undefined,
        useLetterhead: options.useLetterhead,
        includeBankDetails: invoice.includeBankDetails,
    };
}

export function buildQuotationPdfPayload(
    quotation: any,
    options: {
        useLetterhead: boolean;
        taxRates?: Array<{ id?: string; name: string; percentage: any }>;
        includeClientSignature?: boolean;
    }
) {
    const items = quotation.items || [];
    const taxBreakdown = hydrateTaxBreakdown(items, options.taxRates || []);

    return {
        taxBreakdown,
        quotationNumber: quotation.quotationNumber,
        quotationDate: quotation.quotationDate,
        validUntil: quotation.validUntil || undefined,
        title: quotation.title || undefined,
        description: quotation.description || undefined,
        notes: quotation.notes || undefined,
        paymentTerms: quotation.paymentTerms || undefined,
        deliveryTerms: quotation.deliveryTerms || undefined,
        currency: quotation.currency,
        isTaxInclusive: Boolean(quotation.isTaxInclusive),
        subtotal: Number(quotation.subtotal),
        tax: Number(quotation.tax),
        discount: Number(quotation.discount),
        total: Number(quotation.total),
        company: buildCompanyPdfContext(quotation.company),
        invoiceSettings: quotation.company?.invoiceSettings || undefined,
        client: buildPartyPdfContext(quotation.client),
        lead: quotation.lead
            ? {
                  name: quotation.lead.name,
                  company: quotation.lead.company || undefined,
                  email: quotation.lead.email || undefined,
                  phone: quotation.lead.phone || undefined,
              }
            : undefined,
        items: items.map((item: any) => ({
            description: item.description,
            quantity: Number(item.quantity),
            unit: item.unit || undefined,
            rate: Number(item.unitPrice ?? item.rate ?? 0),
            discount: Number(item.discount || 0),
            hsnSacCode: item.hsnSacCode || undefined,
            appliedTaxes: (item.appliedTaxes || []).map((t: any) => ({
                name: t.name,
                percentage: Number(t.percentage),
                amount: Number(t.amount),
            })),
        })),
        ...(options.includeClientSignature
            ? {
                  clientSignature: quotation.clientSignature || undefined,
                  clientName: quotation.clientName || undefined,
                  clientAcceptedAt: quotation.clientAcceptedAt || undefined,
                  signatureToken: quotation.publicToken || undefined,
              }
            : {}),
        useLetterhead: options.useLetterhead,
    };
}
