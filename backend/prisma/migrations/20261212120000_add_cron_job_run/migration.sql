-- CreateTable
-- Run records for cron jobs (C-21 companion): one row per execution, closed
-- with success/failed, duration (startedAt/finishedAt), rows and error.
CREATE TABLE "cron_job_runs" (
    "id" TEXT NOT NULL,
    "jobKey" TEXT NOT NULL,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL,
    "rowsProcessed" INTEGER,
    "error" TEXT,

    CONSTRAINT "cron_job_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "cron_job_runs_jobKey_startedAt_idx" ON "cron_job_runs"("jobKey", "startedAt");
