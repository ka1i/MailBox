-- CreateTable
CREATE TABLE "Folder" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mailboxId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    CONSTRAINT "Folder_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mailboxId" TEXT NOT NULL,
    "folderId" TEXT NOT NULL,
    "sourceKey" TEXT,
    "senderName" TEXT NOT NULL,
    "senderEmail" TEXT NOT NULL,
    "recipientName" TEXT NOT NULL,
    "recipientEmail" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "preview" TEXT NOT NULL,
    "body" JSONB NOT NULL,
    "links" JSONB,
    "attachments" JSONB,
    "receivedAt" DATETIME NOT NULL,
    "isRead" BOOLEAN NOT NULL DEFAULT false,
    "isStarred" BOOLEAN NOT NULL DEFAULT false,
    "restoreFolderKind" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Message_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Message_folderId_mailboxId_fkey" FOREIGN KEY ("folderId", "mailboxId") REFERENCES "Folder" ("id", "mailboxId") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LoginChallenge" (
    "tokenHash" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "credentialVersion" INTEGER NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "LoginChallenge_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "TwoFactorEnrollment" (
    "sessionHash" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "secret" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "TwoFactorEnrollment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RecoveryCode" (
    "codeHash" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Extend users without rebuilding the table or touching existing sessions/mailboxes.
ALTER TABLE "User" ADD COLUMN "twoFactorSecret" TEXT;
ALTER TABLE "User" ADD COLUMN "twoFactorCounter" INTEGER NOT NULL DEFAULT -1;

-- CreateIndex
CREATE UNIQUE INDEX "Folder_mailboxId_kind_key" ON "Folder"("mailboxId", "kind");

-- CreateIndex
CREATE UNIQUE INDEX "Folder_id_mailboxId_key" ON "Folder"("id", "mailboxId");

-- CreateIndex
CREATE INDEX "Message_mailboxId_folderId_receivedAt_id_idx" ON "Message"("mailboxId", "folderId", "receivedAt", "id");

-- CreateIndex
CREATE UNIQUE INDEX "Message_mailboxId_sourceKey_key" ON "Message"("mailboxId", "sourceKey");

-- CreateIndex
CREATE INDEX "LoginChallenge_userId_idx" ON "LoginChallenge"("userId");

-- CreateIndex
CREATE INDEX "LoginChallenge_expiresAt_idx" ON "LoginChallenge"("expiresAt");

-- CreateIndex
CREATE INDEX "TwoFactorEnrollment_userId_idx" ON "TwoFactorEnrollment"("userId");

-- CreateIndex
CREATE INDEX "RecoveryCode_userId_idx" ON "RecoveryCode"("userId");

-- Existing mailbox records receive the same folders as newly added mailboxes.
INSERT INTO "Folder" ("id", "mailboxId", "kind")
SELECT "Mailbox"."id" || '-' || "kinds"."kind", "Mailbox"."id", "kinds"."kind"
FROM "Mailbox" CROSS JOIN (
  SELECT 'inbox' AS "kind" UNION ALL SELECT 'sent' UNION ALL SELECT 'drafts'
  UNION ALL SELECT 'archive' UNION ALL SELECT 'spam' UNION ALL SELECT 'trash'
) AS "kinds";

