import assert from "node:assert/strict";
import { test } from "node:test";
import { AuthService } from "../src/lib/auth/service";
import { MailboxService } from "../src/lib/mail/service";
import { MailInputError } from "../src/lib/mail/types";
import { testDatabase } from "./helpers/database";

test("mailbox creation validates international local parts and DNS labels", async (t) => {
  const { db } = await testDatabase(t);
  const user = await new AuthService(db).setup("MailTest", "test password");
  const service = new MailboxService(db);

  for (const address of [
    "mailto:alice@example.com", "alice@example..com", "<alice@example.com>",
    "alice..smith@example.com", ".alice@example.com", "alice.@example.com",
    "alice@-example.com", "alice@example-.com", "alice@example.com/path",
    "alice@example.com#fragment", "alice@example.com%2fpath",
    "alice@example.com.", "alice@ex_ample.com", "alice@localhost", "alice@123", "alice@12.",
    `alice@${Array(40).fill("é").join(".")}.com`,
    `alice@${"x".repeat(64)}.org`, `${"é".repeat(33)}@example.com`,
  ]) {
    await assert.rejects(service.createMailbox(user.id, { address }), MailInputError, address);
  }
  assert.equal(await db.mailbox.count(), 0);

  for (const address of [
    "Élodie+工作@例子.中国", "o'hara.team@example-mail.org", "保罗📨@example.com",
    '"é:quipe"@example.org', `${"é".repeat(32)}@example.net`,
  ]) {
    assert.equal((await service.createMailbox(user.id, { address })).address, address.toLowerCase());
  }
});
