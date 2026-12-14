-- AlterTable
-- Persist attachment S3 keys on the email outbox so sweep/retry can rebuild
-- the mail instead of sending it without attachments.
ALTER TABLE "email_logs" ADD COLUMN "attachments" JSONB;
