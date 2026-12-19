import prisma from '@/prisma/client';
import { QueueService } from '@/services/queue.service';
import {
    sendInvoiceEmail,
    sendQuotationToClient,
    sendQuotationReminder,
    sendContractNotification,
    sendContractReminder,
    sendInterviewInvite,
} from '@/services/email.service';
import { getTemplateTypeMeta } from '@/services/email-template.registry';

// D11-B4: sender wiring. Har active type ke liye active template render hota hai
// (koi {{ leftover nahi); template na ho to purana hardcoded email byte-for-byte;
// receiveNotifications === false skip; interview invite caller companyId ke saath.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        emailTemplate: { findFirst: jest.fn() },
        company: { findUnique: jest.fn(), findFirst: jest.fn() },
        emailLog: { create: jest.fn() },
    },
}));
jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({
    StorageService: { uploadFile: jest.fn(), getFileBuffer: jest.fn() },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));

const findFirst = prisma.emailTemplate.findFirst as jest.Mock;
const emailLogCreate = prisma.emailLog.create as jest.Mock;
const companyFindUnique = prisma.company.findUnique as jest.Mock;

const INVOICE = {
    companyId: 'comp-1',
    invoiceNumber: 'INV-9',
    client: { name: 'Ravi Sharma', email: 'ravi@example.com' },
    currency: 'INR',
    total: 45000,
    dueDate: '2026-12-31T00:00:00.000Z',
    description: 'Retainer',
    type: 'invoice',
};

const QUOTATION = {
    companyId: 'comp-1',
    quotationNumber: 'QT-1',
    lead: { name: 'Ravi Sharma', email: 'ravi@example.com' },
    currency: 'INR',
    total: 1000,
    validUntil: '2027-01-15T00:00:00.000Z',
    quotationDate: '2026-12-18T00:00:00.000Z',
};

const CONTRACT = {
    companyId: 'comp-1',
    title: 'Annual Support Agreement',
    client: { name: 'Ravi Sharma', email: 'ravi@example.com' },
};

const INTERVIEW = {
    candidateName: 'Priya Verma',
    round: 2,
    type: 'Technical',
    scheduledAt: '2026-12-22T09:30:00.000Z',
    interviewer: 'Arun Sharma',
    meetingLink: 'https://meet.example.com/abc-defg-hij',
    companyId: 'comp-1',
};

// Har active type → us sender ki call.
const SENDERS: Array<{ type: string; send: () => Promise<unknown> }> = [
    { type: 'invoice', send: () => sendInvoiceEmail('ravi@example.com', INVOICE, undefined, false, 'https://pay.example.com/x') },
    { type: 'invoice_followup', send: () => sendInvoiceEmail('ravi@example.com', INVOICE, undefined, true, 'https://pay.example.com/x') },
    { type: 'quotation', send: () => sendQuotationToClient(QUOTATION, 'https://app.example.com/public/q1') },
    { type: 'quotation_followup', send: () => sendQuotationReminder(QUOTATION, 'https://app.example.com/public/q1') },
    { type: 'contract', send: () => sendContractNotification(CONTRACT, 'https://app.example.com/public/c1') },
    { type: 'contract_followup', send: () => sendContractReminder(CONTRACT, 'https://app.example.com/public/c1') },
    { type: 'interview_invite', send: () => sendInterviewInvite('priya@example.com', INTERVIEW) },
];

const allVariablesTemplate = (type: string) => {
    const meta = getTemplateTypeMeta(type)!;
    const tokens = meta.variables.map((variable) => `{{${variable.key}}}`).join(' ');
    return { id: `tpl-${type}`, subject: `Subject ${tokens}`, body: `<p>${tokens}</p>`, type, isActive: true };
};

const lastLog = () => emailLogCreate.mock.calls[0][0].data;

beforeEach(() => {
    companyFindUnique.mockResolvedValue({ name: 'Acme Corp', email: 'acme@example.com' });
    (prisma.company.findFirst as jest.Mock).mockResolvedValue({ name: 'Acme Corp', email: 'acme@example.com' });
    emailLogCreate.mockResolvedValue({ id: 'log-1' });
    (QueueService.enqueueOrExecute as jest.Mock).mockResolvedValue(undefined);
    findFirst.mockResolvedValue(null);
});

