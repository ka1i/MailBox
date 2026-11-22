CREATE TABLE "ImapConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mailboxId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "encryptedCredential" TEXT,
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "lastSuccessAt" DATETIME,
    "lastErrorCode" TEXT,
    "leaseToken" TEXT,
    "leaseExpiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ImapConnection_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImapConnection_lease_pair" CHECK (("leaseToken" IS NULL) = ("leaseExpiresAt" IS NULL)),
    CONSTRAINT "ImapConnection_error_code" CHECK ("lastErrorCode" IS NULL OR "lastErrorCode" IN ('authentication', 'connection', 'tls', 'timeout', 'invalid_configuration', 'credential_unavailable', 'database'))
);
CREATE UNIQUE INDEX "ImapConnection_mailboxId_key" ON "ImapConnection"("mailboxId");

CREATE TABLE "ImapFolderState" (
    "connectionId" TEXT NOT NULL,
    "folderPath" TEXT NOT NULL DEFAULT 'INBOX',
    "uidValidity" TEXT,
    "lastUid" BIGINT NOT NULL DEFAULT 0,
    "pendingUidValidity" TEXT,
    PRIMARY KEY ("connectionId", "folderPath"),
    CONSTRAINT "ImapFolderState_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ImapConnection" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImapFolderState_inbox" CHECK ("folderPath" = 'INBOX'),
    CONSTRAINT "ImapFolderState_uid_range" CHECK (typeof("lastUid") = 'integer' AND "lastUid" BETWEEN 0 AND 4294967295),
    CONSTRAINT "ImapFolderState_generation" CHECK ("uidValidity" IS NULL OR ("uidValidity" GLOB '[1-9]*' AND "uidValidity" NOT GLOB '*[^0-9]*' AND length("uidValidity") <= 10 AND CAST("uidValidity" AS INTEGER) <= 4294967295)),
    CONSTRAINT "ImapFolderState_pending_generation" CHECK ("pendingUidValidity" IS NULL OR ("pendingUidValidity" GLOB '[1-9]*' AND "pendingUidValidity" NOT GLOB '*[^0-9]*' AND length("pendingUidValidity") <= 10 AND CAST("pendingUidValidity" AS INTEGER) <= 4294967295))
);

CREATE TABLE "ImapImport" (
    "connectionId" TEXT NOT NULL,
    "folderPath" TEXT NOT NULL,
    "uidValidity" TEXT NOT NULL,
    "uid" BIGINT NOT NULL,
    "messageId" TEXT,
    "skipReason" TEXT,
    PRIMARY KEY ("connectionId", "folderPath", "uidValidity", "uid"),
    CONSTRAINT "ImapImport_connectionId_fkey" FOREIGN KEY ("connectionId") REFERENCES "ImapConnection" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImapImport_messageId_fkey" FOREIGN KEY ("messageId") REFERENCES "Message" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImapImport_inbox" CHECK ("folderPath" = 'INBOX'),
    CONSTRAINT "ImapImport_uid_range" CHECK (typeof("uid") = 'integer' AND "uid" BETWEEN 1 AND 4294967295),
    CONSTRAINT "ImapImport_generation" CHECK ("uidValidity" GLOB '[1-9]*' AND "uidValidity" NOT GLOB '*[^0-9]*' AND length("uidValidity") <= 10 AND CAST("uidValidity" AS INTEGER) <= 4294967295),
    CONSTRAINT "ImapImport_outcome" CHECK (("messageId" IS NULL) != ("skipReason" IS NULL)),
    CONSTRAINT "ImapImport_skip_reason" CHECK ("skipReason" IS NULL OR "skipReason" IN ('too_large', 'invalid_mime', 'vanished'))
);
CREATE UNIQUE INDEX "ImapImport_messageId_key" ON "ImapImport"("messageId");
