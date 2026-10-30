import { redirect } from "next/navigation";
import { AuthForm } from "@/components/auth/auth-form";
import { getAuthService, getCurrentUser } from "@/lib/auth/request";

export async function AuthGate({ mode }: { mode: "setup" | "login" }) {
  if (await getCurrentUser()) redirect("/inbox");
  const initialized = await getAuthService().isInitialized();
  if (mode === "setup" && initialized) redirect("/login");
  if (mode === "login" && !initialized) redirect("/setup");
  return (
    <div className="flex flex-col gap-8">
      <header className="flex flex-col gap-3 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">
          {mode === "setup" ? "创建你的账户" : "登录系统"}
        </h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {mode === "setup" ? "首次使用 Mailbox，请创建账户以完成设置。" : "欢迎回来"}
        </p>
      </header>
      <AuthForm mode={mode} />
    </div>
  );
}
