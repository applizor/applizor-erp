import axios from 'axios';
import FormData from 'form-data';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import prisma from '../prisma/client';
import { StorageService } from './storage.service';
import { escapeHtml, sanitizeImageDataUri, sanitizeRichHtml } from '../utils/html';
import { getCompanyIdFromContext } from '../utils/context';

const GOTENBERG_URL = process.env.GOTENBERG_URL || 'http://gotenberg:3000';

interface PDFData {
    quotationNumber?: string;
    invoiceNumber?: string;
    quotationDate?: Date;
    invoiceDate?: Date;
    validUntil?: Date;
    dueDate?: Date;
    title?: string;
    description?: string;
    company: {
        id?: string;
        name: string;
        logo?: string;
        address?: string;
        city?: string;
        state?: string;
        country?: string;
        pincode?: string;
        email?: string;
        phone?: string;
        gstin?: string;
        digitalSignature?: string;
        letterhead?: string;
        continuationSheet?: string;
        pdfMarginTop?: number;
        pdfContinuationTop?: number;
        pdfMarginBottom?: number;
        pdfMarginLeft?: number;
        pdfMarginRight?: number;
        bankName?: string;
        bankAccountName?: string;
        bankAccountNumber?: string;
        bankIfscCode?: string;
        bankBranch?: string;
        pan?: string;
        tan?: string;
        invoiceSettings?: any;
    };
    invoiceSettings?: any;
    useLetterhead?: boolean;
    includeBankDetails?: boolean;
    client?: {
        name: string;
        company?: string;
        email?: string;
        phone?: string;
        address?: string;
        city?: string;
        state?: string;
        country?: string;
        pincode?: string;
        gstin?: string;
        pan?: string;
        website?: string;
        taxName?: string;
        mobile?: string;
        tan?: string;
    };
    lead?: {
        name: string;
        company?: string;
        email?: string;
        phone?: string;
        address?: string;
        city?: string;
        state?: string;
        country?: string;
        pincode?: string;
        gstin?: string;
        pan?: string;
        website?: string;
        taxName?: string;
        mobile?: string;
        tan?: string;
    };
    items: Array<{
        description: string;
        quantity: number;
        unitPrice?: number;
        rate?: number;
        unit?: string;
        discount?: number;
        hsnSacCode?: string;
        appliedTaxes?: Array<{ name: string; percentage: number; amount: number }>;
    }>;
    subtotal: number;
    tax: number;
    discount: number;
    total: number;
    currency: string;
    isTaxInclusive?: boolean;
    notes?: string;
    clientSignature?: string;
    clientName?: string;
    clientAcceptedAt?: Date;
    signatureToken?: string;
    project?: { name: string };
    date?: Date;
    content?: string;
    companySignature?: string;
    signerIp?: string;
    signedAt?: Date;
    companySignedAt?: Date;
    id?: string;
    taxBreakdown?: Array<{ name: string; percentage: number; amount: number }>;
    terms?: string;
    paymentTerms?: string;
    deliveryTerms?: string;
}

export class PDFService {
    // Perf audit #8: letterhead/logo har PDF par refetch hote hain. Chhota LRU
    // (content path → base64 data URI, max 100 entries, oldest eviction).
    private static readonly IMAGE_CACHE_MAX = 100;
    private static readonly imageBase64Cache = new Map<string, string>();

    private static cacheImage(key: string, value: string): void {
        PDFService.imageBase64Cache.delete(key);
        PDFService.imageBase64Cache.set(key, value);
        while (PDFService.imageBase64Cache.size > PDFService.IMAGE_CACHE_MAX) {
            const oldestKey = PDFService.imageBase64Cache.keys().next().value;
            if (oldestKey === undefined) break;
            PDFService.imageBase64Cache.delete(oldestKey);
        }
    }

    public static async getImageBase64(filePath: string | undefined, companyId?: string): Promise<string | undefined> {
        if (!filePath) return undefined;

        // If it's already a base64, return as is
        if (filePath.startsWith('data:')) return filePath;

        // Tenant boundary: storage read current company ke prefix ke andar hi
        // hota hai (StorageService enforce karta hai). Bahar wali key -> ''.
        const resolvedCompanyId = companyId || getCompanyIdFromContext();

        // SSRF guard: arbitrary http(s) URLs kabhi fetch nahi hote. Full storage URL
        // ko StorageService key me map karke padha jata hai; baaki external URL reject.
        const isHttpUrl = /^https?:\/\//i.test(filePath);
        const extractFn = (StorageService as any).extractKeyForCompany;
        const storageKey = isHttpUrl
            ? (typeof extractFn === 'function'
                ? await extractFn.call(StorageService, filePath, resolvedCompanyId)
                : StorageService.extractKey(filePath))
            : filePath;
        if (isHttpUrl && (!storageKey || storageKey === filePath)) return '';

        const cacheKey = resolvedCompanyId ? `${resolvedCompanyId}::${filePath}` : filePath;
        const cached = PDFService.imageBase64Cache.get(cacheKey);
        if (cached) {
            // Touch: LRU recency refresh.
            PDFService.imageBase64Cache.delete(cacheKey);
            PDFService.imageBase64Cache.set(cacheKey, cached);
            return cached;
        }

        try {
            // StorageService hi ekmatra reader hai (S3/local/Microsoft keys).
            const fileBuffer = await StorageService.getFileBuffer(storageKey, resolvedCompanyId);

            if (fileBuffer) {
                const cleanPath = filePath.split('?')[0];
                const extension = path.extname(cleanPath).substring(1).toLowerCase() || 'png';
                const mimeMap: Record<string, string> = {
                    png: 'image/png',
                    jpg: 'image/jpeg',
                    jpeg: 'image/jpeg',
                    webp: 'image/webp',
                    gif: 'image/gif',
                    svg: 'image/svg+xml',
                };
                const mimeType = mimeMap[extension] || 'image/jpeg';
                const dataUri = `data:${mimeType};base64,${fileBuffer.toString('base64')}`;
                PDFService.cacheImage(cacheKey, dataUri);
                return dataUri;
            }
        } catch (error: any) {
            console.error('[PDFService] Error converting image to base64:', error.message);
        }
        // Raw value HTML attribute me jata hai - kabhi fallback me nahi bhejte.
        return '';
    }

    /**
     * Generate standard @page CSS for backgrounds and margins
     */
    public static async getBackgroundCSS(
        company: any,
        useLetterhead: boolean,
        marginOverrides?: {
            pdfMarginTop?: number | null;
            pdfContinuationTop?: number | null;
            pdfMarginBottom?: number | null;
            pdfMarginLeft?: number | null;
            pdfMarginRight?: number | null;
        },
        letterheadMode?: string
    ): Promise<string> {
        if (!useLetterhead) {
            return `
            @page { margin: 40px; }
            body { margin: 0; padding: 0; }
            `;
        }

        const isPdfAsset = (p?: string) => !!p && p.split('?')[0].toLowerCase().endsWith('.pdf');
        const isFirstPageOnly = letterheadMode === 'MODE_B';

        const isLetterheadPDF = isPdfAsset(company?.letterhead);
        const isContinuationPDF = isPdfAsset(company?.continuationSheet);

        const letterheadBase64 = !isLetterheadPDF ? await this.getImageBase64(company?.letterhead, company?.id) : undefined;
        const continuationBase64 = (!isFirstPageOnly && !isContinuationPDF)
            ? await this.getImageBase64(company?.continuationSheet, company?.id)
            : undefined;

        const marginTop = marginOverrides?.pdfMarginTop ?? company?.pdfMarginTop ?? 180;
        const contTop = marginOverrides?.pdfContinuationTop ?? company?.pdfContinuationTop ?? 80;
        const marginBottom = marginOverrides?.pdfMarginBottom ?? company?.pdfMarginBottom ?? 80;
        const marginLeft = marginOverrides?.pdfMarginLeft ?? company?.pdfMarginLeft ?? 40;
        const marginRight = marginOverrides?.pdfMarginRight ?? company?.pdfMarginRight ?? 40;

        if (isFirstPageOnly) {
            return `
        @page {
            margin: 40px;
        }
        @page:first {
            margin: ${marginTop}px ${marginRight}px ${marginBottom}px ${marginLeft}px;
            ${letterheadBase64 ? `background-image: url('${letterheadBase64}'); background-size: 100% 100%;` : ''}
        }
        body { 
            margin: 0;
            padding: 0;
            background: transparent !important;
        }
        `;
        }

        return `
        @page {
            margin: ${contTop}px ${marginRight}px ${marginBottom}px ${marginLeft}px;
            ${continuationBase64 ? `background-image: url('${continuationBase64}'); background-size: 100% 100%;` : ''}
        }
        @page:first {
            margin-top: ${marginTop}px;
            ${letterheadBase64 ? `background-image: url('${letterheadBase64}'); background-size: 100% 100%;` : ''}
        }
        body { 
            margin: 0;
            padding: 0;
            background: transparent !important;
        }
        `;
    }

