import assert from "node:assert/strict";
import { test } from "node:test";
import { recoveryHash } from "../src/lib/auth/two-factor";
import { testDatabase } from "./helpers/database";

test("migration assigns each user's remaining recovery codes a batch without changing their hashes", async (t) => {
  const { db } = await testDatabase(t, async (legacy, migration) => {
    if (migration !== "20261121020000_canonical_session_and_mailbox_times") return;
    for (const userId of ["alice", "bob"]) {
      await legacy.user.create({ data: { id: userId, username: userId, usernameKey: userId, passwordHash: "unused" } });
      for (const code of ["first", "second"]) {
        await legacy.$executeRaw`INSERT INTO RecoveryCode (userId, codeHash) VALUES (${userId}, ${recoveryHash(userId, code)})`;
      }
    }
  });
  const rows = await db.$queryRaw<{ userId: string; batchId: string; codeHash: string }[]>`
    SELECT userId, batchId, codeHash FROM RecoveryCode ORDER BY userId
  `;
  assert.equal(rows.length, 4);
  assert.equal(new Set(rows.map((row) => row.batchId)).size, 2);
  for (const userId of ["alice", "bob"]) {
    const userRows = rows.filter((row) => row.userId === userId);
    assert.equal(new Set(userRows.map((row) => row.batchId)).size, 1);
    assert.deepEqual(userRows.map((row) => row.codeHash).sort(), ["first", "second"].map((code) => recoveryHash(userId, code)).sort());
  }
});
