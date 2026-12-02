-- Pending confidential-client callbacks are ephemeral and cannot become device grants.
DROP TABLE "MicrosoftAuthorization";
CREATE TABLE "MicrosoftAuthorization" (
    "stateHash" TEXT NOT NULL PRIMARY KEY,
    "sessionHash" TEXT NOT NULL,
    "credentialVersion" INTEGER NOT NULL,
    "encryptedRequest" TEXT NOT NULL,
    "intervalSeconds" INTEGER NOT NULL CHECK ("intervalSeconds" >= 5),
    "nextPollAt" DATETIME NOT NULL,
    "leaseToken" TEXT,
    "leaseExpiresAt" DATETIME,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "MicrosoftAuthorization_lease_pair" CHECK (("leaseToken" IS NULL AND "leaseExpiresAt" IS NULL) OR ("leaseToken" IS NOT NULL AND "leaseExpiresAt" IS NOT NULL)),
    CONSTRAINT "MicrosoftAuthorization_sessionHash_fkey" FOREIGN KEY ("sessionHash") REFERENCES "Session" ("tokenHash") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "MicrosoftAuthorization_sessionHash_key" ON "MicrosoftAuthorization"("sessionHash");
CREATE INDEX "MicrosoftAuthorization_expiresAt_idx" ON "MicrosoftAuthorization"("expiresAt");