describe('active template → rendered email', () => {
    beforeEach(() => {
        findFirst.mockImplementation(async ({ where }: any) => allVariablesTemplate(where.type));
    });

    it.each(SENDERS)('$type: saare declared variables substitute hote hain (koi {{ leftover nahi)', async ({ type, send }) => {
        await send();

        expect(findFirst).toHaveBeenCalledWith({
            where: expect.objectContaining({ companyId: 'comp-1', type, isActive: true }),
            orderBy: { updatedAt: 'desc' },
        });
        const log = lastLog();
        expect(log.subject).not.toContain('{{');
        expect(log.body).not.toContain('{{');
        expect(log.subject).toContain('Acme Corp');
    });
});

describe('no template → existing hardcoded email (fallback)', () => {
    it('invoice fallback subject/body unchanged', async () => {
        await sendInvoiceEmail('ravi@example.com', INVOICE, undefined, false, 'https://pay.example.com/x');
        const log = lastLog();
        expect(log.subject).toBe('Invoice #INV-9 — Acme Corp');
        expect(log.body).toContain('<div class="amount-block"');
        expect(log.body).toContain('Amount Total');
    });

    it('invoice follow-up fallback subject unchanged', async () => {
        await sendInvoiceEmail('ravi@example.com', INVOICE, undefined, true, 'https://pay.example.com/x');
        expect(lastLog().subject).toBe('Reminder: Invoice #INV-9 is due — Acme Corp');
    });

    it('quotation fallback subject/body unchanged', async () => {
        await sendQuotationToClient(QUOTATION, 'https://app.example.com/public/q1');
        const log = lastLog();
        expect(log.subject).toBe('Quotation #QT-1 from Acme Corp');
        expect(log.body).toContain('Quotation Summary');
    });

    it('quotation follow-up fallback subject unchanged', async () => {
        await sendQuotationReminder(QUOTATION, 'https://app.example.com/public/q1');
        const log = lastLog();
        expect(log.subject).toBe('Friendly Reminder: Quotation #QT-1 — Acme Corp');
        expect(log.body).toContain('Proposal Details');
    });

    it('contract fallback subject/body unchanged', async () => {
        await sendContractNotification(CONTRACT, 'https://app.example.com/public/c1');
        const log = lastLog();
        expect(log.subject).toBe('Action Required: Contract for Review — Acme Corp');
        expect(log.body).toContain('Contract Details');
    });

    it('contract follow-up fallback subject unchanged', async () => {
        await sendContractReminder(CONTRACT, 'https://app.example.com/public/c1');
        expect(lastLog().subject).toBe('Reminder: Action Required — Contract Review is Pending — Acme Corp');
    });

    it('interview fallback subject/body unchanged', async () => {
        await sendInterviewInvite('priya@example.com', INTERVIEW);
        const log = lastLog();
        expect(log.subject).toBe('Interview Invitation: Round 2 (Technical) — Acme Corp');
        expect(log.body).toContain('Interview Details');
    });
});

describe('receiveNotifications === false → skip unchanged', () => {
    it('invoice skip: koi template lookup/email log nahi', async () => {
        const result = await sendInvoiceEmail('ravi@example.com', {
            ...INVOICE,
            client: { ...INVOICE.client, receiveNotifications: false },
        });

        expect(result).toEqual({ messageId: 'skipped-pref' });
        expect(findFirst).not.toHaveBeenCalled();
        expect(emailLogCreate).not.toHaveBeenCalled();
    });

    it('quotation skip: koi template lookup/email log nahi', async () => {
        const result = await sendQuotationToClient(
            { ...QUOTATION, client: { name: 'Ravi', receiveNotifications: false } },
            'https://app.example.com/public/q1'
        );

        expect(result).toEqual({ messageId: 'skipped-pref' });
        expect(findFirst).not.toHaveBeenCalled();
        expect(emailLogCreate).not.toHaveBeenCalled();
    });
});

describe('interview invite company scoping', () => {
    it("caller ka companyId company name lookup aur EmailLog dono me use hota hai", async () => {
        await sendInterviewInvite('priya@example.com', INTERVIEW);

        expect(companyFindUnique).toHaveBeenCalledWith({ where: { id: 'comp-1' }, select: { name: true } });
        expect(lastLog().companyId).toBe('comp-1');
    });
});
