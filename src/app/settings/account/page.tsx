import { Suspense } from "react";
import { getSessionToken, redirectToSignIn } from "@/lib/auth/request";
import { getDatabase } from "@/lib/db";
import { AccountService } from "@/lib/auth/account-service";
import { PasswordForm } from "@/components/settings/password-form";
import { SessionList } from "@/components/settings/session-list";
import { TwoFactorSettings } from "@/components/settings/two-factor-settings";
export const metadata = {
  title: "账户与安全",
  robots: { index: false, follow: false },
};
export default function AccountPage() {
  return (
    <Suspense
      fallback={
        <p role="status" className="break-words text-sm text-muted-foreground">
          正在读取账户…
        </p>
      }
    >
      <AccountContent />
    </Suspense>
  );
}
async function AccountContent() {
  const token = await getSessionToken();
  const settings = await new AccountService(getDatabase()).settings(token);
  if (!settings) return redirectToSignIn();
  return (
    <div className="w-full max-w-[640px] space-y-8">
      <header className="space-y-2">
        <h1 className="text-xl font-semibold">账户与安全</h1>
        <p className="break-words text-sm text-muted-foreground">
          当前账户：{settings.username}
        </p>
      </header>
      <section className="space-y-5 border-t pt-6">
        <div>
          <h2 className="text-base font-medium">修改密码</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            修改后，所有会话将退出，需要重新登录。
          </p>
        </div>
        <PasswordForm />
      </section>
      <section className="space-y-5 border-t pt-6">
        <div>
          <h2 className="text-base font-medium">两步验证</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            登录时，除密码外再使用身份验证器确认身份。
          </p>
        </div>
        <TwoFactorSettings
          enabled={settings.twoFactorEnabled}
          remaining={settings.recoveryRemaining}
        />
      </section>
      <section className="space-y-3 border-t pt-6">
        <h2 className="text-base font-medium">登录会话</h2>
        <SessionList sessions={settings.sessions} />
      </section>
    </div>
  );
}
