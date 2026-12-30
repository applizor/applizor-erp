const { PrismaClient, Prisma } = require('@prisma/client');
const prisma = new PrismaClient();
const accountingService = require('/app/dist/src/services/accounting.service');

async function main() {
  const companyId = 'b81a0e3f-9301-43f7-a633-6db7e5fa54b0';
  const inv20Id = '9cec8fcd-fc67-45fe-b575-ea3ee4b3e826';
  const inv15Id = '4a595f49-0684-4ae4-9a4b-340999b031af';
  const payment15Id = '352ad091-cdb2-45a9-82d5-3d6500fe847f';

  console.log('=== Step 1: Ensure account 2200 is named "Output CGST" ===');
  await prisma.ledgerAccount.updateMany({
    where: { companyId, code: '2200' },
    data: { name: 'Output CGST' }
  });

  console.log('=== Step 2: Delete INV-2026-00020 and free sequence ===');
  // Clean up any ledger postings if any exist for reference INV-2026-00020
  await accountingService.deleteLedgerPostings('INV-2026-00020');
  
  // Find payment for inv 20
  const payments20 = await prisma.payment.findMany({ where: { invoiceId: inv20Id } });
  for (const p of payments20) {
    const payRef = `PAY-${p.id.slice(-6).toUpperCase()}`;
    await accountingService.deleteLedgerPostings(payRef);
    await prisma.payment.delete({ where: { id: p.id } });
  }

  // Delete invoice activities
  await prisma.invoiceActivity.deleteMany({ where: { invoiceId: inv20Id } });

  // Delete invoice item taxes & items
  const items20 = await prisma.invoiceItem.findMany({ where: { invoiceId: inv20Id } });
  for (const it of items20) {
    await prisma.invoiceItemTax.deleteMany({ where: { invoiceItemId: it.id } });
  }
  await prisma.invoiceItem.deleteMany({ where: { invoiceId: inv20Id } });

  // Delete Invoice 20 itself
  await prisma.invoice.delete({ where: { id: inv20Id } });
  console.log('Deleted invoice INV-2026-00020');

  // Update InvoiceSequence to lastSeq = 19
  await prisma.invoiceSequence.updateMany({
    where: { companyId, prefix: 'INV', year: 2026 },
    data: { lastSeq: 19 }
  });
  console.log('Reset invoice sequence to 19');

  console.log('=== Step 3: Update INV-2026-00015 to active paid and set amounts ===');
  // Update items of invoice 15
  // Clear old items and taxes of invoice 15
  const items15 = await prisma.invoiceItem.findMany({ where: { invoiceId: inv15Id } });
  for (const it of items15) {
    await prisma.invoiceItemTax.deleteMany({ where: { invoiceItemId: it.id } });
  }
  await prisma.invoiceItem.deleteMany({ where: { invoiceId: inv15Id } });

  // Create new items for invoice 15 matching the desired values
  // Item 1: Premium Homepage + UI Redesign
  const item1 = await prisma.invoiceItem.create({
    data: {
      invoiceId: inv15Id,
      description: 'Premium Homepage + UI Redesign',
      quantity: new Prisma.Decimal('1.00'),
      rate: new Prisma.Decimal('5932.20'),
      amount: new Prisma.Decimal('5932.20'),
      unit: 'srv',
      hsnSacCode: '998314',
      taxRate: new Prisma.Decimal('0.00'),
      discount: new Prisma.Decimal('0.00')
    }
  });
  await prisma.invoiceItemTax.createMany({
    data: [
      {
        invoiceItemId: item1.id,
        taxRateId: '9a1cac78-46f8-41e7-9a20-3e485a5cf936',
        name: 'SGST',
        percentage: new Prisma.Decimal('9.00'),
        amount: new Prisma.Decimal('533.90')
      },
      {
        invoiceItemId: item1.id,
        taxRateId: 'd47272c5-ce01-4a24-885a-09742d2f44ac',
        name: 'CGST',
        percentage: new Prisma.Decimal('9.00'),
        amount: new Prisma.Decimal('533.90')
      }
    ]
  });

  // Item 2: Security Fixes
  const item2 = await prisma.invoiceItem.create({
    data: {
      invoiceId: inv15Id,
      description: 'Security Fixes',
      quantity: new Prisma.Decimal('1.00'),
      rate: new Prisma.Decimal('6779.66'),
      amount: new Prisma.Decimal('6779.66'),
      unit: 'srv',
      hsnSacCode: '998314',
      taxRate: new Prisma.Decimal('0.00'),
      discount: new Prisma.Decimal('0.00')
    }
  });
  await prisma.invoiceItemTax.createMany({
    data: [
      {
        invoiceItemId: item2.id,
        taxRateId: '9a1cac78-46f8-41e7-9a20-3e485a5cf936',
        name: 'SGST',
        percentage: new Prisma.Decimal('9.00'),
        amount: new Prisma.Decimal('610.17')
      },
      {
        invoiceItemId: item2.id,
        taxRateId: 'd47272c5-ce01-4a24-885a-09742d2f44ac',
        name: 'CGST',
        percentage: new Prisma.Decimal('9.00'),
        amount: new Prisma.Decimal('610.17')
      }
    ]
  });

  // Item 3: Video/Reels Upload Module
  const item3 = await prisma.invoiceItem.create({
    data: {
      invoiceId: inv15Id,
      description: 'Video/Reels Upload Module',
      quantity: new Prisma.Decimal('1.00'),
      rate: new Prisma.Decimal('4237.29'),
      amount: new Prisma.Decimal('4237.29'),
      unit: 'srv',
      hsnSacCode: '998314',
      taxRate: new Prisma.Decimal('0.00'),
      discount: new Prisma.Decimal('0.00')
    }
  });
  await prisma.invoiceItemTax.createMany({
    data: [
      {
        invoiceItemId: item3.id,
        taxRateId: '9a1cac78-46f8-41e7-9a20-3e485a5cf936',
        name: 'SGST',
        percentage: new Prisma.Decimal('9.00'),
        amount: new Prisma.Decimal('381.36')
      },
      {
        invoiceItemId: item3.id,
        taxRateId: 'd47272c5-ce01-4a24-885a-09742d2f44ac',
        name: 'CGST',
        percentage: new Prisma.Decimal('9.00'),
        amount: new Prisma.Decimal('381.36')
      }
    ]
  });

  // Update Invoice 15 header
  await prisma.invoice.update({
    where: { id: inv15Id },
    data: {
      subtotal: new Prisma.Decimal('16949.15'),
      tax: new Prisma.Decimal('3050.85'),
      discount: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('20000.00'),
      paidAmount: new Prisma.Decimal('20000.00'),
      status: 'paid',
      cancelledAt: null,
      cancelledReason: null
    }
  });
  console.log('Updated invoice INV-2026-00015 to paid with updated items and amounts');

  console.log('=== Step 4: Post Invoice & Payment to Accounting Ledger ===');
  // First clear any old postings for 15
  await accountingService.deleteLedgerPostings('INV-2026-00015');
  const pay15Ref = `PAY-${payment15Id.slice(-6).toUpperCase()}`;
  await accountingService.deleteLedgerPostings(pay15Ref);

  // Post invoice
  const invEntry = await accountingService.postInvoiceToLedger(inv15Id, companyId);
  console.log('Posted INV-2026-00015 to ledger:', invEntry ? invEntry.reference : 'none');

  // Post payment
  const payEntry = await accountingService.postPaymentToLedger(payment15Id, companyId);
  console.log('Posted payment to ledger:', payEntry ? payEntry.reference : 'none');

  console.log('=== Step 5: Reconcile Entire Company Ledger ===');
  const reconResult = await accountingService.reconcileCompanyLedger(companyId);
  console.log('Reconciliation result:', reconResult);

  console.log('=== Step 6: Verify Trial Balance, Balance Sheet, GST Summary ===');
  const tb = await accountingService.getTrialBalance(companyId, new Date('2026-01-01'), new Date('2026-12-31'));
  console.log('Trial Balance totalDebit:', tb.totalDebit, 'totalCredit:', tb.totalCredit);

  const gst = await accountingService.getGstSummary(companyId, new Date('2026-01-01'), new Date('2026-12-31'));
  console.log('GST Summary:', JSON.stringify(gst.summary));

  console.log('All steps completed successfully!');
}

main().catch(err => {
  console.error('Error executing script:', err);
  process.exit(1);
}).finally(() => prisma.$disconnect());
