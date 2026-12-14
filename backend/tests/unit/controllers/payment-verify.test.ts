import prisma from '@/prisma/client';
import paymentService from '@/services/payment.service';
import * as accountingService from '@/services/accounting.service';
import { verifyPayment, createPaymentLink, handlePaymentWebhook } from '@/controllers/payment.controller';
import { verifySubscriptionPayment, createSubscriptionCheckout } from '@/controllers/platform.controller';
import { InvoiceService } from '@/services/invoice.service';

// T6 (Phase A): payment verify/webhook hardening + platform subscription verify binding.
// Mock DB where-clauses ko honor karta hai (invoice company scope asal me apply hota hai).
jest.mock('@/prisma/client', () => ({
    payment: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
    invoice: { findFirst: jest.fn(), findUnique: jest.fn(), update: jest.fn() },
    company: { findUnique: jest.fn(), update: jest.fn() },
    tenantSubscription: { findUnique: jest.fn(), findMany: jest.fn(), update: jest.fn(), upsert: jest.fn() },
    tenantPlan: { findUnique: jest.fn() },
    user: { findFirst: jest.fn() },
    $transaction: jest.fn(),
}));
jest.mock('@/services/payment.service', () => ({
    __esModule: true,
    default: {
        verifyPaymentSignature: jest.fn(),
        getPaymentDetails: jest.fn(),
        createPaymentLink: jest.fn(),
        getCashfreeClient: jest.fn(),
        capturePaypalOrder: jest.fn(),
        verifyCashfreeSignature: jest.fn(),
        verifyRazorpayWebhookSignature: jest.fn(),
        createCashfreeOrder: jest.fn(),
        createPaypalOrder: jest.fn(),
    },
}));
jest.mock('@/services/accounting.service', () => ({
    postPaymentToLedger: jest.fn(),
    postInvoiceToLedger: jest.fn(),
    deleteLedgerPostings: jest.fn(),
}));
jest.mock('@/services/email.service', () => ({ sendEmail: jest.fn() }));
jest.mock('@/services/platform-accounting.service', () => ({
    postSubscriptionRevenueToPlatform: jest.fn(),
}));
jest.mock('@/utils/context', () => ({ runWithoutCompanyContext: jest.fn((fn: any) => fn()) }));

const mockRes = () => {
    const res: any = {};
    res.status = jest.fn().mockReturnValue(res);
    res.json = jest.fn().mockReturnValue(res);
    return res;
};
const caller = (body: any = {}, extra: any = {}) => ({
    userId: 'u1',
    user: { id: 'u1', companyId: 'comp-1' },
    body,
    headers: {},
    params: {},
    query: {},
    ...extra,
} as any);

const makeInvoice = (overrides: any = {}) => ({
    id: 'inv-1', companyId: 'comp-1', currency: 'INR', total: 100, paidAmount: 0, status: 'sent', ...overrides,
});
const makePayment = (overrides: any = {}) => ({
    id: 'pay-1', amount: 100, status: 'pending', gatewayOrderId: 'order-1', transactionId: null,
    invoiceId: 'inv-1', invoice: makeInvoice(), ...overrides,
});

let payments: any[] = [];

const matchWhere = (p: any, where: any): boolean => {
    if (!where) return true;
    if (where.id && p.id !== where.id) return false;
    if (where.gatewayOrderId && p.gatewayOrderId !== where.gatewayOrderId) return false;
    if (where.OR && !where.OR.some((c: any) =>
        (c.gatewayOrderId !== undefined && p.gatewayOrderId === c.gatewayOrderId) ||
        (c.transactionId !== undefined && p.transactionId === c.transactionId)
    )) return false;
    if (where.invoice?.companyId && p.invoice?.companyId !== where.invoice.companyId) return false;
    if (where.invoiceId === null && p.invoiceId !== null) return false;
    return true;
};

beforeEach(() => {
    jest.clearAllMocks();
    payments = [];
    (prisma.payment.findFirst as jest.Mock).mockImplementation(async ({ where }: any) => {
        const found = payments.find((p) => matchWhere(p, where));
        return found ? { ...found, invoice: found.invoice ? { ...found.invoice } : null } : null;
    });
    (prisma.payment.findUnique as jest.Mock).mockImplementation(async ({ where }: any) => {
        const found = payments.find((p) => p.id === where.id);
        return found ? { ...found } : null;
    });
    (prisma.payment.update as jest.Mock).mockResolvedValue({});
    (prisma.invoice.update as jest.Mock).mockResolvedValue({});
    (prisma.company.findUnique as jest.Mock).mockResolvedValue({ paymentConfig: {} });
    (prisma.company.update as jest.Mock).mockResolvedValue({});
    (paymentService.verifyPaymentSignature as jest.Mock).mockReturnValue(true);
    (paymentService.getPaymentDetails as jest.Mock).mockResolvedValue({ amount: 10000, currency: 'INR' });
});

