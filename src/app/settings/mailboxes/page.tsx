import { Suspense } from "react";
import { requireUser } from "@/lib/auth/request";
import { getDatabase } from "@/lib/db";
import { MailboxForm } from "@/components/settings/mailbox-form";
export const metadata = {
  title: "邮箱管理",
  robots: { index: false, follow: false },
};
export default function MailboxesPage() {
  return (
    <Suspense
      fallback={
        <p role="status" className="text-sm text-muted-foreground">
          正在读取邮箱…
        </p>
      }
    >
      <MailboxContent />
    </Suspense>
  );
}
async function MailboxContent() {
  const user = await requireUser();
  const mailboxes = await getDatabase().mailbox.findMany({
    where: { userId: user.id },
    select: { id: true, name: true, address: true },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  return (
    <div className="space-y-8">
      <header className="space-y-2">
        <h1 className="text-xl font-semibold">邮箱管理</h1>
        <p className="text-sm text-muted-foreground">
          按邮箱分别整理邮件，显示名称仅用于 Mailbox。
        </p>
      </header>
      <section className="space-y-5 border-t pt-6">
        <h2 className="text-base font-medium">添加邮箱</h2>
        <MailboxForm />
      </section>
      <section className="space-y-5 border-t pt-6">
        <h2 className="text-base font-medium">已添加的邮箱</h2>
        {mailboxes.length ? (
          <div className="divide-y">
            {mailboxes.map((mailbox) => (
              <div key={mailbox.id} className="py-5 first:pt-0">
                <MailboxForm mailbox={mailbox} />
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">还没有添加邮箱。</p>
        )}
      </section>
    </div>
  );
}
