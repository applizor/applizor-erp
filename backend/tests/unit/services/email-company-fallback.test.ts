import prisma from '@/prisma/client';
import { QueueService } from '@/services/queue.service';
import { sendEmail, getCompanyName, getCompanyEmail } from '@/services/email.service';

// PM-5b item 3: company resolve na ho to pehli company ke credentials/identity par
// fallback NAHI. Mail skip + warning; name/email helpers static/env par girte hain.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        emailLog: { create: jest.fn() },
        emailTemplate: { findFirst: jest.fn() },
        company: { findUnique: jest.fn(), findFirst: jest.fn() },
    },
}));

jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));

jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('axios', () => ({ __esModule: true, default: { post: jest.fn() } }));

beforeEach(() => {
    jest.clearAllMocks();
    (prisma.company.findFirst as jest.Mock).mockResolvedValue({ id: 'first-company', name: 'First Co', email: 'first@example.com' });
    (prisma.company.findUnique as jest.Mock).mockResolvedValue(null);
    (prisma.emailLog.create as jest.Mock).mockResolvedValue({ id: 'log-1' });
    (QueueService.enqueueOrExecute as jest.Mock).mockResolvedValue(undefined);
    process.env.EMAIL_FROM = 'env-from@example.com';
    process.env.COMPANY_NAME = 'Env Co';
});

describe('email company fallback removal (PM-5b item 3)', () => {
    it('companyId missing: mail nahi bhejta, warning deta hai, pehli company use nahi karta', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        const result = await sendEmail('to@example.com', 'Subject', '<p>Hi</p>');

        expect(prisma.company.findFirst).not.toHaveBeenCalled();
        expect(prisma.emailLog.create).not.toHaveBeenCalled();
        expect(QueueService.enqueueOrExecute).not.toHaveBeenCalled();
        expect(warn).toHaveBeenCalled();
        expect(result.status).toBe('skipped');

        warn.mockRestore();
    });

    it('companyId diya par company nahi mili: pehli company ke credentials par fallback nahi', async () => {
        const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);

        const name = await getCompanyName('missing-company');
        const email = await getCompanyEmail('missing-company');

        expect(prisma.company.findFirst).not.toHaveBeenCalled();
        expect(name).toBe('Env Co');
        expect(email).toBe('env-from@example.com');
        expect(warn).toHaveBeenCalled();

        warn.mockRestore();
    });

    it('company milne par usi ka name/email return karta hai', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ name: 'Tenant Co', email: 'tenant@example.com' });

        await expect(getCompanyName('comp-1')).resolves.toBe('Tenant Co');
        await expect(getCompanyEmail('comp-1')).resolves.toBe('tenant@example.com');
        expect(prisma.company.findFirst).not.toHaveBeenCalled();
    });
});
