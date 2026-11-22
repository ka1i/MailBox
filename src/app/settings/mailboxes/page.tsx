import { Suspense } from "react";
import { requireUser } from "@/lib/auth/request";
import { getDatabase } from "@/lib/db";
import { MailboxForm } from "@/components/settings/mailbox-form";
import { ImapConnectionService } from "@/lib/imap/connection-service";
import { createImapTransport } from "@/lib/imap/transport";
import { ImapConnectionForm } from "@/components/settings/imap-connection-form";
import { ImapSyncControls } from "@/components/settings/imap-sync-controls";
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
  const db = getDatabase();
  const connections = await new ImapConnectionService(db, createImapTransport()).list(user.id);
  const pendingRebuilds = await db.imapFolderState.findMany({
    where: { connection: { mailbox: { userId: user.id } }, pendingUidValidity: { not: null } },
    select: { connectionId: true },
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
            {mailboxes.map((mailbox) => {
              const connection = connections.find((item) => item.mailboxId === mailbox.id);
              return (
              <div key={mailbox.id} className="py-5 first:pt-0">
                <MailboxForm mailbox={mailbox} />
                <section aria-label={`IMAP：${mailbox.address}`} className="mt-6 space-y-4">
                  {connection ? <>
                    <dl className="space-y-2 text-sm">
                      <div><dt>连接状态</dt><dd>{connection.connected ? "已连接" : "未连接"}</dd></div>
                      <div><dt>服务器主机名</dt><dd>{connection.host}</dd></div>
                      <div><dt>远程登录名</dt><dd>{connection.login}</dd></div>
                      <div><dt>最近同步</dt><dd>{connection.lastSuccessAt ?? "尚未同步"}</dd></div>
                    </dl>
                    <ImapSyncControls key={`${connection.id}:${connection.configVersion}`} connection={connection} mailboxAddress={mailbox.address} rebuildRequired={pendingRebuilds.some((item) => item.connectionId === connection.id)} />
                    <h3 className="text-sm font-medium">更新授权码</h3>
                    <ImapConnectionForm mailbox={mailbox} connection={connection} />
                  </> : <ImapConnectionForm mailbox={mailbox} />}
                </section>
              </div>
            ); })}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">还没有添加邮箱。</p>
        )}
      </section>
    </div>
  );
}
