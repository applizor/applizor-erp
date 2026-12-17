import { Request, Response } from 'express';
import prisma from '../prisma/client';
import { AuthRequest } from '../middleware/auth';
import paymentService from '../services/payment.service';
import * as accountingService from '../services/accounting.service';
import { decryptPII } from '../utils/crypto.util';

const AMOUNT_TOLERANCE = 0.01;

const amountsMatch = (a: number, b: number): boolean =>
  Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= AMOUNT_TOLERANCE;

const currenciesMatch = (a?: string | null, b?: string | null): boolean =>
  !!a && !!b && a.trim().toUpperCase() === b.trim().toUpperCase();

export const createPaymentLink = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { invoiceId, amount, description } = req.body;

    if (!invoiceId || !amount) {
      return res.status(400).json({ error: 'Invoice ID and amount are required' });
    }

    // Get invoice
    const invoice = await prisma.invoice.findFirst({
      where: { id: invoiceId, companyId: req.user!.companyId },
      include: { client: true },
    });

    if (!invoice) {
      return res.status(404).json({ error: 'Invoice not found' });
    }

    // Load company settings to get payment credentials
    const company = await prisma.company.findUnique({
      where: { id: req.user!.companyId },
      select: { paymentConfig: true },
    });

    const paymentConfig = (company?.paymentConfig as any) || {};
    const preferredGateway = paymentConfig.preferredGateway || 'razorpay';

    // Cashfree INR-only: non-INR invoice par silent ₹ charge na ho
    if (preferredGateway === 'cashfree' && String(invoice.currency || '').toUpperCase() !== 'INR') {
      return res.status(400).json({ error: 'Cashfree supports INR invoices only' });
    }

    // Enforce partial payment setting: if disabled, always use full balance
    const balance = Number(invoice.total) - Number(invoice.paidAmount);
    const requestedAmount = Number(amount || invoice.total);
    const finalAmount = paymentConfig.allowPartialPayments === false ? balance : requestedAmount;

    // Overpay / non-positive guard (0.01 tolerance)
    if (!Number.isFinite(finalAmount) || finalAmount <= 0 || finalAmount > balance + AMOUNT_TOLERANCE) {
      return res.status(400).json({ error: 'Payment amount exceeds invoice balance' });
    }

    let paymentLinkData: { id: string; short_url: string; amount: number };
    let gatewayMethod = preferredGateway;

    if (preferredGateway === 'cashfree') {
      const returnUrl = `${process.env.FRONTEND_URL || 'http://localhost:3000'}/payment/callback?gateway=cashfree`;
      const cfOrder = await paymentService.createCashfreeOrder(
        finalAmount,
        invoice.clientId || 'guest',
        invoice.client.phone || '9999999999',
        invoice.client.email || 'customer@acme.com',
        returnUrl,
        paymentConfig
      );

      const isProd = process.env.NODE_ENV === 'production';
      const checkoutUrl = isProd
        ? `https://api.cashfree.com/pg/view/checkout?session_id=${cfOrder.payment_session_id}`
        : `https://sandbox.cashfree.com/pg/view/checkout?session_id=${cfOrder.payment_session_id}`;

      paymentLinkData = {
        id: cfOrder.order_id ?? '',
        short_url: checkoutUrl,
        amount: finalAmount,
      };
    } else if (preferredGateway === 'paypal') {
      const paypalOrder = await paymentService.createPaypalOrder(
        finalAmount,
        invoice.currency || 'USD',
        paymentConfig
      );

      const approveLink = paypalOrder.links.find((l: any) => l.rel === 'approve')?.href;
      if (!approveLink) {
        throw new Error('PayPal approval link missing');
      }

      paymentLinkData = {
        id: paypalOrder.id,
        short_url: approveLink,
        amount: finalAmount,
      };
    } else {
      // Default to Razorpay
      const rzpLink = await paymentService.createPaymentLink(
        {
          amount: finalAmount,
          currency: 'INR',
          description: description || `Payment for Invoice ${invoice.invoiceNumber}`,
          customer: {
            name: invoice.client.name,
            email: invoice.client.email || '',
            contact: invoice.client.phone || '',
          },
          notes: {
            invoiceId: invoice.id,
            invoiceNumber: invoice.invoiceNumber,
          },
          callback_url: `${process.env.FRONTEND_URL || 'http://localhost:3000'}/payment/callback?gateway=razorpay`,
        },
        paymentConfig
      );

      paymentLinkData = {
        id: rzpLink.id,
        short_url: rzpLink.short_url,
        amount: Number(rzpLink.amount) / 100,
      };
      gatewayMethod = 'razorpay';
    }

    // Save payment record
    const payment = await prisma.payment.create({
      data: {
        invoiceId: invoice.id,
        amount: finalAmount,
        paymentDate: new Date(),
        paymentMethod: gatewayMethod,
        gateway: gatewayMethod,
        gatewayOrderId: paymentLinkData.id,
        status: 'pending',
      },
    });

    res.json({
      message: 'Payment link created successfully',
      paymentLink: paymentLinkData,
      payment,
    });
  } catch (error: any) {
    console.error('Create payment link error:', error);
    res.status(500).json({ error: 'Failed to create payment link', details: error.message });
  }
};