    /**
     * Generate HTML template for Quotations/Invoices
     */
    private static async generateHTML(data: PDFData, type: 'QUOTATION' | 'INVOICE', isSigned: boolean = false): Promise<string> {
        const formatCurrency = (amount: number) => {
            return new Intl.NumberFormat(data.currency === 'INR' ? 'en-IN' : 'en-US', {
                style: 'currency',
                currency: data.currency,
                minimumFractionDigits: 2
            }).format(amount);
        };

        const formatDate = (date: Date) => {
            return new Date(date).toLocaleDateString('en-IN', {
                year: 'numeric',
                month: 'short',
                day: 'numeric'
            });
        };

        const formatDateTime = (date: Date) => {
            return new Date(date).toLocaleString('en-IN', {
                day: 'numeric', month: 'short', year: 'numeric',
                hour: '2-digit', minute: '2-digit', hour12: true
            });
        };

        const number = type === 'QUOTATION' ? data.quotationNumber : data.invoiceNumber;
        const mainDate = type === 'QUOTATION' ? data.quotationDate : data.invoiceDate;
        const subDate = type === 'QUOTATION' ? data.validUntil : data.dueDate;
        const subDateLabel = type === 'QUOTATION' ? 'Valid Till' : 'Due Date';
        const recipient = data.client || data.lead;

        const invoiceSettings = data.invoiceSettings || (data.company as any)?.invoiceSettings || {};
        const showLogo = invoiceSettings.showLogo !== false;
        const showHeader = invoiceSettings.showHeader !== false;
        const showGstin = invoiceSettings.showGstin !== false;
        const showPan = invoiceSettings.showPan !== false;
        const showClientGstin = invoiceSettings.showClientGstin !== false;
        const showClientPan = invoiceSettings.showClientPan !== false;
        const showClientContact = invoiceSettings.showClientContact !== false;
        const showHsnSac = invoiceSettings.showHsnSac !== false;
        const showUnit = invoiceSettings.showUnit !== false;
        const showDiscount = invoiceSettings.showDiscount !== false;
        const showTaxBreakdown = invoiceSettings.showTaxBreakdown !== false;
        const showBankDetails = invoiceSettings.showBankDetails !== false;
        const showNotes = invoiceSettings.showNotes !== false;
        const showTerms = invoiceSettings.showTerms !== false;
        const showSignature = invoiceSettings.showSignature !== false;

        const backgroundCSS = await this.getBackgroundCSS(data.company, !!data.useLetterhead);
        const logoBase64 = await this.getImageBase64(data.company.logo, data.company.id);
        const digitalSignatureBase64 = await this.getImageBase64(data.company.digitalSignature, data.company.id);
        // Client signature sirf inline raster image data URI ho sakta hai.
        const clientSignatureDataUri = sanitizeImageDataUri(data.clientSignature);

        const hasCustomLetterhead = !!(data.company?.letterhead || data.company?.continuationSheet);
        const overlayActive = !!data.useLetterhead && hasCustomLetterhead;
        const showHtmlHeader = !overlayActive && (showHeader || (showLogo && !!logoBase64));

        // Aggregate Tax Breakdown if not provided
        if ((!data.taxBreakdown || data.taxBreakdown.length === 0) && data.items) {
            const tempBreakdown: Record<string, { name: string; percentage: number; amount: number }> = {};
            data.items.forEach(item => {
                // Check for appliedTaxes (database relation or hydrated)
                const appliedTaxes = (item as any).appliedTaxes;
                if (appliedTaxes && Array.isArray(appliedTaxes)) {
                    appliedTaxes.forEach((tax: any) => {
                        const key = `${tax.name}_${Number(tax.percentage)}`;
                        if (!tempBreakdown[key]) {
                            tempBreakdown[key] = {
                                name: tax.name,
                                percentage: Number(tax.percentage),
                                amount: 0
                            };
                        }
                        tempBreakdown[key].amount += Number(tax.amount);
                    });
                }
                // Fallback for legacy items without appliedTaxes array but with single tax
                else if (Number((item as any).tax) > 0) {
                    // This handles legacy items that weren't hydrated OR explicitly passed with just rate
                    // Ideally, controllers should have hydrated, but this is a fail-safe
                    const rate = Number((item as any).tax);
                    // Note: We don't have tax name here easily unless we guess 'Tax'
                    const key = `Tax_${rate}`;
                    if (!tempBreakdown[key]) {
                        tempBreakdown[key] = {
                            name: 'Tax',
                            percentage: rate,
                            amount: 0
                        };
                    }
                    // Estimate amount if not present? Or assume caller passed accurate total tax?
                    // Calculating amount per item here is complex without original logic.
                    // Skipping amount agg for pure legacy fallback to rely on total tax only if breakdown fails.
                }
            });

            data.taxBreakdown = Object.values(tempBreakdown);
        }

        // Calculate Total Item Discount if not provided
        let totalItemDiscount = 0;
        if (data.items) {
            data.items.forEach(item => {
                const quantity = Number(item.quantity || 0);
                const rate = Number(item.unitPrice || item.rate || 0);
                const discountPercent = Number(item.discount || 0);
                const itemTotal = quantity * rate;
                const discountAmount = (itemTotal * discountPercent) / 100;
                totalItemDiscount += discountAmount;
            });
        }
        (data as any).totalItemDiscount = totalItemDiscount;

        return `
<!DOCTYPE html>
<html>
<head>
    <meta charset="UTF-8">
    <style>
        * { margin: 0; padding: 0; box-sizing: border-box; }
        body { 
            font-family: 'Segoe UI', Tahoma, Geneva, Verdana, sans-serif;
            color: #333;
            line-height: 1.6;
            font-size: 13px;
        }
        ${backgroundCSS}
        
        /* HEADER SECTION (Company Info Only) */
        .header {
            margin-bottom: 20px;
            padding-bottom: 20px;
            border-bottom: 2px solid ${type === 'QUOTATION' ? '#2563eb' : '#059669'};
            /* Hide if letterhead is disabled or if custom letterhead template is used */
            display: ${showHtmlHeader ? 'block' : 'none'};
        }
        
        .company-info {
            width: 100%;
        }
        .company-logo {
            max-width: 180px;
            max-height: 70px;
            margin-bottom: 10px;
        }
        .company-details {
            font-size: 12px;
            color: #555;
            line-height: 1.5;
        }

        /* INFO ROW (Split Layout) */
        .info-row {
            display: flex;
            justify-content: space-between;
            align-items: flex-start;
            margin-bottom: 30px;
            gap: 30px;
        }

        /* BILLED TO SECTION (Left) */
        .billed-to {
            flex: 1;
            background: #f8fafc;
            border: 1px solid #e2e8f0;
            border-radius: 6px;
            padding: 15px;
        }
        .section-title {
            font-size: 10px;
            text-transform: uppercase;
            color: #64748b;
            font-weight: bold;
            letter-spacing: 1px;
            margin-bottom: 8px;
            border-bottom: 1px solid #e2e8f0;
            padding-bottom: 4px;
            display: inline-block;
        }
        .billed-to-details {
            font-size: 13px;
            line-height: 1.5;
            color: #334155;
        }
        .recipient-name {
            font-size: 14px;
            font-weight: bold;
            color: #0f172a;
            margin-bottom: 4px;
        }

        /* DOCUMENT DETAILS (Right) */
        .document-info {
            width: 300px;
            text-align: right;
            padding-top: 5px;
        }
        .document-title {
            font-size: 32px;
            font-weight: 900;
            color: ${type === 'QUOTATION' ? '#2563eb' : '#059669'};
            text-transform: uppercase;
            margin-bottom: 15px;
            line-height: 1;
            letter-spacing: 0.5px;
        }
        .meta-table {
            width: 100%;
            border-collapse: collapse;
        }
        .meta-table td {
            text-align: right;
            padding: 4px 0;
            font-size: 13px;
        }
        .meta-label {
            color: #64748b;
            font-size: 12px;
            padding-right: 15px !important;
            font-weight: 500;
        }
        .meta-value {
            color: #0f172a;
            font-weight: bold;
        }

        /* TABLE STYLES */
        table.items-table {
            width: 100%;
            border-collapse: collapse;
            margin-bottom: 30px;
        }
        table.items-table thead {
            background: ${type === 'QUOTATION' ? '#2563eb' : '#059669'};
            color: white;
        }
        table.items-table th {
            padding: 10px;
            text-align: left;
            font-size: 11px;
            text-transform: uppercase;
            font-weight: bold;
            letter-spacing: 0.5px;
        }
        table.items-table td {
            padding: 10px;
            border-bottom: 1px solid #e5e7eb;
            font-size: 12px;
            vertical-align: top;
        }
        /* Column Widths */
        .col-desc { width: auto; }
        .col-hsn { width: 80px; }
        .col-qty { width: 50px; text-align: center; }
        .col-uom { width: 50px; text-align: center; }
        .col-rate { width: 100px; text-align: right; }
        .col-disc { width: 60px; text-align: right; }
        .col-amt { width: 110px; text-align: right; }

        /* TOTALS SECTION */
        .totals-container {
            display: flex;
            justify-content: flex-end;
            margin-bottom: 40px;
        }
        .totals-box {
            width: 350px;
        }
        .totals-row {
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 6px 0;
            font-size: 13px;
            color: #475569;
        }
        .totals-row.subtotal {
            border-top: 1px solid #e2e8f0;
            padding-top: 10px;
            margin-top: 5px;
            color: #0f172a;
            font-weight: 600;
        }
        .totals-row.grand-total {
            border-top: 2px solid ${type === 'QUOTATION' ? '#2563eb' : '#059669'};
            padding-top: 12px;
            margin-top: 8px;
            font-size: 16px;
            font-weight: bold;
            color: ${type === 'QUOTATION' ? '#2563eb' : '#059669'};
        }

        /* UTILS */
        .notes {
            background: #f9fafb;
            padding: 20px;
            border-radius: 8px;
            margin-top: 20px;
            border: 1px solid #e5e7eb;
        }
        .notes h3 {
            font-size: 12px;
            margin-bottom: 8px;
            color: #475569;
            text-transform: uppercase;
            font-weight: bold;
        }
        .notes p {
            font-size: 11px;
            color: #64748b;
            white-space: pre-wrap;
        }
        .footer {
            margin-top: 50px;
            padding-top: 20px;
            border-top: 1px solid #e5e7eb;
            text-align: center;
            font-size: 10px;
            color: #94a3b8;
        }
    </style>
</head>
<body>
    <!-- HEADER (Company Info) -->
    ${showHtmlHeader ? `
    <div class="header">
        <div class="company-info">
            ${(logoBase64 && showLogo) ? `<img src="${logoBase64}" class="company-logo" alt="${escapeHtml(data.company.name)}">` : (showHeader ? `<h2 style="margin-bottom:10px;">${escapeHtml(data.company.name)}</h2>` : '')}
            ${showHeader ? `
            <div class="company-details">
                ${data.company.address ? `${escapeHtml(data.company.address)}<br>` : ''}
                ${data.company.city && data.company.state ? `${escapeHtml(data.company.city)}, ${escapeHtml(data.company.state)} - ${escapeHtml(data.company.pincode || '')}<br>` : ''}
                ${(data.company.email || data.company.phone) ? `${data.company.email ? `E: ${escapeHtml(data.company.email)}` : ''} ${data.company.phone ? `| P: ${escapeHtml(data.company.phone)}` : ''}<br>` : ''}
                ${(data.company.gstin && showGstin && data.company.gstin.trim() !== '') ? `GSTIN: ${escapeHtml(data.company.gstin.trim())}<br>` : ''}
                ${(data.company.pan && showPan && data.company.pan.trim() !== '') ? `PAN: ${escapeHtml(data.company.pan.trim())}<br>` : ''}
                ${(data.company.tan && data.company.tan.trim() !== '') ? `TAN: ${escapeHtml(data.company.tan.trim())}<br>` : ''}
                ${(invoiceSettings?.llpin && String(invoiceSettings.llpin).trim() !== '') ? `LLPIN: ${escapeHtml(String(invoiceSettings.llpin).trim())}<br>` : ''}
                ${(invoiceSettings?.website && String(invoiceSettings.website).trim() !== '') ? `W: ${escapeHtml(String(invoiceSettings.website).trim())}<br>` : ''}
            </div>
            ` : ''}
        </div>
    </div>
    ` : ''}

    <!-- INFO ROW: Billed To (Left) | Invoice Details (Right) -->
    <div class="info-row">
        <!-- BILLED TO -->
        <div class="billed-to">
            <div class="section-title">Billed To</div>
            ${recipient ? `
            <div class="billed-to-details">
                <div class="recipient-name">${escapeHtml(recipient.name)}</div>
                ${recipient.company ? `${escapeHtml(recipient.company)}<br>` : ''}
                ${recipient.address ? `${escapeHtml(recipient.address)}<br>` : ''}
                ${recipient.city && recipient.state ? `${escapeHtml(recipient.city)}, ${escapeHtml(recipient.state)} - ${escapeHtml(recipient.pincode || '')}<br>` : ''}
                ${recipient.country ? `${escapeHtml(recipient.country)}<br>` : ''}
                
                <div style="margin-top: 8px;"></div>
                ${(recipient.gstin && showClientGstin) ? `<strong>GSTIN:</strong> ${escapeHtml(recipient.gstin)}<br>` : ''}
                ${(recipient.pan && showClientPan) ? `<strong>PAN:</strong> ${escapeHtml(recipient.pan)}<br>` : ''}
                ${(recipient.tan && showClientPan) ? `<strong>TAN:</strong> ${escapeHtml(recipient.tan)}<br>` : ''}
                
                <div style="margin-top: 8px;"></div>
                ${(recipient.email && showClientContact) ? `E: ${escapeHtml(recipient.email)}<br>` : ''}
                ${((recipient.phone || recipient.mobile) && showClientContact) ? `P: ${escapeHtml(recipient.phone || recipient.mobile)}` : ''}
            </div>
            ` : ''}
        </div>

        <!-- DOCUMENT DETAILS -->
        <div class="document-info">
            <div class="document-title">${type}</div>
            <table class="meta-table">
                <tr>
                    <td class="meta-label">Number:</td>
                    <td class="meta-value">${escapeHtml(number)}</td>
                </tr>
                <tr>
                    <td class="meta-label">Date:</td>
                    <td class="meta-value">${mainDate ? formatDate(mainDate) : '-'}</td>
                </tr>
                ${subDate ? `
                <tr>
                    <td class="meta-label">${subDateLabel}:</td>
                    <td class="meta-value">${formatDate(subDate)}</td>
                </tr>
                ` : ''}
            </table>
        </div>
    </div>

    ${type === 'QUOTATION' && data.title ? `
    <div style="margin-bottom: 20px; border-bottom: 1px solid #e5e7eb; padding-bottom: 15px;">
        <h2 style="font-size: 16px; font-weight: bold; color: #1f2937; margin-bottom: 5px;">${escapeHtml(data.title)}</h2>
    </div>
    ` : ''}

    ${type === 'QUOTATION' && data.description ? `
    <div style="margin-bottom: 30px;">
        <h3 style="font-size: 11px; text-transform: uppercase; color: #6b7280; margin-bottom: 10px; letter-spacing: 0.5px; font-weight: bold;">Scope of Work / Introduction</h3>
        <div style="font-size: 12px; line-height: 1.6; color: #374151;">
            ${sanitizeRichHtml(data.description)}
        </div>
    </div>
    ` : ''}

    <table class="items-table">
        <thead>
            <tr>
                <th class="col-desc">Specification</th>
                ${showHsnSac ? `<th class="col-hsn">HSN/SAC</th>` : ''}
                <th class="col-qty">Qty</th>
                ${showUnit ? `<th class="col-uom">UoM</th>` : ''}
                <th class="col-rate">Rate${data.isTaxInclusive ? ' <span style="font-size:9px;color:#e2e8f0;font-weight:normal;">(Incl. Tax)</span>' : ''}</th>
                ${showDiscount ? `<th class="col-disc">Disc %</th>` : ''}
                <th class="col-amt">Amount</th>
            </tr>
        </thead>
        <tbody>
            ${data.items.map(item => {
            const rate = Number(item.unitPrice || item.rate || 0);
            const discount = Number(item.discount || 0);
            const quantity = Number(item.quantity || 0);
            const grossAmount = quantity * rate;
            const netAmount = grossAmount * (1 - discount / 100);
            return `
                <tr>
                    <td>
                        <div style="font-weight: bold; color: #111;">${escapeHtml(item.description)}</div>
                    </td>
                    ${showHsnSac ? `<td style="color: #64748b;">${escapeHtml(item.hsnSacCode || '-')}</td>` : ''}
                    <td style="text-align: center;">${quantity}</td>
                    ${showUnit ? `<td style="text-align: center;">${escapeHtml(item.unit || '-')}</td>` : ''}
                    <td style="text-align: right;">${formatCurrency(rate)}</td>
                    ${showDiscount ? `<td style="text-align: right; color: #ef4444;">${discount > 0 ? `${discount}%` : '-'}</td>` : ''}
                    <td style="text-align: right; font-weight: 500;">${formatCurrency(netAmount)}</td>
                </tr>
                `;
        }).join('')}
        </tbody>
    </table>

    <div class="totals-container">
        <div class="totals-box">
            <div class="totals-row subtotal">
                <span>Subtotal</span>
                <span>${formatCurrency(Number(data.subtotal))}</span>
            </div>
            ${(data as any).totalItemDiscount > 0 ? `
            <div class="totals-row">
                <span>Total Discount</span>
                <span style="color: #ef4444;">-${formatCurrency((data as any).totalItemDiscount)}</span>
            </div>
            <div class="totals-row" style="border-top: 1px dashed #cbd5e1; padding-top: 8px;">
                <span style="color: #1e293b; font-weight: bold;">Taxable Value</span>
                <span style="color: #1e293b; font-weight: bold;">${formatCurrency(Number(data.subtotal) - (data as any).totalItemDiscount)}</span>
            </div>
            ` : ''}
            
            ${Number(data.tax) > 0 ? `
            <div class="totals-row" style="margin-top: 5px;">
                <span>Total Tax</span>
                <span>${formatCurrency(Number(data.tax))}</span>
            </div>
            ${(showTaxBreakdown && data.taxBreakdown) ? data.taxBreakdown.map(t => `
            <div class="totals-row" style="padding: 2px 0; font-size: 11px;">
                <span style="color: #64748b; padding-left: 10px;">${escapeHtml(t.name)} (${t.percentage}%)</span>
                <span style="color: #64748b;">${formatCurrency(t.amount)}</span>
            </div>
            `).join('') : ''}
            ` : ''}
            
            ${Number(data.discount) > 0 ? `
            <div class="totals-row">
                <span style="color: #ef4444;">Extra Discount</span>
                <span style="color: #ef4444;">-${formatCurrency(Number(data.discount))}</span>
            </div>
            ` : ''}
            
            <div class="totals-row grand-total">
                <span>Grand Total</span>
                <span>${formatCurrency(Number(data.total))}</span>
            </div>
        </div>
    </div>

    ${(data.notes && showNotes) ? `
    <div class="notes">
        <h3>Remarks / Notes</h3>
        <p>${escapeHtml(data.notes)}</p>
    </div>
    ` : ''}

    ${(data.paymentTerms && showTerms) ? `
    <div class="notes" style="margin-top: 15px;">
        <h3 style="color: #4b5563;">Payment Terms</h3>
        <p style="font-size: 11px;">${escapeHtml(data.paymentTerms)}</p>
    </div>
    ` : ''}

    ${(data.deliveryTerms && showTerms) ? `
    <div class="notes" style="margin-top: 15px;">
        <h3 style="color: #4b5563;">Delivery / Fulfillment Terms</h3>
        <p style="font-size: 11px;">${escapeHtml(data.deliveryTerms)}</p>
    </div>
    ` : ''}

    ${(data.terms && showTerms) ? `
    <div class="notes" style="margin-top: 15px;">
        <h3 style="color: #4b5563;">Contractual Terms</h3>
        <p style="font-size: 11px;">${escapeHtml(data.terms)}</p>
    </div>
    ` : ''}

    ${showSignature ? `
    ${clientSignatureDataUri ? `
    <div style="margin-top: 60px; page-break-inside: avoid;">
        <table style="width: 100%; border-collapse: collapse;">
            <tr>
                <td style="width: 60%; vertical-align: top; padding-right: 20px;">
                    <div style="border-left: 4px solid #10b981; padding-left: 15px;">
                        <h3 style="color: #10b981; font-size: 12px; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 1px;">Accepted & Agreed</h3>
                        <div style="margin-bottom: 12px;">
                            <img src="${escapeHtml(clientSignatureDataUri)}" style="max-height: 60px; display: block;" alt="Signature">
                        </div>
                        <div style="font-size: 11px; color: #374151; line-height: 1.6;">
                            <div><strong>${escapeHtml(data.clientName)}</strong></div>
                            <div style="color: #6b7280;">${data.clientAcceptedAt ? formatDateTime(data.clientAcceptedAt) : ''}</div>
                        </div>
                    </div>
                </td>
                <td style="width: 40%; vertical-align: top; text-align: right;">
                    ${digitalSignatureBase64 ? `
                    <div style="display: flex; flex-direction: column; align-items: flex-end;">
                        <div style="font-size: 11px; font-weight: bold; color: #374151; margin-bottom: 5px;">For ${escapeHtml(data.company.name)}</div>
                        <img src="${digitalSignatureBase64}" style="max-height: 50px; margin-bottom: 8px;">
                        <div style="font-size: 10px; font-weight: bold; color: #6b7280; border-top: 1px solid #e5e7eb; padding-top: 5px; width: 180px; text-align: center; line-height: 1.4;">
                            ${escapeHtml(invoiceSettings?.signatoryName || 'Arun Kumar Vishwakarma')}<br/>
                            <span style="font-size: 8px; font-weight: normal; color: #6b7280; text-transform: none;">${escapeHtml(invoiceSettings?.signatoryDesignation || 'Founder & Managing Partner')}</span><br/>
                            <span style="font-size: 8px; text-transform: uppercase;">Authorized Signatory</span>
                        </div>
                    </div>
                    ` : ''}
                </td>
            </tr>
        </table>
    </div>
    ` : `
    ${digitalSignatureBase64 ? `
    <div style="margin-top: 60px; text-align: right;">
        <div style="display: inline-block; text-align: center;">
            <div style="font-size: 11px; font-weight: bold; color: #374151; margin-bottom: 5px; text-align: right;">For ${escapeHtml(data.company.name)}</div>
            <img src="${digitalSignatureBase64}" style="max-height: 60px; display: block; margin-bottom: 5px;">
            <div style="font-size: 10px; font-weight: bold; color: #666; border-top: 1px solid #eee; padding-top: 5px; line-height: 1.4;">
                ${escapeHtml(invoiceSettings?.signatoryName || 'Arun Kumar Vishwakarma')}<br/>
                <span style="font-size: 8px; font-weight: normal; color: #666; text-transform: none;">${escapeHtml(invoiceSettings?.signatoryDesignation || 'Founder & Managing Partner')}</span><br/>
                <span style="font-size: 8px; text-transform: uppercase;">Authorized Signatory</span>
            </div>
        </div>
    </div>
    ` : ''}
    `}
    ` : ''}

    ${(type === 'INVOICE' && showBankDetails && data.includeBankDetails !== false && data.company.bankName && data.company.bankAccountNumber) ? `
    <div style="margin-top: 40px; page-break-inside: avoid; background-color: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 15px;">
        <h3 style="font-size: 11px; text-transform: uppercase; color: #475569; margin-bottom: 8px; letter-spacing: 0.5px; font-weight: bold;">Bank Details for Payment</h3>
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 0;">
            <tr>
                <td style="padding: 4px 0; font-size: 11px; color: #64748b; width: 120px;">Bank Name:</td>
                <td style="padding: 4px 0; font-size: 11px; font-weight: bold; color: #334155;">${escapeHtml(data.company.bankName)}</td>
                <td style="padding: 4px 0; font-size: 11px; color: #64748b; width: 120px;">Account Holder:</td>
                <td style="padding: 4px 0; font-size: 11px; font-weight: bold; color: #334155;">${escapeHtml(data.company.bankAccountName || data.company.name)}</td>
            </tr>
            <tr>
                <td style="padding: 4px 0; font-size: 11px; color: #64748b;">Account Number:</td>
                <td style="padding: 4px 0; font-size: 11px; font-weight: bold; color: #334155;">${escapeHtml(data.company.bankAccountNumber)}</td>
                <td style="padding: 4px 0; font-size: 11px; color: #64748b;">IFSC / SWIFT:</td>
                <td style="padding: 4px 0; font-size: 11px; font-weight: bold; color: #334155;">${escapeHtml(data.company.bankIfscCode || '-')}</td>
            </tr>
            ${data.company.bankBranch ? `
            <tr>
                <td style="padding: 4px 0; font-size: 11px; color: #64748b;">Branch:</td>
                <td colspan="3" style="padding: 4px 0; font-size: 11px; font-weight: bold; color: #334155;">${escapeHtml(data.company.bankBranch)}</td>
            </tr>
            ` : ''}
        </table>
    </div>
    ` : ''}


    <div class="footer">
        This is a computer-generated document and does not require a physical signature.
    </div>
</body>
</html>
        `;
    }

