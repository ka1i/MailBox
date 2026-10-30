import { Suspense } from "react";
import type { Metadata } from "next";
import { AuthGate } from "@/components/auth/auth-gate";
import { AuthShell } from "@/components/auth/auth-shell";

export const metadata: Metadata = { title: "登录", robots: { index: false, follow: false } };

export default function LoginPage() {
  return (
    <AuthShell>
      <Suspense fallback={<p role="status" className="text-center text-sm text-muted-foreground">正在检查账户…</p>}>
        <AuthGate mode="login" />
      </Suspense>
    </AuthShell>
  );
}
