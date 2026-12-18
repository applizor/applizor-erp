import { Response } from 'express';
import { Prisma } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import { PermissionService } from '../services/permission.service';
import accountingService from '../services/accounting.service';
import { logAction } from '../services/audit.service';

// D4: Credit notes. Draft CRUD + apply (GL posting + invoice balance application).
// Number series InvoiceSequence prefix 'CN' se: CN-{year}-{5-digit}.

class ApiError extends Error {
    status: number;
    constructor(status: number, message: string) {
        super(message);
        this.status = status;
    }
}

const CREDIT_NOTE_STATUSES = ['draft', 'applied'] as const;

const round2 = (value: Decimal) => value.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

const parseMoney = (value: unknown, field: string, opts: { allowZero?: boolean } = {}): Decimal => {
    if (value === undefined || value === null || value === '') {
        throw new ApiError(400, `${field} is required`);
    }
    if (typeof value !== 'number' && typeof value !== 'string') {
        throw new ApiError(400, `${field} must be a number`);
    }
    const num = Number(value);
    if (!Number.isFinite(num)) throw new ApiError(400, `${field} must be a valid number`);

    const dec = round2(new Decimal(num));
    if (dec.lessThan(0)) throw new ApiError(400, `${field} cannot be negative`);
    if (!opts.allowZero && dec.lessThanOrEqualTo(0)) throw new ApiError(400, `${field} must be greater than zero`);
    return dec;
};

const parseDate = (value: unknown, field: string): Date => {
    if (typeof value !== 'string' && !(value instanceof Date)) {
        throw new ApiError(400, `${field} is required`);
    }
    const date = new Date(value as string);
    if (isNaN(date.getTime())) throw new ApiError(400, `${field} must be a valid date`);
    return date;
};

const parseTaxBreakup = (raw: unknown): Array<{ name: string; amount: number }> | null => {
    if (raw === undefined || raw === null) return null;
    if (!Array.isArray(raw)) throw new ApiError(400, 'taxBreakup must be an array of { name, amount }');

    const parts: Array<{ name: string; amount: number }> = [];
    for (const part of raw) {
        const name = typeof part?.name === 'string' ? part.name.trim() : '';
        if (!name) throw new ApiError(400, 'Each taxBreakup entry needs a name');
        if (name.length > 40) throw new ApiError(400, 'taxBreakup name is too long');

        const amountDec = parseMoney(part?.amount, `taxBreakup amount for ${name}`, { allowZero: true });
        if (amountDec.greaterThan(0)) parts.push({ name, amount: Number(amountDec) });
    }
    return parts;
};

const generateCreditNoteNumber = async (db: any, companyId: string, date: Date): Promise<string> => {
    const year = date.getFullYear();
    const padLen = 5;
    const prefixYear = `CN-${year}-`;

    const sequence = await db.invoiceSequence.upsert({
        where: { companyId_prefix_year: { companyId, prefix: 'CN', year } },
        update: { lastSeq: { increment: 1 } },
        create: { companyId, prefix: 'CN', year, lastSeq: 1 }
    });

    let candidateSeq: number = sequence.lastSeq;

    // Self-heal (restore/import): DB me pehle se higher number ho to uske aage se.
    const maxCn = await db.creditNote.findFirst({
        where: { companyId, creditNoteNumber: { startsWith: prefixYear } },
        orderBy: { creditNoteNumber: 'desc' },
        select: { creditNoteNumber: true }
    });
    if (maxCn?.creditNoteNumber) {
        const parsed = parseInt(String(maxCn.creditNoteNumber).split('-').pop() as string, 10);
        if (!isNaN(parsed) && parsed >= candidateSeq) candidateSeq = parsed + 1;
    }

    let candidate = `${prefixYear}${String(candidateSeq).padStart(padLen, '0')}`;
    let attempts = 0;
    while (attempts < 1000) {
        const existing = await db.creditNote.findFirst({
            where: { companyId, creditNoteNumber: candidate },
            select: { id: true }
        });
        if (!existing) break;
        candidateSeq++;
        candidate = `${prefixYear}${String(candidateSeq).padStart(padLen, '0')}`;
        attempts++;
    }

    if (candidateSeq > sequence.lastSeq) {
        await db.invoiceSequence.update({
            where: { companyId_prefix_year: { companyId, prefix: 'CN', year } },
            data: { lastSeq: candidateSeq }
        });
    }

    return candidate;
};

const requireCompany = (req: AuthRequest): string => {
    const companyId = req.user?.companyId;
    if (!companyId) throw new ApiError(400, 'User must belong to a company');
    return companyId;
};

const requirePermission = (req: AuthRequest, action: 'read' | 'create' | 'update' | 'delete') => {
    if (!PermissionService.hasBasicPermission(req.user, 'Accounting', action)) {
        throw new ApiError(403, `Access denied: Requires Accounting.${action} permission`);
    }
};

