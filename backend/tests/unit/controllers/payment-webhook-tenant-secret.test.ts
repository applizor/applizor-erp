import prisma from '@/prisma/client';
import paymentService from '@/services/payment.service';
import * as accountingService from '@/services/accounting.service';
import { decryptPII } from '@/utils/crypto.util';
import { handlePaymentWebhook } from '@/controllers/payment.controller';

// PM-5b item 2: Razorpay webhook signature tenant ke paymentConfig.razorpayKeySecret
// se verify hoti hai (env secret se nahi). Encrypted secret decrypt hota hai;
// tenant secret missing ho to fail-closed.

jest.mock('@/prisma/client', () => ({
    __esModule: true,
    default: {
        payment: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
        invoice: { update: jest.fn() },
        company: { findUnique: jest.fn() },
    },
}));

jest.mock('@/services/payment.service', () => ({
    __esModule: true,
    default: {
        verifyRazorpayWebhookSignature: jest.fn(),
        verifyCashfreeSignature: jest.fn(),
    },
}));

jest.mock('@/services/accounting.service', () => ({
    postPaymentToLedger: jest.fn(),
}));

jest.mock('@/utils/crypto.util', () => ({
    decryptPII: jest.fn((value: any) => value),
}));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};

const webhookPayment = (overrides: any = {}) => ({
    id: 'pay-1',
    amount: 100,
    status: 'pending',
    gatewayOrderId: 'order-1',
    transactionId: null,
    invoiceId: 'inv-1',
    invoice: {
        id: 'inv-1',
        companyId: 'comp-1',
        currency: 'INR',
        total: 100,
        paidAmount: 0,
        status: 'sent',
    },
    ...overrides,
});

const webhookBody = () => ({
    event: 'payment.captured',
    payload: {
        payment: {
            entity: { order_id: 'order-1', id: 'gw-pay-1', amount: 10000, currency: 'INR' },
        },
    },
});

const webhookReq = () => ({
    body: webhookBody(),
    headers: { 'x-razorpay-signature': 'sig-1' },
    rawBody: Buffer.from(JSON.stringify(webhookBody())),
} as any);

beforeEach(() => {
    jest.clearAllMocks();
    (decryptPII as jest.Mock).mockImplementation((v: any) => v);
    (prisma.payment.findFirst as jest.Mock).mockResolvedValue(webhookPayment());
    (prisma.payment.findUnique as jest.Mock).mockResolvedValue(webhookPayment());
    (prisma.payment.update as jest.Mock).mockResolvedValue({});
    (prisma.invoice.update as jest.Mock).mockResolvedValue({});
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({
        paymentConfig: { razorpayKeySecret: 'tenant-secret' },
    });
    (accountingService.postPaymentToLedger as jest.Mock).mockResolvedValue({});
    (paymentService.verifyRazorpayWebhookSignature as jest.Mock).mockImplementation(
        (_body: any, _sig: any, config: any) => config?.razorpayKeySecret === 'tenant-secret'
    );
});

describe('Razorpay webhook tenant secret (PM-5b item 2)', () => {
    it('invoice company ke paymentConfig secret se signature verify hoti hai', async () => {
        const res = mockRes();
        await handlePaymentWebhook(webhookReq(), res);

        expect(prisma.company.findUnique).toHaveBeenCalledWith({
            where: { id: 'comp-1' },
            select: { paymentConfig: true },
        });
        expect(paymentService.verifyRazorpayWebhookSignature).toHaveBeenCalledWith(
            expect.any(String),
            'sig-1',
            expect.objectContaining({ razorpayKeySecret: 'tenant-secret' })
        );

        expect(res.status).not.toHaveBeenCalledWith(400);
        expect(prisma.payment.update).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: 'pay-1' },
            data: expect.objectContaining({ status: 'success' }),
        }));
        expect(accountingService.postPaymentToLedger).toHaveBeenCalledWith('pay-1');
    });

    it('encrypted tenant secret decrypt karke verify karta hai', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            paymentConfig: { razorpayKeySecret: 'enc:iv:tag:cipher' },
        });
        (decryptPII as jest.Mock).mockImplementation((v: any) =>
            v === 'enc:iv:tag:cipher' ? 'tenant-secret' : v
        );

        const res = mockRes();
        await handlePaymentWebhook(webhookReq(), res);

        expect(decryptPII).toHaveBeenCalledWith('enc:iv:tag:cipher');
        expect(paymentService.verifyRazorpayWebhookSignature).toHaveBeenCalledWith(
            expect.any(String),
            'sig-1',
            expect.objectContaining({ razorpayKeySecret: 'tenant-secret' })
        );
        expect(prisma.payment.update).toHaveBeenCalled();
    });

    it('galat secret par verify fail: koi payment success nahi', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({
            paymentConfig: { razorpayKeySecret: 'wrong-secret' },
        });

        const res = mockRes();
        await handlePaymentWebhook(webhookReq(), res);

        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.payment.update).not.toHaveBeenCalled();
        expect(accountingService.postPaymentToLedger).not.toHaveBeenCalled();
    });

    it('tenant secret missing ho to env fallback nahi - fail closed', async () => {
        (prisma.company.findUnique as jest.Mock).mockResolvedValue({ paymentConfig: {} });

        const res = mockRes();
        await handlePaymentWebhook(webhookReq(), res);

        expect(paymentService.verifyRazorpayWebhookSignature).not.toHaveBeenCalled();
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.payment.update).not.toHaveBeenCalled();
    });

    it('amount mismatch par verified signature ke bawajood payment success nahi', async () => {
        (prisma.payment.findFirst as jest.Mock).mockResolvedValue(webhookPayment({ amount: 999 }));

        const res = mockRes();
        await handlePaymentWebhook(webhookReq(), res);

        expect(prisma.payment.update).not.toHaveBeenCalled();
    });
});
