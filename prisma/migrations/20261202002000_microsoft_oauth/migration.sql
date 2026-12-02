PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ImapConnection" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "mailboxId" TEXT NOT NULL,
    "host" TEXT NOT NULL,
    "login" TEXT NOT NULL,
    "encryptedCredential" TEXT,
    "authType" TEXT NOT NULL DEFAULT 'password',
    "configVersion" INTEGER NOT NULL DEFAULT 1,
    "lastSuccessAt" DATETIME,
    "lastErrorCode" TEXT,
    "leaseToken" TEXT,
    "leaseExpiresAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ImapConnection_mailboxId_fkey" FOREIGN KEY ("mailboxId") REFERENCES "Mailbox" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "ImapConnection_auth_type" CHECK ("authType" IN ('password', 'microsoft_oauth')),
    CONSTRAINT "ImapConnection_lease_pair" CHECK (("leaseToken" IS NULL) = ("leaseExpiresAt" IS NULL)),
    CONSTRAINT "ImapConnection_error_code" CHECK ("lastErrorCode" IS NULL OR "lastErrorCode" IN ('authentication', 'connection', 'tls', 'timeout', 'invalid_configuration', 'credential_unavailable', 'database', 'reauthorization_required', 'oauth_unavailable'))
);
INSERT INTO "new_ImapConnection" ("id", "mailboxId", "host", "login", "encryptedCredential", "configVersion", "lastSuccessAt", "lastErrorCode", "leaseToken", "leaseExpiresAt", "createdAt", "updatedAt") SELECT "id", "mailboxId", "host", "login", "encryptedCredential", "configVersion", "lastSuccessAt", "lastErrorCode", "leaseToken", "leaseExpiresAt", "createdAt", "updatedAt" FROM "ImapConnection";
DROP TABLE "ImapConnection";
ALTER TABLE "new_ImapConnection" RENAME TO "ImapConnection";
CREATE UNIQUE INDEX "ImapConnection_mailboxId_key" ON "ImapConnection"("mailboxId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
CREATE TABLE "MicrosoftAuthorization" (
 "stateHash" TEXT NOT NULL PRIMARY KEY,
 "sessionHash" TEXT NOT NULL,
 "credentialVersion" INTEGER NOT NULL,
 "encryptedRequest" TEXT NOT NULL,
 "expiresAt" DATETIME NOT NULL,
 CONSTRAINT "MicrosoftAuthorization_sessionHash_fkey" FOREIGN KEY ("sessionHash") REFERENCES "Session" ("tokenHash") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MicrosoftAuthorization_sessionHash_key" ON "MicrosoftAuthorization"("sessionHash");
CREATE INDEX "MicrosoftAuthorization_expiresAt_idx" ON "MicrosoftAuthorization"("expiresAt");
