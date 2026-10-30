import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@/generated/prisma/client";
import { resolveDatabaseUrl } from "@/lib/config";

export function createDatabaseClient(url = process.env.DATABASE_URL) {
  const databaseUrl = resolveDatabaseUrl(url);
  mkdirSync(dirname(databaseUrl.slice(5)), { recursive: true, mode: 0o700 });
  return new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: databaseUrl, timeout: 1000 }),
  });
}

const globalDatabase = globalThis as typeof globalThis & { mailboxDb?: PrismaClient };

export function getDatabase() {
  return globalDatabase.mailboxDb ??= createDatabaseClient();
}
