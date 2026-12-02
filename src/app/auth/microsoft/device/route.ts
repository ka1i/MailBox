import { NextRequest, NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { getAppConfig, isTrustedOrigin } from "@/lib/config";
import { SESSION_COOKIE_NAME } from "@/lib/auth/session";
import { microsoftAuthorizationService } from "@/lib/imap/microsoft-server";
import { microsoftErrorCode, microsoftMessages } from "@/lib/imap/microsoft-feedback";

function result(value: unknown, status = 200) {
  return NextResponse.json(value, { status, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });
}

/** Poll independently of the Server Action queue so an in-flight grant can still be cancelled. */
export async function POST(request: NextRequest) {
  if (!isTrustedOrigin(request.headers.get("origin"), getAppConfig()))
    return result({ status: "error", error: "访问地址与站点配置不一致。" }, 403);
  const token = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  if (!token) return result({ status: "error", error: "登录已失效，请重新登录。" }, 401);
  try {
    const authorizationId = request.headers.get("x-mailbox-authorization") ?? "";
    const value = await microsoftAuthorizationService().poll(token, authorizationId);
    if (value.status === "connected") {
      revalidatePath("/settings/mailboxes");
      revalidatePath("/inbox");
    }
    return result(value);
  } catch (error) {
    return result({ status: "error", error: microsoftMessages[microsoftErrorCode(error)] });
  }
}
