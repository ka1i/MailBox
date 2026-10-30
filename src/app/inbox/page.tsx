import type { Metadata } from "next";
import { Suspense } from "react";
import { MailboxWorkspace } from "@/components/mailbox/mailbox-workspace";
import { requireUser } from "@/lib/auth/request";

export const metadata: Metadata = {
  title: "收件箱",
};

export default function InboxPage() {
  return (
    <Suspense fallback={<p role="status" className="m-auto p-6 text-sm text-muted-foreground">正在打开 Mailbox…</p>}>
      <AuthenticatedInbox />
    </Suspense>
  );
}

async function AuthenticatedInbox() {
  const user = await requireUser();
  return <MailboxWorkspace user={user} />;
}