const creditNoteInclude = {
    invoice: { select: { id: true, invoiceNumber: true, total: true, paidAmount: true, status: true } },
    client: { select: { id: true, name: true, gstin: true } },
    journalEntry: { select: { id: true, reference: true, status: true, date: true } }
};

const respondError = (res: Response, error: any, fallback: string) => {
    if (error instanceof ApiError) {
        return res.status(error.status).json({ error: error.message });
    }
    if (error?.code === 'P2002') {
        return res.status(409).json({ error: 'Credit note was already applied or number already exists' });
    }
    console.error(fallback, error);
    return res.status(500).json({ error: fallback });
};

export const createCreditNote = async (req: AuthRequest, res: Response) => {
    try {
        requirePermission(req, 'create');
        const companyId = requireCompany(req);
        const body = req.body || {};

        let invoice: any = null;
        if (body.invoiceId !== undefined && body.invoiceId !== null && body.invoiceId !== '') {
            if (typeof body.invoiceId !== 'string') throw new ApiError(400, 'invoiceId must be a string');
            invoice = await prisma.invoice.findFirst({ where: { id: body.invoiceId, companyId } });
            if (!invoice) throw new ApiError(404, 'Invoice not found');
            if (invoice.status === 'cancelled') throw new ApiError(400, 'Cannot create a credit note for a cancelled invoice');
        }

        let client: any = null;
        const clientId: string | null = body.clientId || invoice?.clientId || null;
        if (clientId) {
            if (typeof clientId !== 'string') throw new ApiError(400, 'clientId must be a string');
            client = await prisma.client.findFirst({ where: { id: clientId, companyId } });
            if (!client) throw new ApiError(400, 'Client not found in this company');
        }

        const creditNoteDate = parseDate(body.creditNoteDate, 'creditNoteDate');
        const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
        if (!reason) throw new ApiError(400, 'reason is required');
        if (reason.length > 500) throw new ApiError(400, 'reason is too long (max 500)');

        const notes = body.notes === undefined || body.notes === null ? null : String(body.notes);
        if (notes && notes.length > 2000) throw new ApiError(400, 'notes is too long (max 2000)');

        const amount = parseMoney(body.amount, 'amount');
        const taxBreakup = parseTaxBreakup(body.taxBreakup);
        let taxAmount = new Decimal(0);
        if (taxBreakup) {
            taxAmount = taxBreakup.reduce((sum, part) => sum.plus(part.amount), new Decimal(0));
            if (body.taxAmount !== undefined && body.taxAmount !== null && body.taxAmount !== '') {
                const provided = parseMoney(body.taxAmount, 'taxAmount', { allowZero: true });
                if (provided.minus(taxAmount).abs().greaterThan(0.01)) {
                    throw new ApiError(400, 'taxAmount does not match the sum of taxBreakup');
                }
            }
        } else if (body.taxAmount !== undefined && body.taxAmount !== null && body.taxAmount !== '') {
            taxAmount = parseMoney(body.taxAmount, 'taxAmount', { allowZero: true });
        }
        taxAmount = round2(taxAmount);

        const totalAmount = round2(amount.plus(taxAmount));

        if (invoice) {
            if (['draft', 'cancelled', 'void'].includes(invoice.status)) {
                throw new ApiError(400, `Cannot create a credit note against a ${invoice.status} invoice`);
            }
            const outstanding = round2(new Decimal(invoice.total).minus(invoice.paidAmount));
            if (totalAmount.greaterThan(outstanding.plus(0.01))) {
                throw new ApiError(400, 'Credit note amount exceeds invoice outstanding balance');
            }
        }

        const currency = body.currency
            ? String(body.currency).toUpperCase()
            : (invoice?.currency || client?.currency || 'INR');
        if (!/^[A-Z]{3}$/.test(currency)) throw new ApiError(400, 'currency must be a 3-letter code');

        const created = await prisma.$transaction(async (tx: any) => {
            const creditNoteNumber = await generateCreditNoteNumber(tx, companyId, creditNoteDate);
            return tx.creditNote.create({
                data: {
                    companyId,
                    clientId,
                    invoiceId: invoice?.id ?? null,
                    creditNoteNumber,
                    creditNoteDate,
                    reason,
                    status: 'draft',
                    amount,
                    taxAmount,
                    totalAmount,
                    currency,
                    ...(taxBreakup ? { taxBreakup: taxBreakup as unknown as Prisma.InputJsonValue } : {}),
                    notes,
                    createdById: req.userId ?? null
                },
                include: creditNoteInclude
            });
        });

        await logAction(req, {
            action: 'CREATE',
            module: 'Accounting',
            entityType: 'CreditNote',
            entityId: created.id,
            details: `Credit note ${created.creditNoteNumber} created (${created.totalAmount})`,
            changes: { amount: Number(created.amount), taxAmount: Number(created.taxAmount), totalAmount: Number(created.totalAmount) }
        });

        res.status(201).json(created);
    } catch (error: any) {
        respondError(res, error, 'Failed to create credit note');
    }
};

