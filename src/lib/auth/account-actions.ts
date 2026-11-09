"use server";
import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { getAppConfig, isTrustedOrigin } from "@/lib/config";
import { getDatabase } from "@/lib/db";
import { getCurrentUser } from "./request";
import { MailboxService } from "@/lib/mail/service";
import { MailInputError } from "@/lib/mail/types";
export type SettingsState = { error?: string; success?: string };
function field(data: FormData, name: string, max = 254) {
  const value = data.get(name);
  if (typeof value !== "string") return "";
  if (value.length > max) throw new MailInputError("输入内容过长。");
  return value;
}
async function context() {
  if (!isTrustedOrigin((await headers()).get("origin"), getAppConfig()))
    throw new MailInputError("访问地址与站点配置不一致。");
  const user = await getCurrentUser();
  if (!user) throw new MailInputError("登录已失效，请重新登录。");
  return { user };
}
function failure(error: unknown): SettingsState {
  if (error instanceof MailInputError) return { error: error.message || "请检查输入后重试。" };
  return { error: "暂时无法保存，请稍后重试。" };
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