    private static async convertHTMLToPDF(html: string): Promise<Buffer> {
        try {
            const formData = new FormData();
            formData.append('files', Buffer.from(html), {
                filename: 'index.html',
                contentType: 'text/html'
            });

            const response = await axios.post(
                `${GOTENBERG_URL}/forms/chromium/convert/html`,
                formData,
                {
                    headers: formData.getHeaders(),
                    responseType: 'arraybuffer',
                    timeout: 30000
                }
            );

            return Buffer.from(response.data);
        } catch (error: any) {
            console.error('Gotenberg PDF conversion error:', error.message);
            throw new Error('Failed to generate PDF');
        }
    }

    private static async overlayBackdrop(
        contentPdf: Buffer,
        backdropPath: string | undefined,
        continuationPath: string | undefined,
        companyId?: string,
        letterheadMode?: string
    ): Promise<Buffer> {
        if (!backdropPath && !continuationPath) return contentPdf;

        try {
            const mainPdfDoc = await PDFDocument.load(contentPdf);
            const overlayPages = mainPdfDoc.getPages();

            const isPdfFile = (p?: string) => !!p && p.split('?')[0].toLowerCase().endsWith('.pdf');
            const isFirstPageOnly = letterheadMode === 'MODE_B';

            const getBackdropDoc = async (p: string) => {
                const fileBuffer = await StorageService.getFileBuffer(p, companyId);
                if (fileBuffer) {
                    return await PDFDocument.load(fileBuffer);
                }
                return null;
            };

            const backdropPdf = isPdfFile(backdropPath) ? await getBackdropDoc(backdropPath!) : null;
            const continuationPdf = (!isFirstPageOnly && isPdfFile(continuationPath)) ? await getBackdropDoc(continuationPath!) : null;

            if (!backdropPdf && !continuationPdf) return contentPdf;

            const finalPdfDoc = await PDFDocument.create();

            for (let i = 0; i < overlayPages.length; i++) {
                const isFirstPage = i === 0;
                const template = isFirstPage
                    ? (backdropPdf || (isFirstPageOnly ? null : continuationPdf))
                    : (isFirstPageOnly ? null : (continuationPdf || backdropPdf));

                if (template) {
                    const [templatePage] = await finalPdfDoc.copyPages(template, [0]);
                    const [contentPage] = await finalPdfDoc.copyPages(mainPdfDoc, [i]);

                    const newNode = finalPdfDoc.addPage(templatePage);
                    const embeddedContent = await finalPdfDoc.embedPage(contentPage);

                    newNode.drawPage(embeddedContent, {
                        x: 0,
                        y: 0,
                        width: newNode.getWidth(),
                        height: newNode.getHeight(),
                    });
                } else {
                    const [contentPage] = await finalPdfDoc.copyPages(mainPdfDoc, [i]);
                    finalPdfDoc.addPage(contentPage);
                }
            }

            return Buffer.from(await finalPdfDoc.save());
        } catch (error) {
            console.error('Overlay backdrop error:', error);
            return contentPdf;
        }
    }

