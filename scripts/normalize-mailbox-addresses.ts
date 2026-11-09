import { loadEnvConfig } from "@next/env";
import { createDatabaseClient } from "../src/lib/db";
import { normalizeMailboxAddresses } from "../src/lib/mail/mailbox-addresses";

async function main() {
  loadEnvConfig(process.cwd(), process.env.NODE_ENV === "development");
  const db = createDatabaseClient();
  try {
    await normalizeMailboxAddresses(db);
    console.log("邮箱地址迁移完成，邮件和处理状态已保留。");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : "邮箱地址迁移失败");
  process.exitCode = 1;
});
