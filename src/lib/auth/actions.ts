"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAppConfig, isTrustedOrigin } from "@/lib/config";
import { getAuthService, getCurrentUser } from "./request";
import { loginRateLimiter } from "./rate-limit";
import { SESSION_COOKIE_NAME, sessionCookieOptions } from "./session";
import { SetupClosedError } from "./service";
import { parseAuthForm } from "./validation";
import type { AuthFormState } from "./types";

async function isAllowedRequest() {
  return isTrustedOrigin((await headers()).get("origin"), getAppConfig());
}

async function authenticate(data: FormData, mode: "setup" | "login"): Promise<AuthFormState> {
  if (!await isAllowedRequest()) {
    return { error: "访问地址与站点配置不一致，请通过配置的 Mailbox 地址重试。" };
  }
  if (await getCurrentUser()) redirect("/inbox");
  const service = getAuthService();
  const initialized = await service.isInitialized();
  if (mode === "setup" && initialized) redirect("/login");
  if (mode === "login" && !initialized) redirect("/setup");
  const parsed = parseAuthForm(data, mode);
  if (!parsed.credentials) return { fieldErrors: parsed.fieldErrors };
  if (!loginRateLimiter.consume()) return { error: "尝试次数过多，请在一分钟后重试。" };
  const { username, password } = parsed.credentials;
  let session;
  try {
    if (mode === "setup") {
      await service.setup(username, password);
    } else {
      session = await service.login(username, password);
    }
  } catch (error) {
    if (error instanceof SetupClosedError) redirect("/login");
    console.error("Mailbox authentication failed:", error instanceof Error ? error.name : "UnknownError");
    return { error: "暂时无法完成验证，请稍后重试。" };
  }
  if (mode === "setup") redirect("/login");
  if (!session) return { error: "用户名或密码不正确。" };
  (await cookies()).set(SESSION_COOKIE_NAME, session.token, sessionCookieOptions(getAppConfig(), session.expiresAt));
  redirect("/inbox");
}

export async function setupAction(_previous: AuthFormState, data: FormData): Promise<AuthFormState> {
  return authenticate(data, "setup");
}

export async function loginAction(_previous: AuthFormState, data: FormData): Promise<AuthFormState> {
  return authenticate(data, "login");
}

export async function logoutAction(): Promise<AuthFormState> {
  if (!await isAllowedRequest()) return { error: "访问地址与站点配置不一致，无法退出。" };
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    try {
      await getAuthService().logout(token);
    } catch {
      return { error: "暂时无法退出，请稍后重试。" };
    }
  }
  cookieStore.set(SESSION_COOKIE_NAME, "", sessionCookieOptions(getAppConfig(), new Date(0)));
  redirect("/login");
}
