import { loadEnvConfig } from "@next/env";
import { emitKeypressEvents, type Key } from "node:readline";
import { parseArgs } from "node:util";
import { AuthService } from "../src/lib/auth/service";
import { normalizeUsername, passwordError } from "../src/lib/auth/validation";
import { resolveDatabaseUrl } from "../src/lib/config";
import { createDatabaseClient } from "../src/lib/db";

function readSecret(prompt: string): Promise<string> {
  const input = process.stdin;
  if (!input.isTTY || !process.stdout.isTTY) {
    throw new Error("请在交互式终端中运行；密码不能通过参数、管道或环境变量传入。");
  }
  emitKeypressEvents(input);
  const wasRaw = input.isRaw;
  input.setRawMode(true);
  process.stdout.write(prompt);
  input.resume();
  return new Promise((resolve, reject) => {
    let value = "";
    function finish(error?: Error) {
      input.off("keypress", onKey);
      input.setRawMode(wasRaw);
      input.pause();
      process.stdout.write("\n");
      if (error) reject(error);
      else resolve(value);
    }
    function onKey(text: string | undefined, key: Key) {
      if (key.ctrl && (key.name === "c" || key.name === "d")) return finish(new Error("已取消，密码未修改。"));
      if (key.name === "return" || key.name === "enter") return finish();
      if (key.name === "backspace") {
        value = Array.from(value).slice(0, -1).join("");
      } else if (text && !key.ctrl && !key.meta && !/[\x00-\x1f\x7f]/.test(text)) {
        value += text;
        if (value.length > 4096) finish(new Error("密码输入过长。"));
      }
    }
    input.on("keypress", onKey);
  });
}

async function main() {
  let username: string | null;
  try {
    const { values } = parseArgs({ options: { username: { type: "string" } }, strict: true });
    username = values.username ? normalizeUsername(values.username) : null;
  } catch {
    throw new Error("用法：npm run auth:reset-password -- --username 用户名；不接受其他参数。");
  }
  if (!username) throw new Error("请使用 --username 指定有效的本地用户名。");
  loadEnvConfig(process.cwd(), process.env.NODE_ENV === "development");
  const url = resolveDatabaseUrl(process.env.DATABASE_URL);
  const db = createDatabaseClient(url);
  try {
    if (!await db.user.findUnique({ where: { usernameKey: username.toLowerCase() }, select: { id: true } })) {
      throw new Error("未找到该本地用户，请检查用户名及 DATABASE_URL。");
    }
    console.log(`数据库：${url.slice(5)}`);
    const password = await readSecret("新密码（输入不回显）：");
    const error = passwordError(password);
    if (error) throw new Error(error);
    const confirmation = await readSecret("再次输入新密码：");
    if (password !== confirmation) throw new Error("两次输入不一致，密码未修改。");
    await new AuthService(db).resetPassword(username, password);
    console.log("密码已重置，该用户的所有会话均已失效。请重新登录。");
  } finally {
    await db.$disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error && !error.name.startsWith("Prisma")
    ? error.message
    : "无法重置密码，请检查数据库路径、迁移及读写权限。");
  process.exitCode = 1;
});
