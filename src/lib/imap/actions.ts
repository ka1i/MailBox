"use server";

import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { MailInputError } from "@/lib/mail/types";
import { revalidatePath } from "next/cache";
import { getSessionToken, getCurrentUser } from "@/lib/auth/request";
import { getDatabase } from "@/lib/db";
import { getAppConfig, isTrustedOrigin } from "@/lib/config";
import { ImapConnectionService, ImapServiceError } from "./connection-service";
import { ImapSyncService } from "./sync-service";
import { createImapTransport } from "./transport";
import { microsoftAuthorizationService } from "./microsoft-server";
import { MicrosoftOAuthError, parseMicrosoftAccountType } from "./microsoft-oauth";
import { microsoftMessages, microsoftErrorCode } from "./microsoft-feedback";
import type { MicrosoftBeginIntent } from "./microsoft-authorization";
import type { MicrosoftAuthorizationView, MicrosoftAuthorizationCancel } from "./microsoft-device-types";
import type { SyncResult } from "./types";

export type ImapFormState = {
  error?: string;
  success?: string;
  draft?: { host: string; login: string };
};

class RequestError extends Error {}
async function currentUser() {
  if (!isTrustedOrigin((await headers()).get("origin"), getAppConfig()))
    throw new RequestError("访问地址与站点配置不一致。");
  const user = await getCurrentUser();
  if (!user) throw new RequestError("登录已失效，请重新登录。");
  return user;
}
function field(data: FormData, name: string, max: number) {
  if (!(data instanceof FormData)) throw new ImapServiceError("invalid_configuration");
  const values = data.getAll(name);
  const value = values[0];
  if (values.length !== 1 || typeof value !== "string" || !value.trim() || value.length > max)
    throw new ImapServiceError("invalid_configuration");
  return value;
}
function failure(error: unknown): ImapFormState {
  if (error instanceof MailInputError) return { error: error.message };
  if (error instanceof RequestError) return { error: error.message };
  if (error instanceof ImapServiceError) {
    switch (error.code) {
      case "duplicate_mailbox": return { error: "此邮箱已添加。" };
      case "not_found": return { error: "连接或邮箱不存在。" };
      case "invalid_configuration": return { error: "IMAP 配置无效，请检查主机白名单、登录名和授权码长度。" };
      case "configuration_changed": return { error: "连接配置已改变，请刷新后重试。已保存的主机和登录名不能修改。" };
      case "authentication": return { error: "认证失败，请检查远程登录名和授权码。" };
      case "tls": return { error: "无法验证服务器证书，连接已取消。" };
      case "timeout": return { error: "连接超时，请稍后重试。" };
      case "connection": return { error: "无法连接 IMAP 服务器，请稍后重试。" };
      case "credential_unavailable": return { error: "凭据暂不可用，请检查服务器加密配置。" };
    }
  }
  return { error: "暂时无法完成操作，请稍后重试。" };
}
function refreshMail() {
  revalidatePath("/settings/mailboxes");
  revalidatePath("/inbox");
}
function connectionService() { return new ImapConnectionService(getDatabase(), createImapTransport()); }
function syncService() { return new ImapSyncService(getDatabase(), createImapTransport()); }
function draft(data: FormData) {
  if (!(data instanceof FormData)) return undefined;
  const host = data.get("host"), login = data.get("login");
  return { host: typeof host === "string" && host.length <= 253 ? host : "", login: typeof login === "string" && login.length <= 1024 ? login : "" };
}
export type AddImapMailboxState = ImapFormState & {
  draft?: { address: string; name: string; host: string; login: string };
};
export async function addImapMailboxAction(_previous: AddImapMailboxState, data: FormData): Promise<AddImapMailboxState> {
  let mailboxId: string;
  try {
    const user = await currentUser();
    const names = data instanceof FormData ? data.getAll("name") : [];
    if (names.length !== 1 || typeof names[0] !== "string" || names[0].length > 80) throw new ImapServiceError("invalid_configuration");
    const result = await connectionService().addMailbox(user.id, {
      address: field(data, "address", 254), name: names[0],
      host: field(data, "host", 253), login: field(data, "login", 1024), password: field(data, "password", 4096),
    });
    mailboxId = result.mailboxId;
  } catch (error) {
    const safe = (name: string, max: number) => {
      const value = data instanceof FormData ? data.get(name) : null;
      return typeof value === "string" && value.length <= max ? value : "";
    };
    return { ...failure(error), draft: { address: safe("address", 254), name: safe("name", 80), host: safe("host", 253), login: safe("login", 1024) } };
  }
  refreshMail();
  redirect(`/settings/mailboxes?mailbox=${encodeURIComponent(mailboxId)}`);
}