export const handlePaymentWebhook = async (req: Request, res: Response) => {
  try {
    // Raw body (server.ts verify callback se sirf webhook routes par capture hota hai).
    // HMAC exact raw bytes par hota hai, JSON.stringify(req.body) par nahi.
    const rawBody: Buffer | undefined = (req as any).rawBody;
    const rawBodyText = rawBody ? rawBody.toString('utf8') : '';
    const razorpaySignature = req.headers['x-razorpay-signature'] as string;
    const cfSignature = req.headers['x-webhook-signature'] as string;
    const cfTimestamp = req.headers['x-webhook-timestamp'] as string;

    let matchedPaymentId: string | null = null;
    let matchedTransactionId: string | null = null;
    let amountPaid = 0;
    let isVerified = false;
    let signatureValid = false;

    if (cfSignature && cfTimestamp) {
      // Cashfree Webhook
      const orderId = req.body.data?.order?.order_id;
      if (orderId && rawBody) {
        const paymentRecord = await prisma.payment.findFirst({
          where: { gatewayOrderId: orderId },
          include: { invoice: true },
        });

        if (paymentRecord && paymentRecord.invoice) {
          const company = await prisma.company.findUnique({
            where: { id: paymentRecord.invoice.companyId },
            select: { paymentConfig: true },
          });

          const paymentConfig = (company?.paymentConfig as any) || {};
          signatureValid = paymentService.verifyCashfreeSignature(
            cfTimestamp,
            rawBodyText,
            cfSignature,
            paymentConfig
          );

          if (signatureValid && req.body.event === 'ORDER_PAID') {
            const gatewayAmount = Number(req.body.data?.payment?.payment_amount);
            const gatewayCurrency = req.body.data?.payment?.payment_currency || req.body.data?.order?.order_currency;

            if (
              amountsMatch(gatewayAmount, Number(paymentRecord.amount)) &&
              currenciesMatch(gatewayCurrency, paymentRecord.invoice.currency)
            ) {
              isVerified = true;
              matchedPaymentId = paymentRecord.id;
              matchedTransactionId = req.body.data?.payment?.cf_payment_id || orderId;
              amountPaid = gatewayAmount;
            } else {
              console.warn(
                `[payment webhook] amount/currency mismatch for payment ${paymentRecord.id}: ` +
                `gateway=${gatewayAmount} ${gatewayCurrency}, expected=${paymentRecord.amount} ${paymentRecord.invoice.currency}`
              );
            }
          }
        }
      }
    } else if (razorpaySignature) {
      // Razorpay Webhook (raw body par HMAC, fail-closed).
      // PM-5b: signature tenant ke apne paymentConfig.razorpayKeySecret se verify
      // hoti hai (env secret se nahi). Payment record pehle lookup hota hai taaki
      // invoice -> company -> secret resolve ho sake.
      const rzpPayment = req.body?.payload?.payment?.entity;
      const paymentRecord = rzpPayment?.order_id
        ? await prisma.payment.findFirst({
            where: { gatewayOrderId: rzpPayment.order_id },
            include: { invoice: true },
          })
        : null;

      let tenantSecret: string | undefined;
      if (paymentRecord?.invoice) {
        const company = await prisma.company.findUnique({
          where: { id: paymentRecord.invoice.companyId },
          select: { paymentConfig: true },
        });
        const rawSecret = (company?.paymentConfig as any)?.razorpayKeySecret;
        if (rawSecret) {
          try {
            tenantSecret = (decryptPII(rawSecret) as string) || undefined;
          } catch {
            console.warn('[payment webhook] Razorpay tenant secret decrypt failed; rejecting webhook');
            tenantSecret = undefined;
          }
        }
      }

      if (!tenantSecret) {
        // Env fallback jaanbujh kar nahi: tenant secret ke bina webhook reject.
        console.warn('[payment webhook] No Razorpay tenant secret configured for the invoice company; rejecting webhook');
      } else {
        signatureValid = !!rawBody && paymentService.verifyRazorpayWebhookSignature(
          rawBodyText,
          razorpaySignature,
          { razorpayKeySecret: tenantSecret }
        );
      }

      if (signatureValid && req.body.event === 'payment.captured' && paymentRecord && paymentRecord.invoice) {
        const gatewayAmount = Number(rzpPayment.amount) / 100; // paise -> INR
        const gatewayCurrency = rzpPayment.currency;

        if (
          amountsMatch(gatewayAmount, Number(paymentRecord.amount)) &&
          currenciesMatch(gatewayCurrency, paymentRecord.invoice.currency)
        ) {
          isVerified = true;
          matchedPaymentId = paymentRecord.id;
          matchedTransactionId = rzpPayment.id;
          amountPaid = gatewayAmount;
        } else {
          console.warn(
            `[payment webhook] amount/currency mismatch for payment ${paymentRecord.id}: ` +
            `gateway=${gatewayAmount} ${gatewayCurrency}, expected=${paymentRecord.amount} ${paymentRecord.invoice.currency}`
          );
        }
      }
    }

    // Fail-closed: signature verify nahi hua (ya raw body/secret missing) => koi state change nahi
    if (!signatureValid) {
      return res.status(400).json({ received: true, error: 'Invalid webhook signature' });
    }

    if (isVerified && matchedPaymentId) {
      // Find payment record
      const paymentRecord = await prisma.payment.findUnique({
        where: { id: matchedPaymentId },
        include: { invoice: true },
      });

      if (paymentRecord && paymentRecord.status !== 'success') {
        // Update payment status
        await prisma.payment.update({
          where: { id: paymentRecord.id },
          data: {
            status: 'success',
            transactionId: matchedTransactionId,
          },
        });

        // Post to Ledger
        try {
          await accountingService.postPaymentToLedger(paymentRecord.id);
        } catch (postError) {
          console.error('Failed to post webhook payment to ledger:', postError);
        }

        // Update invoice
        if (paymentRecord.invoice) {
          // Skip status update for cancelled invoices
          if (paymentRecord.invoice.status !== 'cancelled') {
            const newPaidAmount = Number(paymentRecord.invoice.paidAmount) + amountPaid;
            const status = newPaidAmount >= Number(paymentRecord.invoice.total) ? 'paid' : 'partial';

            await prisma.invoice.update({
              where: { id: paymentRecord.invoiceId! },
              data: {
                paidAmount: newPaidAmount,
                status,
              },
            });
          }
        }
      }
    }

    res.json({ received: true });
  } catch (error: any) {
    console.error('Webhook error:', error);
    res.status(500).json({ error: 'Webhook processing failed', details: error.message });
  }
};

