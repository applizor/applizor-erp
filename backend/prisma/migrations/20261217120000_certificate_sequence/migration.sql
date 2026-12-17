-- Batch R1 item 1: certificate numbering race fix.
-- Per-company/per-year sequence row, InvoiceSequence ki tarah atomic upsert increment se claim hoti hai.

-- CreateTable
CREATE TABLE "CertificateSequence" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "lastSeq" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "CertificateSequence_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "CertificateSequence_companyId_year_key" ON "CertificateSequence"("companyId", "year");

-- CreateIndex
CREATE INDEX "CertificateSequence_companyId_idx" ON "CertificateSequence"("companyId");

-- AddForeignKey
ALTER TABLE "CertificateSequence" ADD CONSTRAINT "CertificateSequence_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "Company"("id") ON DELETE CASCADE ON UPDATE CASCADE;
