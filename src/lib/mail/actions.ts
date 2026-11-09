"use server";

import { headers } from "next/headers";
import { refresh } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { getDatabase } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/request";
import { getAppConfig, isTrustedOrigin } from "@/lib/config";
import { MailboxService } from "./service";
import { MailInputError, MailNotFoundError, type MessagePatch } from "./types";

export async function updateMailAction(
  id: string,
  patch: MessagePatch,
  inboxSearch?: string,
): Promise<{ error?: string }> {
  if (!isTrustedOrigin((await headers()).get("origin"), getAppConfig()))
    return { error: "访问地址与站点配置不一致。" };
  const user = await getCurrentUser();
  if (!user) return { error: "登录已过期，请重新登录。" };
  if (typeof id !== "string" || id.length > 100)
    return { error: "邮件不存在。" };
  const destination = typeof inboxSearch === "string" ? new URLSearchParams(inboxSearch) : null;
  try {
    const selected = await new MailboxService(getDatabase()).updateMessage(
      user.id,
      id,
      patch,
      destination ? Object.fromEntries(destination) : undefined,
    );
    if (!selected) destination?.delete("message");
  } catch (error) {
    return {
      error:
        error instanceof MailNotFoundError
          ? "邮件不存在或已移走，请刷新后重试。"
          : error instanceof MailInputError
            ? "无法执行此邮件操作。"
            : "暂时无法保存，请稍后重试。",
    };
  }
  // Let the router apply the result to this action's view, or refresh a newer
  // navigation if it superseded the action while the write was in flight.
  refresh();
  if (destination) {
    redirect(`/inbox?${destination}`, RedirectType.replace);
  }
  return {};
}