    static async generateQuotationPDF(data: any): Promise<Buffer> {
        const html = await this.generateHTML(data, 'QUOTATION', false);
        const contentPdf = await this.convertHTMLToPDF(html);
        if (data.useLetterhead) {
            return this.overlayBackdrop(contentPdf, data.company.letterhead, data.company.continuationSheet, data.company.id);
        }
        return contentPdf;
    }

    static async generateInvoicePDF(data: any): Promise<Buffer> {
        const html = await this.generateHTML(data, 'INVOICE', false);
        const contentPdf = await this.convertHTMLToPDF(html);
        if (data.useLetterhead) {
            return this.overlayBackdrop(contentPdf, data.company.letterhead, data.company.continuationSheet, data.company.id);
        }
        return contentPdf;
    }

    static async generateSignedQuotationPDF(data: any): Promise<Buffer> {
        const html = await this.generateHTML(data, 'QUOTATION', true);
        const contentPdf = await this.convertHTMLToPDF(html);
        if (data.useLetterhead) {
            return this.overlayBackdrop(contentPdf, data.company.letterhead, data.company.continuationSheet, data.company.id);
        }
        return contentPdf;
    }

    /**
     * Generic PDF Generation from HTML Template
     */
    static async generateGenericPDF(templateHtml: string, data: any): Promise<Buffer> {
        // 1. Process Variables
        let processedHtml = templateHtml;

        const companySignatureBase64 = await this.getImageBase64(data.company?.digitalSignature, data.company?.id);
        const companyLogoBase64 = await this.getImageBase64(data.company?.logo, data.company?.id);

        // Common Replacements
        // Data values HTML-escaped hote hain; sirf hamare banaye img snippets raw HTML hain.
        const replacements: Record<string, string> = {
            '[DATE]': escapeHtml(new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })),
            '[CURRENT_DATE]': escapeHtml(new Date().toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })),
            '[COMPANY_NAME]': escapeHtml(data.company?.name || ''),
            '[COMPANY_ADDRESS]': escapeHtml(data.company?.address || ''),
            '[COMPANY_PHONE]': escapeHtml(data.company?.phone || ''),
            '[COMPANY_EMAIL]': escapeHtml(data.company?.email || ''),
            '[COMPANY_GSTIN]': escapeHtml(data.company?.gstin || ''),
            '[COMPANY_PAN]': escapeHtml(data.company?.pan || ''),
            '[EMPLOYEE_NAME]': escapeHtml(data.employee?.firstName ? `${data.employee.firstName} ${data.employee.lastName || ''}`.trim() : ''),
            '[EMPLOYEE_ID]': escapeHtml(data.employee?.employeeId || ''),
            '[EMPLOYEE_CODE]': escapeHtml(data.employee?.employeeId || ''),
            '[DESIGNATION]': escapeHtml(data.employee?.position?.title || ''),
            '[DEPARTMENT]': escapeHtml(data.employee?.department?.name || ''),
            '[JOINING_DATE]': escapeHtml(data.employee?.dateOfJoining ? new Date(data.employee.dateOfJoining).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
            '[EXIT_DATE]': escapeHtml(data.employee?.exitDate ? new Date(data.employee.exitDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
            '[SALARY]': escapeHtml(data.employee?.salary ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.company?.currency || 'INR' }).format(Number(data.employee.salary)) : ''),
            '[CTC_ANNUAL]': escapeHtml(data.employee?.salary ? new Intl.NumberFormat('en-IN', { style: 'currency', currency: data.company?.currency || 'INR' }).format(Number(data.employee.salary)) : ''),
            '[SIGNATURE]': companySignatureBase64 ? `<img src="${companySignatureBase64}" style="max-height: 60px; display: block;" alt="Authorized Signatory" />` : '',
            '[COMPANY_SIGNATURE]': companySignatureBase64 ? `<img src="${companySignatureBase64}" style="max-height: 60px; display: block;" alt="Authorized Signatory" />` : '',
            '[AUTHORIZED_SIGNATORY_SIGNATURE]': companySignatureBase64 ? `<img src="${companySignatureBase64}" style="max-height: 60px; display: block;" alt="Authorized Signatory" />` : '',
            '[EMPLOYEE_EMAIL]': escapeHtml(data.employee?.email || ''),
            '[EMPLOYEE_PHONE]': escapeHtml(data.employee?.phone || ''),
            '[GENDER]': escapeHtml(data.employee?.gender || ''),
            '[DATE_OF_BIRTH]': escapeHtml(data.employee?.dateOfBirth ? new Date(data.employee.dateOfBirth).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' }) : ''),
            '[COMPANY_LOGO]': companyLogoBase64 ? `<img src="${companyLogoBase64}" style="max-height: 60px; display: block;" alt="Company Logo" />` : '',
            '[BLOOD_GROUP]': escapeHtml(data.employee?.bloodGroup || ''),
            '[MARITAL_STATUS]': escapeHtml(data.employee?.maritalStatus || ''),
            '[CURRENT_ADDRESS]': escapeHtml(data.employee?.currentAddress || ''),
            '[PERMANENT_ADDRESS]': escapeHtml(data.employee?.permanentAddress || ''),
            '[EMPLOYEE_STATUS]': escapeHtml(data.employee?.status || ''),
            '[WORK_LOCATION]': escapeHtml(data.employee?.workLocation || ''),
            '[EMPLOYMENT_TYPE]': escapeHtml(data.employee?.employmentType || ''),
            '[CLIENT_NAME]': escapeHtml(data.client?.name || ''),
            '[CLIENT_COMPANY]': escapeHtml(data.client?.companyName || data.client?.company || data.client?.name || ''),
            '[CLIENT_EMAIL]': escapeHtml(data.client?.email || ''),
            '[CLIENT_PHONE]': escapeHtml(data.client?.phone || data.client?.mobile || ''),
            '[CLIENT_ADDRESS]': escapeHtml(data.client?.address || ''),
            '[CLIENT_CITY]': escapeHtml(data.client?.city || ''),
            '[CLIENT_STATE]': escapeHtml(data.client?.state || ''),
            '[CLIENT_GSTIN]': escapeHtml(data.client?.gstin || ''),
            '[CLIENT_PAN]': escapeHtml(data.client?.pan || ''),
            '[CLIENT_WEBSITE]': escapeHtml(data.client?.website || ''),
        };

        // Apply replacements
        Object.entries(replacements).forEach(([key, value]) => {
            // Case-insensitive replacement; function replacer taaki value ke
            // `$&`/`$1` patterns match text se corrupt na hon.
            processedHtml = processedHtml.replace(
                new RegExp(key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
                () => value,
            );
        });

        if (!processedHtml.includes('<html')) {
            const backgroundCSS = await this.getBackgroundCSS(data.company, !!data.useLetterhead, {
                pdfMarginTop: data.pdfMarginTop,
                pdfContinuationTop: data.pdfContinuationTop,
                pdfMarginBottom: data.pdfMarginBottom,
                pdfMarginLeft: data.pdfMarginLeft,
                pdfMarginRight: data.pdfMarginRight,
            });
            processedHtml = `
            <!DOCTYPE html>
            <html>
            <head>
                <meta charset="UTF-8">
                <style>
                    body { font-family: 'Inter', sans-serif; line-height: 1.6; color: #333; }
                    ${backgroundCSS}
                </style>
            </head>
            <body>
                ${processedHtml}
            </body>
            </html>`;
        }

        // 3. Convert to PDF
        const contentPdf = await this.convertHTMLToPDF(processedHtml);

        // 4. Overlay Letterhead if requested
        if (data.useLetterhead && data.company) {
            return this.overlayBackdrop(contentPdf, data.company.letterhead, data.company.continuationSheet, data.company.id);
        }

        return contentPdf;
    }

    private static async generateContractHTML(data: any): Promise<string> {
        const logoBase64 = await this.getImageBase64(data.company.logo, data.company.id);
        const signatureBase64 = await this.getImageBase64(data.company.digitalSignature, data.company.id);
        const clientSignatureBase64 = await this.getImageBase64(data.clientSignature, data.company.id);
        const companyAuthSignatureBase64 = await this.getImageBase64(data.companySignature, data.company.id);
        const backgroundCSS = await this.getBackgroundCSS(data.company, !!data.useLetterhead, undefined, data.letterheadMode);


        const formatDate = (date: any) => {
            if (!date) return '-';
            return new Date(date).toLocaleDateString('en-IN', {
                year: 'numeric',
                month: 'short',
                day: 'numeric'
            });
        };

        const formatCurrency = (amount: any) => {
            const num = Number(amount);
            if (isNaN(num)) return amount;
            return new Intl.NumberFormat(data.currency === 'INR' ? 'en-IN' : 'en-US', {
                style: 'currency',
                currency: data.currency || 'INR',
                minimumFractionDigits: 2
            }).format(num);
        };

        // Check if signatures are embedded in content via variables
        const lowerContent = (data.content || '').toLowerCase();
        const hasEmbeddedCompanySig =
            lowerContent.includes('[company_signature]') ||
            lowerContent.includes('[authorized_signatory_signature]') ||
            lowerContent.includes('[signature]');
        const hasEmbeddedClientSig = lowerContent.includes('[client_signature]');

        // Perform Variable Replacement
        let processedContent = (data.content || '');

        // System / Contract Variables
        // Function replacers: value ke `$&`/`$1` patterns match text se corrupt na hon.
        const contractSigImg = (signatureBase64 || companyAuthSignatureBase64)
            ? `<img src="${signatureBase64 || companyAuthSignatureBase64}" style="max-height: 60px; vertical-align: middle;">`
            : '';
        processedContent = processedContent
            .replace(/\[COMPANY_SIGNATURE\]/gi, () => contractSigImg)
            .replace(/\[AUTHORIZED_SIGNATORY_SIGNATURE\]/gi, () => contractSigImg)
            .replace(/\[SIGNATURE\]/gi, () => contractSigImg)
            .replace(/\[COMPANY_LOGO\]/gi, () => logoBase64 ? `<img src="${logoBase64}" style="max-height: 60px; vertical-align: middle;">` : '')
            .replace(/\[CLIENT_SIGNATURE\]/gi, () => clientSignatureBase64 ? `<img src="${clientSignatureBase64}" style="max-height: 60px; vertical-align: middle;">` : '')
            .replace(/\[DATE\]/gi, () => escapeHtml(formatDate(data.date)))
            .replace(/\[CURRENT_DATE\]/gi, () => escapeHtml(formatDate(new Date())))
            .replace(/\[CONTRACT_ID\]/gi, () => escapeHtml(data.id || ''))
            .replace(/\[CONTRACT_VALUE\]/gi, () => escapeHtml(data.contractValue ? data.contractValue.toString() : '0'))
            .replace(/\[CURRENCY\]/gi, () => escapeHtml(data.currency || 'INR'))
            .replace(/\[VALID_FROM\]/gi, () => escapeHtml(data.validFrom ? formatDate(data.validFrom) : ''))
            .replace(/\[VALID_UNTIL\]/gi, () => escapeHtml(data.validUntil ? formatDate(data.validUntil) : ''))
            .replace(/\[TOTAL_AMOUNT\]/gi, () => escapeHtml(data.contractValue ? `${data.currency || 'INR'} ${data.contractValue}` : ''));

        // Client Variables
        if (data.client) {
            processedContent = processedContent
                .replace(/\[CLIENT_NAME\]/gi, () => escapeHtml(data.client.name || ''))
                .replace(/\[CLIENT_COMPANY\]/gi, () => escapeHtml(data.client.companyName || data.client.company || data.client.name || ''))
                .replace(/\[CLIENT_EMAIL\]/gi, () => escapeHtml(data.client.email || ''))
                .replace(/\[CLIENT_PHONE\]/gi, () => escapeHtml(data.client.phone || ''))
                .replace(/\[CLIENT_MOBILE\]/gi, () => escapeHtml(data.client.mobile || data.client.phone || ''))
                .replace(/\[CLIENT_ADDRESS\]/gi, () => escapeHtml(data.client.address || ''))
                .replace(/\[CLIENT_CITY\]/gi, () => escapeHtml(data.client.city || ''))
                .replace(/\[CLIENT_STATE\]/gi, () => escapeHtml(data.client.state || ''))
                .replace(/\[CLIENT_GSTIN\]/gi, () => escapeHtml(data.client.gstin || ''))
                .replace(/\[CLIENT_PAN\]/gi, () => escapeHtml(data.client.pan || ''))
                .replace(/\[CLIENT_WEBSITE\]/gi, () => escapeHtml(data.client.website || ''))
                .replace(/\[CLIENT_TAX_NAME\]/gi, () => escapeHtml(data.client.taxName || ''));
        }

        // Company Variables
        if (data.company) {
            processedContent = processedContent
                .replace(/\[MY_COMPANY_NAME\]/gi, () => escapeHtml(data.company.name || ''))
                .replace(/\[COMPANY_NAME\]/gi, () => escapeHtml(data.company.name || ''))
                .replace(/\[COMPANY_LEGAL_NAME\]/gi, () => escapeHtml(data.company.legalName || data.company.name || ''))
                .replace(/\[COMPANY_EMAIL\]/gi, () => escapeHtml(data.company.email || ''))
                .replace(/\[COMPANY_PHONE\]/gi, () => escapeHtml(data.company.phone || ''))
                .replace(/\[COMPANY_ADDRESS\]/gi, () => escapeHtml(data.company.address || ''))
                .replace(/\[COMPANY_GSTIN\]/gi, () => escapeHtml(data.company.gstin || ''))
                .replace(/\[COMPANY_PAN\]/gi, () => escapeHtml(data.company.pan || ''));
        }

        // Project Variables
        if (data.project) {
            processedContent = processedContent
                .replace(/\[PROJECT_NAME\]/gi, () => escapeHtml(data.project.name || ''))
                .replace(/\[PROJECT_DESCRIPTION\]/gi, () => escapeHtml(data.project.description || ''))
                .replace(/\[PROJECT_START_DATE\]/gi, () => escapeHtml(data.project.startDate ? formatDate(data.project.startDate) : ''))
                .replace(/\[PROJECT_END_DATE\]/gi, () => escapeHtml(data.project.endDate ? formatDate(data.project.endDate) : ''));
        }

        const hasCustomLetterhead = !!(data.company?.letterhead || data.company?.continuationSheet);
        const overlayActive = !!data.useLetterhead && hasCustomLetterhead;
        const showHtmlHeader = !overlayActive;

        return `
<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    body {
        font-family: 'Times New Roman', Times, serif;
        color: #1a1a1a;
        line-height: 1.8;
        font-size: 14px;
    }
    ${backgroundCSS}
    .header {
        display: ${showHtmlHeader ? 'block' : 'none'};
        text-align: center;
        margin-bottom: 50px;
        border-bottom: 2px solid #000;
        padding-bottom: 20px;
    }
    .company-logo {
        max-height: 80px;
        margin-bottom: 15px;
    }
    .title {
        font-size: 24px;
        font-weight: bold;
        text-transform: uppercase;
        letter-spacing: 1px;
        margin-bottom: 10px;
    }
    .meta {
        font-size: 12px;
        color: #666;
    }
    .content {
        text-align: justify;
        min-height: 400px;
        margin-bottom: 50px;
    }
    .signatures {
        display: flex;
        justify-content: space-between;
        page-break-inside: avoid;
        margin-top: 60px;
    }
    .signature-block {
        width: 45%;
    }
    .sign-area {
        border-bottom: 1px solid #000;
        height: 100px;
        margin-bottom: 10px;
        display: flex;
        align-items: flex-end;
        position: relative;
    }
    .sign-img {
        max-height: 90px;
        max-width: 100%;
        display: block;
        margin: 0 auto;
    }
    .sign-label {
        font-weight: bold;
        text-transform: uppercase;
        font-size: 11px;
    }
    .footer {
        display: ${overlayActive ? 'none' : 'block'};
        margin-top: 50px;
        text-align: center;
        font-size: 10px;
        color: #999;
        border-top: 1px solid #eee;
        padding-top: 10px;
    }
</style>
</head>
<body>
${showHtmlHeader ? `
<div class="header">
    ${logoBase64 ? `<img src="${logoBase64}" class="company-logo">` : ''}
    <div class="title">${escapeHtml(data.title)}</div>
    <div class="meta">Agreement Date: ${formatDate(data.date)}</div>
</div>
` : ''}

<div class="content">
    ${processedContent}
</div>

${(!hasEmbeddedCompanySig || !hasEmbeddedClientSig) ? `
<div class="signatures">
    ${!hasEmbeddedCompanySig ? `
    <div class="signature-block">
        <div class="sign-area">
            ${(signatureBase64 || companyAuthSignatureBase64) ? `<img src="${signatureBase64 || companyAuthSignatureBase64}" class="sign-img">` : ''}
        </div>
        <div class="sign-label">For ${escapeHtml(data.company.name)}</div>
        <div style="font-size: 11px; color: #666; margin-top: 5px; line-height: 1.4;">
            <div style="font-weight: bold; color: #333; font-size: 11px;">${escapeHtml(data.company.invoiceSettings?.signatoryName || 'Arun Kumar Vishwakarma')}</div>
            <div style="font-size: 9px; color: #666;">${escapeHtml(data.company.invoiceSettings?.signatoryDesignation || 'Founder & Managing Partner')}</div>
            ${data.companySignedAt ? `
                <div style="font-size: 9px; text-transform: uppercase; font-weight: bold; margin-top: 2px;">Digitally Signed by Authorized Signatory</div>
                <div style="font-size: 9px; color: #888;">Date: ${new Date(data.companySignedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>
            ` : `
                <div style="font-size: 9px; text-transform: uppercase; font-weight: bold; margin-top: 2px;">Authorized Signatory</div>
            `}
        </div>
    </div>
    ` : ''}

    ${!hasEmbeddedClientSig ? `
    <div class="signature-block">
        <div class="sign-area">
             ${clientSignatureBase64 ? `<img src="${clientSignatureBase64}" class="sign-img">` : ''}
        </div>
        <div class="sign-label">For ${escapeHtml(data.client?.name || 'Client')}</div>
        ${data.signedAt ? `<div style="font-size: 11px; color: #666; margin-top: 5px;">Digitally Signed<br>IP: ${escapeHtml(data.signerIp)}<br>Date: ${new Date(data.signedAt).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })}</div>` : ''}
    </div>
    ` : ''}
</div>
` : ''}

<div class="footer">
    Contract ID: ${escapeHtml(data.id)} • Generated by Applizor ERP
</div>
</body>
</html>
        `;
    }

    static async generateContractPDF(data: any): Promise<Buffer> {
        const html = await this.generateContractHTML(data);
        const contentPdf = await this.convertHTMLToPDF(html);
        if (data.useLetterhead) {
            return this.overlayBackdrop(
                contentPdf,
                data.company.letterhead,
                data.company.continuationSheet,
                data.company.id,
                data.letterheadMode
            );
        }
        return contentPdf;
    }

    /**
     * Generate HTML template for Payslips
     */
    private static async generatePayslipHTML(data: any, company: any, useLetterhead: boolean): Promise<string> {
        const formatCurrency = (amount: number) => {
            return new Intl.NumberFormat(company.currency === 'USD' ? 'en-US' : 'en-IN', {
                style: 'currency',
                currency: company.currency || 'INR',
                minimumFractionDigits: 2
            }).format(amount);
        };

        const formatDate = (date: Date) => {
            return new Date(date).toLocaleDateString('en-IN', {
                year: 'numeric',
                month: 'long'
            });
        };

        const css = await this.getBackgroundCSS(company, useLetterhead);
        const hasCustomLetterhead = !!(company?.letterhead || company?.continuationSheet);
        const overlayActive = !!useLetterhead && hasCustomLetterhead;
        const showHtmlHeader = !overlayActive;

        const earnings = Object.entries(data.earningsBreakdown || {}).map(([key, val]) => ({ name: key, amount: Number(val) }));
        const deductions = Object.entries(data.deductionsBreakdown || {}).map(([key, val]) => ({ name: key, amount: Number(val) }));

        // Pad arrays to equal length for side-by-side table
        const maxLength = Math.max(earnings.length, deductions.length);
        const rows = Array.from({ length: maxLength }, (_, i) => ({
            earning: earnings[i] || { name: '', amount: '' },
            deduction: deductions[i] || { name: '', amount: '' }
        }));

        return `
        <!DOCTYPE html>
        <html>
        <head>
            <meta charset="UTF-8">
            <style>
                ${css}
                @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800;900&display=swap');
                
                body { font-family: 'Inter', -apple-system, sans-serif; }
                .payslip-container { max-width: 800px; margin: 0 auto; color: #0f172a; }
                
                .header-section { display: ${showHtmlHeader ? 'flex' : 'none'}; justify-content: space-between; align-items: flex-end; margin-bottom: 30px; border-bottom: 2px solid #0f172a; padding-bottom: 20px; }
                .header-title { font-size: 24px; font-weight: 900; text-transform: uppercase; letter-spacing: -0.025em; line-height: 1; }
                .sub-title { font-size: 10px; font-weight: 800; color: #64748b; text-transform: uppercase; tracking: 0.1em; margin-top: 5px; }
                
                .emp-details-grid { display: grid; grid-template-cols: 1fr 1fr; gap: 20px; margin-bottom: 30px; background: #f8fafc; border: 1px solid #e2e8f0; padding: 20px; border-radius: 8px; }
                .emp-item { display: flex; flex-direction: column; gap: 4px; }
                .emp-label { font-size: 9px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.05em; }
                .emp-value { font-size: 12px; font-weight: 700; color: #0f172a; }

                table.salary-table { width: 100%; border-collapse: separate; border-spacing: 0; margin-bottom: 30px; border: 1px solid #e2e8f0; border-radius: 8px; overflow: hidden; }
                table.salary-table th { background: #0f172a; color: white; padding: 12px 15px; text-align: left; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.05em; }
                table.salary-table td { padding: 12px 15px; border-bottom: 1px solid #f1f5f9; font-size: 11px; font-weight: 600; }
                table.salary-table tr:last-child td { border-bottom: 0; }
                
                .amount { text-align: right; font-variant-numeric: tabular-nums; }
                .text-rose { color: #e11d48; }
                .text-emerald { color: #059669; }

                .summary-section { display: flex; justify-content: flex-end; gap: 40px; margin-top: 20px; }
                .net-pay-card { background: #0f172a; color: white; padding: 25px 35px; border-radius: 12px; text-align: right; min-width: 250px; box-shadow: 0 10px 15px -3px rgba(0, 0, 0, 0.1); }
                .net-label { font-size: 11px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.1em; opacity: 0.7; }
                .net-amount { font-size: 32px; font-weight: 900; margin-top: 5px; line-height: 1; }

                .footer { font-size: 10px; text-align: center; color: #94a3b8; margin-top: 60px; border-top: 1px solid #e2e8f0; padding-top: 20px; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; }
            </style>
        </head>
        <body>
            <div class="payslip-container">
            ${showHtmlHeader ? `
            <div class="header-section">
                <div>
                    <div class="header-title">REMUNERATION MANIFEST</div>
                    <div class="sub-title">PERIOD: ${formatDate(new Date(data.year, data.month - 1, 1)).toUpperCase()}</div>
                </div>
                <div style="text-align: right;">
                    <div class="emp-value" style="font-size: 16px;">${escapeHtml(company.name)}</div>
                    <div class="sub-title">${escapeHtml(company.city || '')} | REGISTRY: ${escapeHtml(company.gstin || '-')}</div>
                </div>
            </div>
            ` : ''}

            <div class="emp-details-grid" style="grid-template-columns: 1fr 1fr 1fr;">
                <div class="emp-item">
                    <span class="emp-label">Personnel Name</span>
                    <span class="emp-value">${escapeHtml(data.employee.firstName)} ${escapeHtml(data.employee.lastName)}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">Resource ID</span>
                    <span class="emp-value">${escapeHtml(data.employee.employeeId)}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">Department</span>
                    <span class="emp-value">${escapeHtml(data.employee.department?.name || 'GENERIC OPS')}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">Designation</span>
                    <span class="emp-value">${escapeHtml(data.employee.position?.title || 'GENERAL STAFF')}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">UAN</span>
                    <span class="emp-value">${escapeHtml(data.uan || 'NA')}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">PF Number</span>
                    <span class="emp-value">${escapeHtml(data.pfNumber || 'NA')}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">ESI Number</span>
                    <span class="emp-value">${escapeHtml(data.esiNumber || 'NA')}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">Account Number</span>
                    <span class="emp-value">${escapeHtml(data.employee.accountNumber || 'NOT DISCLOSED')}</span>
                </div>
                <div class="emp-item">
                    <span class="emp-label">Statutory PAN</span>
                    <span class="emp-value">${escapeHtml(data.employee.panNumber || 'NOT FILED')}</span>
                </div>
            </div>

            <table class="salary-table">
                <thead>
                    <tr>
                        <th width="35%">Earnings Protocol</th>
                        <th width="15%" class="amount">Value</th>
                        <th width="35%">Deduction Protocol</th>
                        <th width="15%" class="amount">Value</th>
                    </tr>
                </thead>
                <tbody>
                    ${rows.map(row => `
                    <tr>
                        <td>${escapeHtml(row.earning.name.toUpperCase())}</td>
                        <td class="amount text-emerald">${row.earning.amount ? formatCurrency(Number(row.earning.amount)) : ''}</td>
                        <td style="color: #64748b;">${escapeHtml(row.deduction.name.toUpperCase())}</td>
                        <td class="amount text-rose">${row.deduction.amount ? `-${formatCurrency(Number(row.deduction.amount))}` : ''}</td>
                    </tr>
                    `).join('')}
                    
                    <tr style="background: #f8fafc; font-weight: 800; color: #0f172a;">
                        <td>TOTAL GROSS DISBURSEMENT</td>
                        <td class="amount text-emerald">${formatCurrency(data.grossSalary)}</td>
                        <td>TOTAL STATUTORY RETENTION</td>
                        <td class="amount text-rose">-${formatCurrency(data.deductions)}</td>
                    </tr>
                </tbody>
            </table>

            <div class="summary-section" style="flex-direction: column; gap: 16px;">
                ${data.ytd ? `
                <div style="display: flex; gap: 20px; justify-content: flex-end;">
                    <div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px 20px; border-radius: 8px; text-align: center; min-width: 140px;">
                        <div style="font-size: 9px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.1em;">YTD Gross</div>
                        <div style="font-size: 16px; font-weight: 900; color: #0f172a; margin-top: 4px;">${formatCurrency(data.ytd.gross)}</div>
                    </div>
                    <div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px 20px; border-radius: 8px; text-align: center; min-width: 140px;">
                        <div style="font-size: 9px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.1em;">YTD Deductions</div>
                        <div style="font-size: 16px; font-weight: 900; color: #e11d48; margin-top: 4px;">${formatCurrency(data.ytd.deductions)}</div>
                    </div>
                    <div style="background: #f8fafc; border: 1px solid #e2e8f0; padding: 12px 20px; border-radius: 8px; text-align: center; min-width: 140px;">
                        <div style="font-size: 9px; font-weight: 800; color: #64748b; text-transform: uppercase; letter-spacing: 0.1em;">YTD Net</div>
                        <div style="font-size: 16px; font-weight: 900; color: #059669; margin-top: 4px;">${formatCurrency(data.ytd.net)}</div>
                    </div>
                </div>
                ` : ''}
                <div class="net-pay-card">
                    <div class="net-label">Net Take Home</div>
                    <div class="net-amount">${formatCurrency(data.netSalary)}</div>
                </div>
            </div>

            <div class="footer">
                THIS IS A DIGITALLY AUDITED PAYROLL MANIFEST • GENERATED BY APPLIZOR ERP CORE • [${new Date().toISOString()}]
            </div>
            </div>
        </body>
        </html>
        `;
    }

    public static async generatePayslip(payroll: any, company: any): Promise<Buffer> {
        const useLetterhead = !!company.letterhead;

        // Fetch YTD totals from previous payroll records
        const previousPayrolls = await prisma.payroll.findMany({
            where: {
                employeeId: payroll.employeeId,
                year: payroll.year,
                month: { lte: payroll.month }
            },
            select: {
                grossSalary: true,
                deductions: true,
                netSalary: true,
                month: true
            }
        });

        const ytd = previousPayrolls.reduce((acc, p) => ({
            gross: acc.gross + Number(p.grossSalary),
            deductions: acc.deductions + Number(p.deductions),
            net: acc.net + Number(p.netSalary)
        }), { gross: 0, deductions: 0, net: 0 });

        // Extract UAN/PF/ESI from employee skills
        const skills = (payroll.employee.skills as any) || {};
        const enrichedData = {
            ...payroll,
            ytd,
            uan: skills.uan || '',
            pfNumber: skills.pfNumber || '',
            esiNumber: skills.esiNumber || '',
            workingDays: payroll.absentDays !== undefined
                ? { present: (payroll.employee._attendanceStats?.presentDays || 0), lop: payroll.absentDays }
                : undefined
        };

        const html = await this.generatePayslipHTML(enrichedData, company, useLetterhead);
        const contentPdf = await this.convertHTMLToPDF(html);

        if (useLetterhead) {
            return this.overlayBackdrop(contentPdf, company.letterhead, company.continuationSheet, company.id);
        }
        return contentPdf;
    }
}
