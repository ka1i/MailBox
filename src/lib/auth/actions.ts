"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAppConfig, isTrustedOrigin } from "@/lib/config";
import { getAuthService, getCurrentUser } from "./request";
import { CHALLENGE_COOKIE_NAME } from "./two-factor";
import { loginRateLimiter } from "./rate-limit";
import { SESSION_COOKIE_NAME, sessionCookieOptions } from "./session";
import { SetupClosedError } from "./service";
import { parseAuthForm } from "./validation";
import type { AuthFormState } from "./types";

async function isAllowedRequest() {
  return isTrustedOrigin((await headers()).get("origin"), getAppConfig());
}

async function authenticate(
  data: FormData,
  mode: "setup" | "login",
): Promise<AuthFormState> {
  if (!(await isAllowedRequest())) {
    return {
      error: "访问地址与站点配置不一致，请通过配置的 Mailbox 地址重试。",
    };
  }
  if (await getCurrentUser()) redirect("/inbox");
  const service = getAuthService();
  const initialized = await service.isInitialized();
  if (mode === "setup" && initialized) redirect("/login");
  if (mode === "login" && !initialized) redirect("/setup");
  const parsed = parseAuthForm(data, mode);
  if (!parsed.credentials) return { fieldErrors: parsed.fieldErrors };
  if (!loginRateLimiter.consume())
    return { error: "尝试次数过多，请在一分钟后重试。" };
  const { username, password } = parsed.credentials;
  let result;
  try {
    if (mode === "setup") {
      await service.setup(username, password);
    } else {
      result = await service.startLogin(username, password);
    }
  } catch (error) {
    if (error instanceof SetupClosedError) redirect("/login");
    console.error(
      "Mailbox authentication failed:",
      error instanceof Error ? error.name : "UnknownError",
    );
    return { error: "暂时无法完成验证，请稍后重试。" };
  }
  if (mode === "setup") redirect("/login");
  if (!result) return { error: "用户名或密码不正确。" };
  const store = await cookies();
  store.set(
    CHALLENGE_COOKIE_NAME,
    "",
    sessionCookieOptions(getAppConfig(), new Date(0)),
  );
  if (result.challenge) {
    store.set(
      CHALLENGE_COOKIE_NAME,
      result.challenge.token,
      sessionCookieOptions(getAppConfig(), result.challenge.expiresAt),
    );
    redirect("/login/verify");
  }
  const session = result.session!;
  store.set(
    SESSION_COOKIE_NAME,
    session.token,
    sessionCookieOptions(getAppConfig(), session.expiresAt),
  );
  redirect("/inbox");
}

export async function setupAction(
  _previous: AuthFormState,
  data: FormData,
): Promise<AuthFormState> {
  return authenticate(data, "setup");
}

export async function loginAction(
  _previous: AuthFormState,
  data: FormData,
): Promise<AuthFormState> {
  return authenticate(data, "login");
}

export async function logoutAction(): Promise<AuthFormState> {
  if (!(await isAllowedRequest()))
    return { error: "访问地址与站点配置不一致，无法退出。" };
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  if (token) {
    try {
      await getAuthService().logout(token);
    } catch {
      return { error: "暂时无法退出，请稍后重试。" };
    }
  }
  cookieStore.set(
    SESSION_COOKIE_NAME,
    "",
    sessionCookieOptions(getAppConfig(), new Date(0)),
  );
  cookieStore.set(
    CHALLENGE_COOKIE_NAME,
    "",
    sessionCookieOptions(getAppConfig(), new Date(0)),
  );
  redirect("/login");
}

export async function verifyLoginAction(
  _previous: AuthFormState,
  data: FormData,
): Promise<AuthFormState> {
  if (!(await isAllowedRequest()))
    return { error: "访问地址与站点配置不一致。" };
  const store = await cookies();
  const challenge = store.get(CHALLENGE_COOKIE_NAME)?.value;
  const code = data.get("code");
  if (!challenge) return { error: "登录验证已过期，请返回重新登录。" };
  if (typeof code !== "string" || !code.trim() || code.length > 100)
    return { error: "请输入有效的验证码或恢复码。" };
  let session;
  try {
    session = await getAuthService().completeLogin(
      challenge,
      code.trim(),
      data.get("recovery") === "on",
    );
  } catch {
    return { error: "暂时无法验证，请稍后重试。" };
  }
  if (!session)
    return { error: "验证码不正确、已使用或验证已过期，请重试或重新登录。" };
  store.set(
    CHALLENGE_COOKIE_NAME,
    "",
    sessionCookieOptions(getAppConfig(), new Date(0)),
  );
  store.set(
    SESSION_COOKIE_NAME,
    session.token,
    sessionCookieOptions(getAppConfig(), session.expiresAt),
  );
  redirect("/inbox");
}
