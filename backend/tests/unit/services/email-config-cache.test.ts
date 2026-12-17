import prisma from '@/prisma/client';
import { resolveEmailConfig } from '@/services/email.service';
import { invalidate } from '@/utils/config-cache';

// Perf audit #8: har email send par company emailConfig dobara DB se nahi aata;
// 60s TTL + settings save par invalidate.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: { company: { findUnique: jest.fn() } },
}));
jest.mock('@/services/pdf.service', () => ({ PDFService: {} }));
jest.mock('@/services/queue.service', () => ({
    QueueService: { enqueueOrExecute: jest.fn(), registerWorker: jest.fn() },
}));
jest.mock('@/services/storage.service', () => ({ StorageService: {} }));

const companyFindUnique = prisma.company.findUnique as unknown as jest.Mock;

beforeEach(() => {
    invalidate('');
    companyFindUnique.mockResolvedValue({
        emailConfig: {
            default: { provider: 'smtp', smtpHost: 'smtp.example.com', defaultFrom: 'erp@example.com' },
        },
        ssoConfig: null,
    });
});

describe('resolveEmailConfig config-cache', () => {
    it('same company ke liye ek hi company.findUnique', async () => {
        await resolveEmailConfig('company-email-cache-1');
        await resolveEmailConfig('company-email-cache-1');

        expect(companyFindUnique).toHaveBeenCalledTimes(1);
    });

    it('invalidate ke baad dobara fetch', async () => {
        await resolveEmailConfig('company-email-cache-2');
        invalidate('email-config:company-email-cache-2');
        await resolveEmailConfig('company-email-cache-2');

        expect(companyFindUnique).toHaveBeenCalledTimes(2);
    });

    it('60s TTL ke baad dobara fetch', async () => {
        jest.useFakeTimers();
        try {
            await resolveEmailConfig('company-email-cache-ttl');
            await resolveEmailConfig('company-email-cache-ttl');
            expect(companyFindUnique).toHaveBeenCalledTimes(1);

            jest.advanceTimersByTime(60_001);

            await resolveEmailConfig('company-email-cache-ttl');
            expect(companyFindUnique).toHaveBeenCalledTimes(2);
        } finally {
            jest.useRealTimers();
        }
    });
});