export const getCreditNotes = async (req: AuthRequest, res: Response) => {
    try {
        requirePermission(req, 'read');
        const companyId = requireCompany(req);
        const { status, invoiceId, clientId, from, to, limit } = req.query;

        const where: any = { companyId };
        if (status) {
            if (!CREDIT_NOTE_STATUSES.includes(status as any)) throw new ApiError(400, 'Invalid status filter');
            where.status = status;
        }
        if (invoiceId) where.invoiceId = String(invoiceId);
        if (clientId) where.clientId = String(clientId);
        if (from || to) {
            where.creditNoteDate = {};
            if (from) where.creditNoteDate.gte = parseDate(from, 'from');
            if (to) where.creditNoteDate.lte = parseDate(to, 'to');
        }

        const parsedLimit = limit === undefined ? 100 : Number(limit);
        if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 500) {
            throw new ApiError(400, 'limit must be an integer between 1 and 500');
        }

        const data = await prisma.creditNote.findMany({
            where,
            include: creditNoteInclude,
            orderBy: { creditNoteDate: 'desc' },
            take: parsedLimit
        });

        res.json(data);
    } catch (error: any) {
        respondError(res, error, 'Failed to fetch credit notes');
    }
};

export const getCreditNoteById = async (req: AuthRequest, res: Response) => {
    try {
        requirePermission(req, 'read');
        const companyId = requireCompany(req);
        const { id } = req.params;

        const creditNote = await prisma.creditNote.findFirst({
            where: { id, companyId },
            include: creditNoteInclude
        });
        if (!creditNote) throw new ApiError(404, 'Credit note not found');

        res.json(creditNote);
    } catch (error: any) {
        respondError(res, error, 'Failed to fetch credit note');
    }
};

export const updateCreditNote = async (req: AuthRequest, res: Response) => {
    try {
        requirePermission(req, 'update');
        const companyId = requireCompany(req);
        const { id } = req.params;

        const existing = await prisma.creditNote.findFirst({ where: { id, companyId } });
        if (!existing) throw new ApiError(404, 'Credit note not found');
        if (existing.status !== 'draft') throw new ApiError(400, 'Only draft credit notes can be updated');

        const body = req.body || {};
        const data: any = {};

        if (body.reason !== undefined) {
            const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
            if (!reason) throw new ApiError(400, 'reason cannot be empty');
            if (reason.length > 500) throw new ApiError(400, 'reason is too long (max 500)');
            data.reason = reason;
        }
        if (body.notes !== undefined) {
            const notes = body.notes === null ? null : String(body.notes);
            if (notes && notes.length > 2000) throw new ApiError(400, 'notes is too long (max 2000)');
            data.notes = notes;
        }
        if (body.creditNoteDate !== undefined) {
            data.creditNoteDate = parseDate(body.creditNoteDate, 'creditNoteDate');
        }

        if (body.amount !== undefined || body.taxAmount !== undefined || body.taxBreakup !== undefined) {
            const amount = body.amount !== undefined ? parseMoney(body.amount, 'amount') : new Decimal(existing.amount);
            const taxBreakup = body.taxBreakup !== undefined ? parseTaxBreakup(body.taxBreakup) : null;
            let taxAmount = new Decimal(existing.taxAmount);
            if (taxBreakup !== null) {
                taxAmount = taxBreakup.reduce((sum, part) => sum.plus(part.amount), new Decimal(0));
            } else if (body.taxAmount !== undefined) {
                taxAmount = parseMoney(body.taxAmount, 'taxAmount', { allowZero: true });
            }
            taxAmount = round2(taxAmount);
            const totalAmount = round2(amount.plus(taxAmount));

            if (existing.invoiceId) {
                const invoice = await prisma.invoice.findFirst({ where: { id: existing.invoiceId, companyId } });
                if (!invoice) throw new ApiError(400, 'Linked invoice not found');
                const outstanding = round2(new Decimal(invoice.total).minus(invoice.paidAmount));
                if (totalAmount.greaterThan(outstanding.plus(0.01))) {
                    throw new ApiError(400, 'Credit note amount exceeds invoice outstanding balance');
                }
            }

            data.amount = amount;
            data.taxAmount = taxAmount;
            data.totalAmount = totalAmount;
            if (body.taxBreakup !== undefined) {
                data.taxBreakup = taxBreakup === null
                    ? Prisma.DbNull
                    : (taxBreakup as unknown as Prisma.InputJsonValue);
            }
        }

        if (body.invoiceId !== undefined && body.invoiceId !== existing.invoiceId) {
            if (body.invoiceId) {
                const invoice = await prisma.invoice.findFirst({ where: { id: String(body.invoiceId), companyId } });
                if (!invoice) throw new ApiError(404, 'Invoice not found');
                if (invoice.status === 'cancelled') throw new ApiError(400, 'Cannot link a cancelled invoice');
                data.invoiceId = invoice.id;
                data.clientId = invoice.clientId;
            } else {
                data.invoiceId = null;
            }
        }

        const updated = await prisma.creditNote.update({
            where: { id },
            data,
            include: creditNoteInclude
        });

        await logAction(req, {
            action: 'UPDATE',
            module: 'Accounting',
            entityType: 'CreditNote',
            entityId: id,
            details: `Credit note ${updated.creditNoteNumber} updated`,
            changes: data
        });

        res.json(updated);
    } catch (error: any) {
        respondError(res, error, 'Failed to update credit note');
    }
};

