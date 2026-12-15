-- PM-4: Milestone -> Invoice link (delivery se billing tak).
-- Nullable link; invoice delete hone par milestone link null ho jata hai.

-- AlterTable
ALTER TABLE "Milestone" ADD COLUMN "invoiceId" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Milestone_invoiceId_key" ON "Milestone"("invoiceId");

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE SET NULL ON UPDATE CASCADE;
