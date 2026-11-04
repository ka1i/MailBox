BEGIN TRANSACTION;

CREATE TABLE "new_TwoFactorEnrollment" (
    "sessionHash" TEXT NOT NULL PRIMARY KEY,
    "secret" TEXT NOT NULL,
    "expiresAt" DATETIME NOT NULL,
    CONSTRAINT "TwoFactorEnrollment_sessionHash_fkey" FOREIGN KEY ("sessionHash") REFERENCES "Session" ("tokenHash") ON DELETE CASCADE ON UPDATE CASCADE
);

-- SQLite DATETIME can hold UTC text or Unix milliseconds. Store live deadlines
-- in the adapter's UTC ISO format so indexed expiry comparisons use one ordering.
WITH candidates AS (
    SELECT enrollment."sessionHash", enrollment."secret",
           CASE typeof(enrollment."expiresAt")
               WHEN 'text' THEN julianday(enrollment."expiresAt")
               ELSE julianday(enrollment."expiresAt" / 1000.0, 'unixepoch')
           END AS enrollmentDeadline,
           CASE typeof(session."expiresAt")
               WHEN 'text' THEN julianday(session."expiresAt")
               ELSE julianday(session."expiresAt" / 1000.0, 'unixepoch')
           END AS sessionDeadline
    FROM "TwoFactorEnrollment" AS enrollment
    JOIN "Session" AS session ON session."tokenHash" = enrollment."sessionHash" AND session."userId" = enrollment."userId"
    JOIN "User" AS owner ON owner."id" = session."userId" AND owner."credentialVersion" = session."credentialVersion"
    WHERE owner."twoFactorSecret" IS NULL
)
INSERT INTO "new_TwoFactorEnrollment" ("sessionHash", "secret", "expiresAt")
SELECT "sessionHash", "secret", strftime('%Y-%m-%dT%H:%M:%f+00:00', enrollmentDeadline)
FROM candidates
WHERE sessionDeadline > julianday('now') AND enrollmentDeadline > julianday('now');

-- Confirmation and login housekeeping compare the owning session's deadline
-- with adapter timestamps as well. Keep its instant while normalizing older forms.
UPDATE "Session"
SET "expiresAt" = CASE typeof("expiresAt")
    WHEN 'text' THEN strftime('%Y-%m-%dT%H:%M:%f+00:00', "expiresAt")
    ELSE strftime('%Y-%m-%dT%H:%M:%f+00:00', "expiresAt" / 1000.0, 'unixepoch')
END
WHERE "tokenHash" IN (SELECT "sessionHash" FROM "new_TwoFactorEnrollment")
  AND "expiresAt" NOT GLOB '????-??-??T??:??:??.???+00:00';

DROP TABLE "TwoFactorEnrollment";
ALTER TABLE "new_TwoFactorEnrollment" RENAME TO "TwoFactorEnrollment";
CREATE INDEX "TwoFactorEnrollment_expiresAt_idx" ON "TwoFactorEnrollment"("expiresAt");

COMMIT;
