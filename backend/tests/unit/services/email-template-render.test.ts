import prisma from '@/prisma/client';
import { buildTemplateEmail, renderEmailTemplate } from '@/services/email.service';

// D11-B2: shared renderer/resolver semantics (spec §3.4, §5 rules 1-3).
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
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));

const findFirst = prisma.emailTemplate.findFirst as jest.Mock;

describe('renderEmailTemplate', () => {
    it('body values HTML-escape karta hai, subject values raw rakhta hai', () => {
        const rendered = renderEmailTemplate(
            'invoice',
            { subject: 'Hello {{clientName}}', body: '<p>{{clientName}}</p>' },
            { clientName: '<b>X</b>' }
        );

        expect(rendered.bodyHtml).toBe('<p>&lt;b&gt;X&lt;/b&gt;</p>');
        expect(rendered.subject).toBe('Hello <b>X</b>');
        expect(rendered.unknownPlaceholders).toEqual([]);
    });

    it('subject me CR/LF collapse hota hai aur trim (header injection guard)', () => {
        const rendered = renderEmailTemplate(
            'invoice',
            { subject: '  Hi {{clientName}}\n ', body: '' },
            { clientName: 'A\r\nB' }
        );

        expect(rendered.subject).toBe('Hi A B');
    });

    it('single pass: value ke andar ka {{other}} dobara expand nahi hota', () => {
        const rendered = renderEmailTemplate(
            'invoice',
            { subject: '{{companyName}}', body: '{{companyName}}' },
            { companyName: '{{clientName}}', clientName: 'Ravi' }
        );

        expect(rendered.bodyHtml).toBe('{{clientName}}');
        expect(rendered.subject).toBe('{{clientName}}');
    });

    it('unknown tokens literal rehte hain aur ek baar sorted report hote hain', () => {
        const rendered = renderEmailTemplate(
            'invoice',
            { subject: '{{zeta}}', body: '{{zeta}} {{alpha}} {{zeta}} {{clientName}}' },
            { clientName: 'Ravi' }
        );

        expect(rendered.bodyHtml).toBe('{{zeta}} {{alpha}} {{zeta}} Ravi');
        expect(rendered.subject).toBe('{{zeta}}');
        expect(rendered.unknownPlaceholders).toEqual(['alpha', 'zeta']);
    });

    it('declared variable undefined/null ho to empty string render hota hai', () => {
        const rendered = renderEmailTemplate(
            'invoice',
            { subject: 'A{{clientName}}B', body: 'A{{clientName}}B' },
            { clientName: null }
        );

        expect(rendered.subject).toBe('AB');
        expect(rendered.bodyHtml).toBe('AB');
    });
});

describe('buildTemplateEmail', () => {
    beforeEach(() => {
        findFirst.mockResolvedValue(null);
    });

    it('resolver deterministic hai: isActive true + updatedAt desc', async () => {
        findFirst.mockResolvedValue({
            id: 't1',
            subject: 'Invoice #{{invoiceNumber}}',
            body: '<p>{{clientName}}</p>',
        });

        const result = await buildTemplateEmail('comp-1', 'invoice', {
            invoiceNumber: 'INV-1',
            clientName: 'Ravi',
        });

        expect(findFirst).toHaveBeenCalledWith({
            where: { companyId: 'comp-1', type: 'invoice', isActive: true },
            orderBy: { updatedAt: 'desc' },
        });
        expect(result).toEqual({ subject: 'Invoice #INV-1', bodyHtml: '<p>Ravi</p>' });
    });

    it('companyId missing ho to null (koi lookup nahi)', async () => {
        await expect(buildTemplateEmail(undefined, 'invoice', {})).resolves.toBeNull();
        expect(findFirst).not.toHaveBeenCalled();
    });

    it('koi active template na ho to null (fallback)', async () => {
        findFirst.mockResolvedValue(null);
        await expect(buildTemplateEmail('comp-1', 'invoice', {})).resolves.toBeNull();
    });

    it('rendered body blank ho to null (fallback)', async () => {
        findFirst.mockResolvedValue({ id: 't1', subject: 'S', body: '   \n  ' });
        await expect(buildTemplateEmail('comp-1', 'invoice', {})).resolves.toBeNull();
    });

    it('lookup error par warn karta hai aur null deta hai (email fail nahi hoti)', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
        findFirst.mockRejectedValue(new Error('db down'));

        await expect(buildTemplateEmail('comp-1', 'invoice', {})).resolves.toBeNull();
        expect(warn).toHaveBeenCalled();

        warn.mockRestore();
    });
});
