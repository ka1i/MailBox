import { loadEnvConfig } from "@next/env";
import { parseArgs } from "node:util";
import { createDatabaseClient } from "../src/lib/db";
async function main() {
  const { values } = parseArgs({
    options: { username: { type: "string" } },
    strict: true,
  });
  if (!values.username)
    throw new Error("用法：npm run auth:reset-2fa -- --username 用户名");
  loadEnvConfig(process.cwd(), process.env.NODE_ENV === "development");
  const db = createDatabaseClient();
  try {
    const user = await db.user.findUnique({
      where: { usernameKey: values.username.trim().toLowerCase() },
    });
    if (!user) throw new Error("未找到该用户，请检查用户名及 DATABASE_URL。");
    await db.$transaction(async (tx) => {
      await tx.user.update({
        where: { id: user.id },
        data: {
          twoFactorSecret: null,
          twoFactorCounter: -1,
          credentialVersion: { increment: 1 },
        },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.loginChallenge.deleteMany({ where: { userId: user.id } });
      await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
    });
    console.log(
      "两步验证已重置，所有会话和恢复码已失效。请使用用户名和密码重新登录。",
    );
  } finally {
    await db.$disconnect();
  }
}
main().catch((error: unknown) => {
  console.error(
    error instanceof Error && !error.name.startsWith("Prisma")
      ? error.message
      : "无法重置两步验证，请检查数据库配置。",
  );
  process.exitCode = 1;
});