async function configure(data: FormData, save: boolean): Promise<ImapFormState> {
  try {
    const user = await currentUser();
    const mailboxId = field(data, "mailboxId", 100);
    const input = { host: field(data, "host", 253), login: field(data, "login", 1024), password: field(data, "password", 4096) };
    const service = connectionService();
    if (save) { await service.save(user.id, mailboxId, input); refreshMail(); }
    else await service.test(user.id, mailboxId, input);
    return { success: save ? "IMAP 连接已保存。" : "连接测试成功，尚未保存。", ...(!save ? { draft: draft(data) } : {}) };
  } catch (error) { return { ...failure(error), draft: draft(data) }; }
}
export async function testImapConnectionAction(_previous: ImapFormState, data: FormData): Promise<ImapFormState> {
  return configure(data, false);
}
export async function saveImapConnectionAction(_previous: ImapFormState, data: FormData): Promise<ImapFormState> {
  return configure(data, true);
}
export async function replaceImapCredentialAction(_previous: ImapFormState, data: FormData): Promise<ImapFormState> {
  try {
    const user = await currentUser();
    await connectionService().replaceCredential(user.id, field(data, "connectionId", 100), field(data, "password", 4096));
    refreshMail();
    return { success: "授权码已更新，连接已启用。" };
  } catch (error) { return failure(error); }
}
export async function disconnectImapConnectionAction(_previous: ImapFormState, data: FormData): Promise<ImapFormState> {
  try {
    const user = await currentUser();
    await connectionService().disconnect(user.id, field(data, "connectionId", 100));
    refreshMail();
    return { success: "已断开连接，已导入的邮件仍保留。" };
  } catch (error) { return failure(error); }
}
export async function acceptImapRebuildAction(_previous: ImapFormState, data: FormData): Promise<ImapFormState> {
  try {
    const user = await currentUser();
    const id = field(data, "connectionId", 100);
    if (field(data, "confirmRebuild", 3) !== "yes") throw new ImapServiceError("invalid_configuration");
    await syncService().acceptRebuild(user.id, id);
    refreshMail();
    return { success: "已确认重新导入，请手动同步。" };
  } catch (error) { return failure(error); }
}
export async function syncImapBatchAction(_previous: SyncResult | null, data: FormData): Promise<SyncResult> {
  try {
    const user = await currentUser();
    return await syncService().runBatch(user.id, field(data, "connectionId", 100));
  } catch (error) {
    return { status: "failed", code: error instanceof ImapServiceError && error.code === "database" ? "database" : "invalid_configuration" };
  } finally {
    // A later UID can fail after earlier messages committed in this batch.
    refreshMail();
  }
}

export type MicrosoftAuthorizationFormState =
  | { status: "idle" }
  | { status: "pending"; authorization: MicrosoftAuthorizationView }
  | { status: "error"; error: string };

function microsoftActionError(error: unknown): { status: "error"; error: string } {
  return { status: "error", error: error instanceof RequestError || error instanceof MailInputError
    ? error.message : microsoftMessages[microsoftErrorCode(error)] };
}

export async function beginMicrosoftAuthorizationAction(_previous: MicrosoftAuthorizationFormState, data: FormData): Promise<MicrosoftAuthorizationFormState> {
  try {
    await currentUser();
    const sessionToken = await getSessionToken();
    if (!sessionToken) throw new MicrosoftOAuthError("oauth_invalid");
    const kind = field(data,"kind",20);
    let intent: MicrosoftBeginIntent;
    if (kind === "add") {
      const names=data.getAll("name");
      if (names.length !== 1 || typeof names[0] !== "string" || names[0].length > 80) throw new MicrosoftOAuthError("oauth_invalid");
      const accountType=parseMicrosoftAccountType(field(data,"accountType",20));
      intent={kind,address:field(data,"address",254),name:names[0],accountType,...(accountType === "organization" ? {login:field(data,"login",1024)} : {})};
    } else if (kind === "connect") {
      const accountType=parseMicrosoftAccountType(field(data,"accountType",20));
      intent={kind,mailboxId:field(data,"mailboxId",100),accountType,...(accountType === "organization" ? {login:field(data,"login",1024)} : {})};
    }
    else if (kind === "reauthorize") intent={kind,connectionId:field(data,"connectionId",100)};
    else throw new MicrosoftOAuthError("oauth_invalid");
    const authorization = await microsoftAuthorizationService().begin(sessionToken,intent);
    return { status: "pending", authorization };
  } catch (error) {
    return microsoftActionError(error);
  }
}

export async function cancelMicrosoftAuthorizationAction(authorizationId: string): Promise<MicrosoftAuthorizationCancel | { status: "error"; error: string }> {
  try {
    await currentUser();
    const token = await getSessionToken();
    if (!token) throw new MicrosoftOAuthError("oauth_invalid");
    const result = await microsoftAuthorizationService().cancel(token, authorizationId);
    if (result.status === "connected") refreshMail();
    return result;
  } catch (error) {
    return microsoftActionError(error);
  }
}
