const { PrismaClient, Prisma } = require('@prisma/client');
const prisma = new PrismaClient();
const accountingService = require('/app/dist/src/services/accounting.service');

async function main() {
  const companyId = 'b81a0e3f-9301-43f7-a633-6db7e5fa54b0';
  const inv15Id = '4a595f49-0684-4ae4-9a4b-340999b031af';
  const payment15Id = '352ad091-cdb2-45a9-82d5-3d6500fe847f';

  console.log('=== Step 1: Adjust CGST by 1 paisa (381.36 -> 381.35) on Video/Reels item ===');
  await prisma.invoiceItemTax.update({
    where: { id: 'b7e1d48d-a1be-4c76-b397-eb2dd7ae5c79' },
    data: { amount: new Prisma.Decimal('381.35') }
  });

  // Verify tax totals
  const itemTaxes = await prisma.invoiceItemTax.findMany({
    where: { invoiceItem: { invoiceId: inv15Id } }
  });
  
  let cgstTotal = 0;
  let sgstTotal = 0;
  itemTaxes.forEach(t => {
    if (t.name === 'CGST') cgstTotal += Number(t.amount);
    if (t.name === 'SGST') sgstTotal += Number(t.amount);
  });

  console.log(`Updated Tax breakdown: CGST = ₹${cgstTotal.toFixed(2)}, SGST = ₹${sgstTotal.toFixed(2)}, Sum = ₹${(cgstTotal + sgstTotal).toFixed(2)}`);

  console.log('=== Step 2: Repost Invoice and Payment to Ledger ===');
  await accountingService.postInvoiceToLedger(inv15Id, companyId);
  await accountingService.postPaymentToLedger(payment15Id, companyId);

  console.log('=== Step 3: Reconcile Entire Company Ledger ===');
  const reconResult = await accountingService.reconcileCompanyLedger(companyId);
  console.log('Reconciliation result:', reconResult);

  console.log('=== Step 4: Verify GST Summary ===');
  const gst = await accountingService.getGstSummary(companyId, new Date('2026-01-01'), new Date('2026-12-31'));
  console.log('GST Summary:', JSON.stringify(gst.summary));

  console.log('=== Step 5: Verify Journal Entries ===');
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

  console.log('All steps completed successfully!');
}

main().catch(err => {
  console.error('Error:', err);
  process.exit(1);
}).finally(() => prisma.$disconnect());
