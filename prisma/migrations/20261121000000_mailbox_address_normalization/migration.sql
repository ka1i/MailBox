-- Unicode address normalization runs in the shared application migration step.
-- Keeping legacy rows pending makes direct Prisma deployment non-destructive.
ALTER TABLE "Mailbox" ADD COLUMN "addressNormalizationVersion" INTEGER NOT NULL DEFAULT 0;

CREATE INDEX "Mailbox_addressNormalizationVersion_userId_idx" ON "Mailbox"("addressNormalizationVersion", "userId");
