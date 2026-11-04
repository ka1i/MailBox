BEGIN TRANSACTION;

CREATE TABLE "new_RecoveryCode" (
    "codeHash" TEXT NOT NULL PRIMARY KEY,
    "userId" TEXT NOT NULL,
    "batchId" TEXT NOT NULL,
    CONSTRAINT "RecoveryCode_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- Only the latest issuance survives for each user, including partially used sets.
WITH batches AS MATERIALIZED (
    SELECT "userId", lower(hex(randomblob(16))) AS "batchId"
    FROM "RecoveryCode" GROUP BY "userId"
)
INSERT INTO "new_RecoveryCode" ("codeHash", "userId", "batchId")
SELECT codes."codeHash", codes."userId", batches."batchId"
FROM "RecoveryCode" AS codes JOIN batches ON batches."userId" = codes."userId";

DROP TABLE "RecoveryCode";
ALTER TABLE "new_RecoveryCode" RENAME TO "RecoveryCode";
CREATE INDEX "RecoveryCode_userId_idx" ON "RecoveryCode"("userId");

COMMIT;