export const deleteCreditNote = async (req: AuthRequest, res: Response) => {
    try {
        requirePermission(req, 'delete');
        const companyId = requireCompany(req);
        const { id } = req.params;

        const existing = await prisma.creditNote.findFirst({ where: { id, companyId } });
        if (!existing) throw new ApiError(404, 'Credit note not found');
        if (existing.status !== 'draft') throw new ApiError(400, 'Applied credit notes cannot be deleted');

        await prisma.creditNote.delete({ where: { id } });

        await logAction(req, {
            action: 'DELETE',
            module: 'Accounting',
            entityType: 'CreditNote',
            entityId: id,
            details: `Credit note ${existing.creditNoteNumber} deleted`
        });

        res.json({ message: 'Credit note deleted successfully' });
    } catch (error: any) {
        respondError(res, error, 'Failed to delete credit note');
    }
};

export const applyCreditNote = async (req: AuthRequest, res: Response) => {
    try {
        requirePermission(req, 'update');
        const companyId = requireCompany(req);
        const { id } = req.params;
        const userId = req.userId;

        const applied = await prisma.$transaction(async (tx: any) => {
            const creditNote = await tx.creditNote.findFirst({
                where: { id, companyId },
                include: { invoice: true }
            });
            if (!creditNote) throw new ApiError(404, 'Credit note not found');
            if (creditNote.status !== 'draft') {
                throw new ApiError(400, `Credit note is already ${creditNote.status}`);
            }

            let invoiceUpdate: { id: string; paidAmount: Decimal; status: string } | null = null;

            if (creditNote.invoiceId) {
                const invoice = await tx.invoice.findFirst({ where: { id: creditNote.invoiceId, companyId } });
                if (!invoice) throw new ApiError(400, 'Linked invoice not found');
                if (['draft', 'cancelled', 'void'].includes(invoice.status)) {
                    throw new ApiError(400, `Cannot apply a credit note to a ${invoice.status} invoice`);
                }

                const total = new Decimal(invoice.total);
                const paid = new Decimal(invoice.paidAmount);
                const outstanding = round2(total.minus(paid));
                if (new Decimal(creditNote.totalAmount).greaterThan(outstanding.plus(0.01))) {
                    throw new ApiError(400, 'Credit note amount exceeds invoice outstanding balance');
                }

                const newPaid = round2(paid.plus(creditNote.totalAmount));
                const status = newPaid.greaterThanOrEqualTo(round2(total.minus(0.01))) ? 'paid' : 'partial';
                invoiceUpdate = { id: invoice.id, paidAmount: newPaid, status };
            }

            const journal = await accountingService.postCreditNoteToLedger(creditNote.id, userId, tx);

            if (invoiceUpdate) {
                await tx.invoice.update({
                    where: { id: invoiceUpdate.id },
                    data: { paidAmount: invoiceUpdate.paidAmount, status: invoiceUpdate.status }
                });
            }

            return tx.creditNote.update({
                where: { id },
                data: {
                    status: 'applied',
                    // Invoice par applied; standalone credit note par 0 (sirf journal).
                    appliedAmount: invoiceUpdate ? creditNote.totalAmount : new Decimal(0),
                    appliedAt: new Date(),
                    journalEntryId: journal.id
                },
                include: creditNoteInclude
            });
        });

        await logAction(req, {
            action: 'UPDATE',
            module: 'Accounting',
            entityType: 'CreditNote',
            entityId: id,
            details: `Credit note ${applied.creditNoteNumber} applied (${applied.totalAmount})`,
            changes: { appliedAmount: Number(applied.appliedAmount), journalEntryId: applied.journalEntryId }
        });

        res.json(applied);
    } catch (error: any) {
        respondError(res, error, 'Failed to apply credit note');
    }
};
