const { PrismaClient, Prisma } = require('@prisma/client');
const prisma = new PrismaClient();
const accountingService = require('/app/dist/src/services/accounting.service');

async function main() {
  const companyId = 'b81a0e3f-9301-43f7-a633-6db7e5fa54b0';
  const inv15Id = '4a595f49-0684-4ae4-9a4b-340999b031af';
  const payment15Id = '352ad091-cdb2-45a9-82d5-3d6500fe847f';

  console.log('=== Step 1: Update Item 3 to rate 4237.30 and SGST 381.35, CGST 381.35 ===');
  // Find Item 3 (Video/Reels)
  const item3 = await prisma.invoiceItem.findFirst({
    where: { invoiceId: inv15Id, description: 'Video/Reels Upload Module' }
  });

  if (item3) {
    await prisma.invoiceItem.update({
      where: { id: item3.id },
      data: {
        rate: new Prisma.Decimal('4237.30'),
        amount: new Prisma.Decimal('4237.30')
      }
    });

    // Update SGST and CGST on item 3 to 381.35 each
    await prisma.invoiceItemTax.updateMany({
      where: { invoiceItemId: item3.id },
      data: { amount: new Prisma.Decimal('381.35') }
    });
  }

  console.log('=== Step 2: Update Invoice 15 header ===');
  await prisma.invoice.update({
    where: { id: inv15Id },
    data: {
      subtotal: new Prisma.Decimal('16949.16'),
      tax: new Prisma.Decimal('3050.84'),
      discount: new Prisma.Decimal('0.00'),
      total: new Prisma.Decimal('20000.00'),
      paidAmount: new Prisma.Decimal('20000.00')
    }
  });

  console.log('=== Step 3: Repost Invoice and Payment to Accounting Ledger ===');
  await accountingService.postInvoiceToLedger(inv15Id, companyId);
  await accountingService.postPaymentToLedger(payment15Id, companyId);

  console.log('=== Step 4: Reconcile Entire Company Ledger ===');
  const recon = await accountingService.reconcileCompanyLedger(companyId);
  console.log('Reconciliation result:', recon);

  console.log('=== Step 5: Verify Tax Breakdown & Ledger ===');
  const inv = await prisma.invoice.findUnique({
    where: { id: inv15Id },
    include: { items: { include: { appliedTaxes: true } } }
  });
  console.log('Invoice Header:', {
    subtotal: inv.subtotal,
    tax: inv.tax,
    total: inv.total
  });

  let cgstTotal = 0;
  let sgstTotal = 0;
  inv.items.forEach(it => {
    it.appliedTaxes.forEach(t => {
      if (t.name === 'CGST') cgstTotal += Number(t.amount);
      if (t.name === 'SGST') sgstTotal += Number(t.amount);
    });
  });
  console.log(`Tax Breakdown: CGST = ₹${cgstTotal.toFixed(2)}, SGST = ₹${sgstTotal.toFixed(2)}, Total Tax = ₹${(cgstTotal + sgstTotal).toFixed(2)}`);

  const gst = await accountingService.getGstSummary(companyId, new Date('2026-01-01'), new Date('2026-12-31'));
  console.log('GST Summary:', JSON.stringify(gst.summary));

  const entries = await prisma.journalEntry.findMany({
    where: { reference: 'INV-2026-00015' },
    include: { lines: { include: { account: true } } }
  });
  for (const e of entries) {
    console.log(`Journal Entry ${e.reference}:`);
    for (const l of e.lines) {
      console.log(`  ${l.account.code} (${l.account.name}): Debit = ${l.debit}, Credit = ${l.credit}`);
    }
  }

  console.log('Done!');
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
}).finally(() => prisma.$disconnect());