export const verifyPayment = async (req: AuthRequest, res: Response) => {
  try {
    const { gateway, paymentId, orderId, signature } = req.body;

    const company = await prisma.company.findUnique({
      where: { id: req.user!.companyId },
      select: { paymentConfig: true },
    });
    const paymentConfig = (company?.paymentConfig as any) || {};
    const selectedGateway = gateway || paymentConfig.preferredGateway || 'razorpay';

    let isSuccess = false;
    let gatewayTxnId = paymentId;
    let localGatewayOrderId = orderId;
    let details: any = null;

    if (selectedGateway === 'cashfree') {
      if (!orderId) {
        return res.status(400).json({ error: 'Cashfree order ID is required' });
      }
      const cf = paymentService.getCashfreeClient(paymentConfig);
      const resCf = await (cf as any).PGFetchOrder(orderId);
      details = resCf.data;
      isSuccess = details.order_status === 'PAID';
      localGatewayOrderId = orderId;
      gatewayTxnId = orderId;
    } else if (selectedGateway === 'paypal') {
      if (!orderId) {
        return res.status(400).json({ error: 'PayPal order ID is required' });
      }
      const captureResult = await paymentService.capturePaypalOrder(orderId, paymentConfig);
      details = captureResult;
      isSuccess = details.status === 'COMPLETED';
      localGatewayOrderId = orderId;
      gatewayTxnId = details.purchase_units?.[0]?.payments?.captures?.[0]?.id || orderId;
    } else {
      // Default to Razorpay
      if (!paymentId || !orderId || !signature) {
        return res.status(400).json({ error: 'Razorpay parameters missing' });
      }
      isSuccess = paymentService.verifyPaymentSignature(orderId, paymentId, signature, paymentConfig);
      if (isSuccess) {
        details = await paymentService.getPaymentDetails('razorpay', paymentId, paymentConfig);
      }
    }

    if (!isSuccess) {
      return res.status(400).json({ error: 'Payment verification failed' });
    }

    // Find local payment record — invoice company se scoped (cross-tenant order/txn reject)
    const payment = await prisma.payment.findFirst({
      where: {
        OR: [
          { gatewayOrderId: localGatewayOrderId },
          { transactionId: gatewayTxnId },
        ],
        invoice: { companyId: req.user!.companyId },
      },
      include: { invoice: true },
    });

    if (!payment) {
      // Invoice-less payment ownership prove nahi kar sakta; use alag se report karo
      const invoiceLessPayment = await prisma.payment.findFirst({
        where: {
          OR: [
            { gatewayOrderId: localGatewayOrderId },
            { transactionId: gatewayTxnId },
          ],
          invoiceId: null,
        },
        select: { id: true },
      });
      if (invoiceLessPayment) {
        return res.status(400).json({ error: 'Payment is not linked to an invoice' });
      }
      return res.status(404).json({ error: 'Payment not found' });
    }

    // Gateway ke confirmed amount/currency ko local payment/invoice se compare karo
    let gatewayAmount: number | null = null;
    let gatewayCurrency: string | null = null;
    if (selectedGateway === 'cashfree') {
      gatewayAmount = Number(details?.order_amount);
      gatewayCurrency = details?.order_currency || null;
    } else if (selectedGateway === 'paypal') {
      const unit = details?.purchase_units?.[0]?.amount;
      gatewayAmount = unit ? Number(unit.value) : null;
      gatewayCurrency = unit?.currency_code || null;
    } else {
      // Razorpay details.amount paise me hota hai
      gatewayAmount = details?.amount !== undefined ? Number(details.amount) / 100 : null;
      gatewayCurrency = details?.currency || null;
    }

    if (
      gatewayAmount === null ||
      !amountsMatch(gatewayAmount, Number(payment.amount)) ||
      !currenciesMatch(gatewayCurrency, payment.invoice?.currency)
    ) {
      return res.status(400).json({ error: 'Payment amount/currency mismatch' });
    }

    if (payment.status !== 'success') {
      // Update payment status
      await prisma.payment.update({
        where: { id: payment.id },
        data: {
          status: 'success',
          transactionId: gatewayTxnId,
        },
      });

      // Post to Ledger
      try {
        await accountingService.postPaymentToLedger(payment.id);
      } catch (postError) {
        console.error('Failed to post verified payment to ledger:', postError);
      }

      // Update invoice
      if (payment.invoice) {
        // Skip status update for cancelled invoices
        if (payment.invoice.status !== 'cancelled') {
          const newPaidAmount = Number(payment.invoice.paidAmount) + Number(payment.amount);
          const status = newPaidAmount >= Number(payment.invoice.total) ? 'paid' : 'partial';

          await prisma.invoice.update({
            where: { id: payment.invoiceId! },
            data: {
              paidAmount: newPaidAmount,
              status,
            },
          });
        }
      }
    }

    res.json({
      message: 'Payment verified successfully',
      status: 'success',
      transactionId: gatewayTxnId,
      details,
    });
  } catch (error: any) {
    console.error('Verify payment error:', error);
    res.status(500).json({ error: 'Failed to verify payment', details: error.message });
  }
};

