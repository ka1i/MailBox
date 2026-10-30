import assert from "node:assert/strict";
import { resolve } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import { resolveDatabaseUrl } from "../src/lib/config";

test("database paths resolve from the project root", () => {
  assert.equal(resolveDatabaseUrl(), `file:${resolve("data/mailbox.db")}`);
  assert.equal(resolveDatabaseUrl("file:./data/example.db"), `file:${resolve("data/example.db")}`);
  const absolutePath = resolve("data/mailbox with spaces.db");
  assert.equal(resolveDatabaseUrl(`file:${absolutePath}`), `file:${absolutePath}`);
  assert.equal(resolveDatabaseUrl(pathToFileURL(absolutePath).href), `file:${absolutePath}`);
});

test("invalid database URLs fail before opening a database", () => {
  for (const value of ["", "postgresql://localhost/mailbox", "file:", "file:./mailbox.db?mode=memory", "file:./mailbox.db#fragment"]) {
    assert.throws(() => resolveDatabaseUrl(value));
  }
});

for (const character of ["?", "#"]) {
  test(`file URLs containing encoded ${character} are rejected`, () => {
    const url = pathToFileURL(resolve(`data/mail${character}box.db`)).href;
    assert.throws(() => resolveDatabaseUrl(url), /DATABASE_URL/);
  });
}
