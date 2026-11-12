"use server";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import QRCode from "qrcode";
import { getAppConfig, isTrustedOrigin } from "@/lib/config";
import { getDatabase } from "@/lib/db";
import { getCurrentUser } from "./request";
import {
  AccountInputError,
  AccountService,
  AccountSessionError,
} from "./account-service";
import { SESSION_COOKIE_NAME, sessionCookieOptions } from "./session";
import { CHALLENGE_COOKIE_NAME } from "./two-factor";
import { LoginRateLimiter } from "./rate-limit";
import { MailboxService } from "@/lib/mail/service";
import { MailInputError } from "@/lib/mail/types";

export type SettingsState = {
  error?: string;
  success?: string;
  enrollment?: { secret: string; qr: string };
  recoveryBatch?: { id: string; codes: string[] };
};
const securityLimiter = new LoginRateLimiter();
function field(data: FormData, name: string, max = 254) {
  const value = data.get(name);
  if (typeof value !== "string") return "";
  if (value.length > max) throw new AccountInputError("输入内容过长。");
  return value;
}
async function context(security = false) {
  if (!isTrustedOrigin((await headers()).get("origin"), getAppConfig()))
    throw new AccountInputError("访问地址与站点配置不一致。");
  const token = (await cookies()).get(SESSION_COOKIE_NAME)?.value;
  const user = await getCurrentUser();
  if (!token || !user) throw new AccountSessionError();
  if (security && !securityLimiter.consume())
    throw new AccountInputError("尝试次数过多，请在一分钟后重试。");
  return { token, user, service: new AccountService(getDatabase()) };
}
function failure(error: unknown): SettingsState {
  if (error instanceof AccountInputError || error instanceof MailInputError)
    return { error: error.message || "请检查输入后重试。" };
  if (error instanceof AccountSessionError)
    return { error: "登录已失效，请重新登录。" };
  return { error: "暂时无法保存，请稍后重试。" };
}
export async function changePasswordAction(
  _prev: SettingsState,
  data: FormData,
): Promise<SettingsState> {
  try {
    const { token, service } = await context(true);
    const password = field(data, "newPassword", 128);
    if (password !== field(data, "confirmPassword", 128))
      return { error: "两次输入的密码不一致。" };
    await service.changePassword(
      token,
      field(data, "currentPassword", 128),
      password,
    );
  } catch (error) {
    return failure(error);
  }
  const store = await cookies();
  for (const name of [SESSION_COOKIE_NAME, CHALLENGE_COOKIE_NAME])
    store.set(name, "", sessionCookieOptions(getAppConfig(), new Date(0)));
  redirect("/login");
}
export async function revokeSessionsAction(
  _prev: SettingsState,
  data: FormData,
): Promise<SettingsState> {
  try {
    const { token, service } = await context();
    const id = field(data, "sessionId", 64);
    if (id) await service.revokeSession(token, id);
    else await service.revokeOtherSessions(token);
    revalidatePath("/settings/account");
    return { success: id ? "已退出该会话。" : "已退出其他会话。" };
  } catch (error) {
    return failure(error);
  }
}
export async function beginTwoFactorAction(
  _prev: SettingsState,
  data: FormData,
): Promise<SettingsState> {
  try {
    const { token, service } = await context(true);
    const enrollment = await service.beginEnrollment(
      token,
      field(data, "password", 128),
    );
    const qr = await QRCode.toDataURL(enrollment.uri, {
      width: 200,
      margin: 2,
      errorCorrectionLevel: "M",
    });
    return { enrollment: { secret: enrollment.secret, qr } };
  } catch (error) {
    return failure(error);
  }
}
export async function confirmTwoFactorAction(
  _prev: SettingsState,
  data: FormData,
): Promise<SettingsState> {
  try {
    const { token, service } = await context(true);
    const recoveryBatch = await service.confirmEnrollment(
      token,
      field(data, "code", 20),
    );
    revalidatePath("/settings/account");
    return {
      recoveryBatch,
      success: "两步验证已开启。请保存恢复码，每个恢复码仅能使用一次。",
    };
  } catch (error) {
    return failure(error);
  }
}
export async function disableTwoFactorAction(
  _prev: SettingsState,
  data: FormData,
): Promise<SettingsState> {
  try {
    const { token, service } = await context(true);
    await service.disableTwoFactor(
      token,
      field(data, "password", 128),
      field(data, "code", 100),
      data.get("recovery") === "on",
    );
    revalidatePath("/settings/account");
    return { success: "两步验证已关闭，其他会话已退出。" };
  } catch (error) {
    return failure(error);
  }
}
export async function regenerateRecoveryCodesAction(
  _prev: SettingsState,
  data: FormData,
): Promise<SettingsState> {
  try {
    const { token, service } = await context(true);
    const recoveryBatch = await service.regenerateRecoveryCodes(
      token,
      field(data, "password", 128),
      field(data, "code", 100),
      data.get("recovery") === "on",
    );
    revalidatePath("/settings/account");
    return { recoveryBatch, success: "恢复码已重新生成，旧恢复码已失效。" };
  } catch (error) {
    return failure(error);
  }
}
type MailboxFormState = Pick<SettingsState, "success" | "error"> & {
  draft?: { address: string; name: string };
};

export async function saveMailboxAction(
  _prev: MailboxFormState,
  data: FormData,
): Promise<MailboxFormState> {
  try {
    const { user } = await context();
    const service = new MailboxService(getDatabase());
    const id = field(data, "mailboxId", 100);
    const name = field(data, "name", 80);
    if (id) await service.renameMailbox(user.id, id, name);
    else
      await service.createMailbox(user.id, {
        address: field(data, "address"),
        name,
      });
    revalidatePath("/settings/mailboxes");
    revalidatePath("/inbox");
    return { success: id ? "邮箱名称已保存。" : "邮箱已添加。" };
  } catch (error) {
    const duplicate =
      error &&
      typeof error === "object" &&
      "code" in error &&
      error.code === "P2002";
    const address = data.get("address");
    const name = data.get("name");
    return {
      ...(duplicate ? { error: "此邮箱已添加。" } : failure(error)),
      draft: {
        address: typeof address === "string" ? address : "",
        name: typeof name === "string" ? name : "",
      },
    };
  }
}
