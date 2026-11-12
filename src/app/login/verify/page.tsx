import { Suspense } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { AuthShell } from "@/components/auth/auth-shell";
import { TwoFactorForm } from "@/components/auth/two-factor-form";
import { getCurrentUser } from "@/lib/auth/request";
import { CHALLENGE_COOKIE_NAME } from "@/lib/auth/two-factor";
import { hashSessionToken, isSessionToken } from "@/lib/auth/session";
import { getDatabase } from "@/lib/db";
export const metadata = {
  title: "两步验证",
  robots: { index: false, follow: false },
};
export default function VerifyPage() {
  return (
    <AuthShell>
      <Suspense
        fallback={
          <p
            role="status"
            className="text-center text-sm text-muted-foreground"
          >
            正在检查登录…
          </p>
        }
      >
        <VerifyGate />
      </Suspense>
    </AuthShell>
  );
}
async function VerifyGate() {
  if (await getCurrentUser()) redirect("/inbox");
  const token = (await cookies()).get(CHALLENGE_COOKIE_NAME)?.value;
  if (!token || !isSessionToken(token)) redirect("/login");
  const challenge = await getDatabase().loginChallenge.findUnique({
    where: { tokenHash: hashSessionToken(token) },
    include: { user: { select: { credentialVersion: true } } },
  });
  if (
    !challenge ||
    challenge.expiresAt <= new Date() ||
    challenge.attempts >= 5 ||
    challenge.credentialVersion !== challenge.user.credentialVersion
  )
    redirect("/login");
  return <TwoFactorForm />;
}
