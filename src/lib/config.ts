import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

export function resolveDatabaseUrl(value = "file:./data/mailbox.db"): string {
  const path = value.startsWith("file://") ? fileURLToPath(value) : value.slice(5);
  if (!value.startsWith("file:") || /[?#]/.test(value) || /[?#]/.test(path)) {
    throw new Error("DATABASE_URL 必须是 SQLite 文件路径，例如 file:./data/mailbox.db。");
  }
  if (!path) throw new Error("DATABASE_URL 不能是空路径。");
  return `file:${resolve(path)}`;
}
