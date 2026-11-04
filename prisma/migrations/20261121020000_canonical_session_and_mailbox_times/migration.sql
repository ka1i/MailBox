BEGIN TRANSACTION;

-- Indexed expiry checks and mailbox ordering compare against the adapter's
-- millisecond UTC text. Upgrade even rows that passed the earlier migrations.
CREATE TEMP TABLE "canonical_times" AS
WITH legacy(kind, id, value) AS (
    SELECT 'session', "tokenHash", "expiresAt" FROM "Session"
    WHERE "expiresAt" NOT GLOB '????-??-??T??:??:??.???+00:00'
    UNION ALL
    SELECT 'mailbox', "id", "createdAt" FROM "Mailbox"
    WHERE "createdAt" NOT GLOB '????-??-??T??:??:??.???+00:00'
), milliseconds(kind, id, value) AS (
    SELECT kind, id, CASE
        -- JavaScript Date truncates extra fractional digits, whereas SQLite
        -- rounds them. Keep the offset when truncating a text timestamp.
        WHEN typeof(value) = 'text' AND value GLOB '*.[0-9][0-9][0-9][0-9]*' THEN
            substr(value, 1, instr(value, '.') + 3) ||
            ltrim(substr(value, instr(value, '.') + 4), '0123456789')
        ELSE value
    END FROM legacy
)
SELECT kind, id, CASE
    WHEN typeof(value) IN ('integer', 'real') THEN
        strftime('%Y-%m-%dT%H:%M:%f+00:00', CAST(value AS INTEGER) / 1000.0, 'unixepoch')
    WHEN value GLOB '????-??-??*' THEN
        strftime('%Y-%m-%dT%H:%M:%f+00:00', value)
END AS normalized
FROM milliseconds;

UPDATE "Session" SET "expiresAt" = times.normalized
FROM "canonical_times" AS times
WHERE times.kind = 'session' AND "Session"."tokenHash" = times.id AND times.normalized IS NOT NULL;

UPDATE "Mailbox" SET "createdAt" = times.normalized
FROM "canonical_times" AS times
WHERE times.kind = 'mailbox' AND "Mailbox"."id" = times.id AND times.normalized IS NOT NULL;

DROP TABLE "canonical_times";
COMMIT;