describe('T6 payment verify/webhook hardening', () => {
    it('1. cross-tenant verify: dusre tenant ke invoice ka payment 404, koi update/post nahi', async () => {
        payments = [makePayment({ invoice: makeInvoice({ companyId: 'comp-other' }) })];
        const res = mockRes();
        await verifyPayment(caller({ gateway: 'razorpay', paymentId: 'gw-pay', orderId: 'order-1', signature: 'sig' }), res);
        expect(res.status).toHaveBeenCalledWith(404);
        expect(prisma.payment.update).not.toHaveBeenCalled();
        expect(accountingService.postPaymentToLedger).not.toHaveBeenCalled();
    });

    it('2. invoice-less payment verify 400 (ownership prove nahi hota)', async () => {
        payments = [makePayment({ invoiceId: null, invoice: null })];
        const res = mockRes();
        await verifyPayment(caller({ gateway: 'razorpay', paymentId: 'gw-pay', orderId: 'order-1', signature: 'sig' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toBe('Payment is not linked to an invoice');
        expect(prisma.payment.update).not.toHaveBeenCalled();
    });

    it('3. amount mismatch (gateway 500 vs payment 100) 400, status success nahi hota', async () => {
        payments = [makePayment()];
        (paymentService.getPaymentDetails as jest.Mock).mockResolvedValue({ amount: 50000, currency: 'INR' });
        const res = mockRes();
        await verifyPayment(caller({ gateway: 'razorpay', paymentId: 'gw-pay', orderId: 'order-1', signature: 'sig' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toBe('Payment amount/currency mismatch');
        expect(prisma.payment.update).not.toHaveBeenCalled();
        expect(accountingService.postPaymentToLedger).not.toHaveBeenCalled();
    });

    it('4. overpay link request (balance 100, request 150) 400, link/create nahi', async () => {
        (prisma.invoice.findFirst as jest.Mock).mockResolvedValue({
            id: 'inv-1', companyId: 'comp-1', total: 100, paidAmount: 0, currency: 'INR', invoiceNumber: 'INV-1',
            clientId: 'c1', client: { name: 'C', email: 'c@x.com', phone: '1' },
        });
        const res = mockRes();
        await createPaymentLink(caller({ invoiceId: 'inv-1', amount: 150 }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(paymentService.createPaymentLink).not.toHaveBeenCalled();
        expect(prisma.payment.create).not.toHaveBeenCalled();
    });

    it('5. recordPayment overpay throw (balance se zyada)', async () => {
        const tx = {
            invoice: {
                findFirst: jest.fn().mockResolvedValue({ id: 'inv-1', companyId: 'comp-1', status: 'sent', total: 100, paidAmount: 50 }),
                update: jest.fn(),
            },
            payment: { create: jest.fn() },
        };
        (prisma.$transaction as jest.Mock).mockImplementation(async (cb: any) => cb(tx));
        await expect(InvoiceService.recordPayment('inv-1', 100, 'cash', undefined, 'comp-1'))
            .rejects.toThrow('Payment amount exceeds invoice balance');
        expect(tx.payment.create).not.toHaveBeenCalled();
    });

    it('6. platform verify orderId mismatch (notes A, body B) 400, subscription update nahi', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({
            id: 'sub-1', companyId: 'comp-1', planId: 'plan-current',
            notes: JSON.stringify({ checkoutPlanId: 'plan-new', checkoutGateway: 'cashfree', checkoutOrderId: 'order-A' }),
            plan: { id: 'plan-current' },
        });
        const res = mockRes();
        await verifySubscriptionPayment(caller({ gateway: 'cashfree', orderId: 'order-B' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.tenantSubscription.update).not.toHaveBeenCalled();
        expect(paymentService.getCashfreeClient).not.toHaveBeenCalled();
    });

    it('7. webhook bina rawBody/signature headers: fail-closed, koi payment success nahi', async () => {
        const res = mockRes();
        await handlePaymentWebhook({
            body: { event: 'payment.captured', payload: { payment: { entity: { order_id: 'order-1', id: 'gw-1', amount: 10000, currency: 'INR' } } } },
            headers: {},
        } as any, res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(prisma.payment.update).not.toHaveBeenCalled();
        expect(accountingService.postPaymentToLedger).not.toHaveBeenCalled();
    });

    it('8. cashfree checkout non-INR plan par 400, order create nahi', async () => {
        (prisma.tenantPlan.findUnique as jest.Mock).mockResolvedValue({ id: 'plan-usd', price: 100, currency: 'USD' });
        (prisma.user.findFirst as jest.Mock).mockResolvedValue({ id: 'u1', email: 'a@x.com', phone: '1' });
        const res = mockRes();
        await createSubscriptionCheckout(caller({ planId: 'plan-usd', gateway: 'cashfree' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect(paymentService.createCashfreeOrder).not.toHaveBeenCalled();
        expect(prisma.tenantSubscription.upsert).not.toHaveBeenCalled();
    });

    it('9. platform verify amount mismatch (gateway 50 vs plan 100) 400, update nahi', async () => {
        (prisma.tenantSubscription.findUnique as jest.Mock).mockResolvedValue({
            id: 'sub-1', companyId: 'comp-1', planId: 'plan-1',
            notes: JSON.stringify({ checkoutPlanId: 'plan-1', checkoutGateway: 'cashfree', checkoutOrderId: 'order-A' }),
            plan: { id: 'plan-1' },
        });
        (prisma.tenantPlan.findUnique as jest.Mock).mockResolvedValue({
            id: 'plan-1', price: 100, currency: 'INR', billingInterval: 'monthly', name: 'P', code: 'p',
        });
        (paymentService.getCashfreeClient as jest.Mock).mockReturnValue({
            PGFetchOrder: jest.fn().mockResolvedValue({ data: { order_status: 'PAID', order_amount: 50, order_currency: 'INR' } }),
        });
        const res = mockRes();
        await verifySubscriptionPayment(caller({ gateway: 'cashfree', orderId: 'order-A' }), res);
        expect(res.status).toHaveBeenCalledWith(400);
        expect((res.json as jest.Mock).mock.calls[0][0].error).toBe('Payment amount/currency mismatch');
        expect(prisma.tenantSubscription.update).not.toHaveBeenCalled();
    });
});
