import type { AuthFormState } from "./types";

type ParsedForm = AuthFormState & { credentials?: { username: string; password: string } };

export function normalizeUsername(value: string): string | null {
  const username = value.trim();
  return /^[a-z0-9][a-z0-9._-]{2,31}$/i.test(username) ? username : null;
}

export function passwordError(value: string): string | undefined {
  return value.length < 8 || value.length > 128 ? "密码须为 8–128 个字符。" : undefined;
}

export function parseAuthForm(data: FormData, mode: "setup" | "login"): ParsedForm {
  const rawUsername = data.get("username");
  const rawPassword = data.get("password");
  const username = typeof rawUsername === "string" ? normalizeUsername(rawUsername) : null;
  const password = typeof rawPassword === "string" ? rawPassword : "";
  const fieldErrors: NonNullable<AuthFormState["fieldErrors"]> = {};
  if (!username) fieldErrors.username = "用户名需为 3–32 位，以字母或数字开头，可包含 . _ -。";
  if (mode === "setup") {
    const error = passwordError(password);
    if (error) fieldErrors.password = error;
    if (data.get("confirmPassword") !== password) fieldErrors.confirmPassword = "两次输入的密码不一致，请重新输入。";
  } else if (!password || password.length > 128) {
    fieldErrors.password = "请输入密码（最多 128 个字符）。";
  }
  if (Object.keys(fieldErrors).length || !username) return { fieldErrors };
  return { credentials: { username, password } };
}
