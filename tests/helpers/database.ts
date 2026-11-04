import { mkdtemp, readFile, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { TestContext } from "node:test";
import { createDatabaseClient } from "../../src/lib/db";
import type { PrismaClient } from "../../src/generated/prisma/client";

export async function testDatabase(
  t: TestContext,
  afterMigration?: (db: PrismaClient, name: string) => Promise<void>,
) {
  const directory = await mkdtemp(join(tmpdir(), "mailbox-test-"));
  const url = `file:${join(directory, "mailbox.db")}`;
  const db = createDatabaseClient(url);
  t.after(async () => {
    await db.$disconnect();
    await rm(directory, { recursive: true, force: true });
  });
  for (const migration of (await readdir("prisma/migrations", { withFileTypes: true }))
    .filter((entry) => entry.isDirectory()).sort((a, b) => a.name.localeCompare(b.name))) {
    const sql = await readFile(`prisma/migrations/${migration.name}/migration.sql`, "utf8");
    for (const statement of sql.split(";").map((part) => part.trim()).filter(Boolean)) {
      await db.$executeRawUnsafe(statement);
    }
    await afterMigration?.(db, migration.name);
  }
  return { db, url };
}