export const getPayments = async (req: AuthRequest, res: Response) => {
  try {
    const userId = req.userId;
    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    const { invoiceId, status, page = 1, limit = 10 } = req.query;

    const where: any = {
      invoice: { companyId: req.user!.companyId }
    };

    if (invoiceId) {
      where.invoiceId = invoiceId;
    }

    if (status) {
      where.status = status;
    }

    const [payments, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        include: {
          invoice: {
            include: {
              client: true,
            },
          },
        },
        orderBy: {
          createdAt: 'desc',
        },
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
      }),
      prisma.payment.count({ where }),
    ]);

    res.json({
      payments,
      pagination: {
        page: Number(page),
        limit: Number(limit),
        total,
        totalPages: Math.ceil(total / Number(limit)),
      },
    });
  } catch (error: any) {
    console.error('Get payments error:', error);
    res.status(500).json({ error: 'Failed to get payments', details: error.message });
  }
};

export const deletePayment = async (req: AuthRequest, res: Response) => {
  try {
    const { id } = req.params;
    const userId = req.userId;

    if (!userId) {
      return res.status(401).json({ error: 'Unauthorized' });
    }

    // Find payment first to check permissions and get amount
    const payment = await prisma.payment.findFirst({
      where: { id, invoice: { companyId: req.user!.companyId } },
      include: { invoice: true }
    });

    // Defense in depth: ownership bina delete nahi
    if (!payment || !payment.invoice || payment.invoice.companyId !== req.user!.companyId) {
      return res.status(404).json({ error: 'Payment not found' });
    }

    // Transaction to delete payment and update invoice
    await prisma.$transaction(async (tx) => {
      // 1. Update Invoice Paid Amount and Status
      if (payment.invoiceId) {
        const invoice = await tx.invoice.findUnique({
          where: { id: payment.invoiceId }
        });

        if (invoice) {
          const newPaidAmount = Math.max(0, Number(invoice.paidAmount) - Number(payment.amount));
          let newStatus = invoice.status;

          // Preserve cancelled status — never revert a cancelled invoice
          if (invoice.status !== 'cancelled') {
            if (newPaidAmount === 0) {
              newStatus = 'sent'; // Revert to sent if no payment left
            } else if (newPaidAmount < Number(invoice.total)) {
              newStatus = 'partial';
            }
          }

          await tx.invoice.update({
            where: { id: payment.invoiceId },
            data: {
              paidAmount: newPaidAmount,
              status: newStatus
            }
          });
        }
      }
      // 2. Delete Payment
      await tx.payment.delete({
        where: { id }
      });

      // 3. Delete Ledger Postings inside transaction for consistency
      await accountingService.deleteLedgerPostings(accountingService.paymentLedgerReference(id), payment.invoice?.companyId, tx);

      // 4. Log Activity
      await tx.auditLog.create({
        data: {
          companyId: payment.invoice?.companyId || '',
          action: 'DELETE',
          module: 'PAYMENT',
          entityType: 'Payment',
          entityId: id,
          details: `Deleted payment of ${payment.amount} for Invoice ${payment.invoice?.invoiceNumber}`,
          userId: userId
        }
      });
    });

    res.json({ message: 'Payment deleted successfully' });
  } catch (error: any) {
    console.error('Error deleting payment:', error);
    res.status(500).json({ error: 'Failed to delete payment' });
  }
};

