import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export type AppConfig = { origin: string; secureCookies: boolean };

export function getAppConfig(env: { APP_URL?: string } = { APP_URL: process.env.APP_URL }): AppConfig {
  const url = new URL(env.APP_URL ?? "http://localhost:3000");
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username || url.password || url.pathname !== "/" || url.search || url.hash
  ) {
    throw new Error("APP_URL 必须是完整的 HTTP(S) 站点地址，不能包含路径、凭据或查询参数。");
  }
  return { origin: url.origin, secureCookies: url.protocol === "https:" };
}

export function resolveDatabaseUrl(value = "file:./data/mailbox.db"): string {
  const path = value.startsWith("file://") ? fileURLToPath(value) : value.slice(5);
  if (!value.startsWith("file:") || /[?#]/.test(value) || /[?#]/.test(path)) {
    throw new Error("DATABASE_URL 必须是 SQLite 文件路径，例如 file:./data/mailbox.db。");
  }
  if (!path) throw new Error("DATABASE_URL 不能是空路径。");
  return `file:${resolve(path)}`;
}

export function isTrustedOrigin(origin: string | null, config: AppConfig): boolean {
  return origin === config.origin;
}
