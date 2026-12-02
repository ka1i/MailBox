import { getMicrosoftConfig, MICROSOFT_IMAP_HOST } from "@/lib/imap/microsoft-oauth";
import { parseAllowedImapHosts } from "@/lib/imap/config";
import { Suspense } from "react";
import { MailboxSettings } from "@/components/settings/mailbox-settings";
import { ImapConnectionService } from "@/lib/imap/connection-service";
import { createImapTransport } from "@/lib/imap/transport";
import { requireUser } from "@/lib/auth/request";
import { getDatabase } from "@/lib/db";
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
  const connections = await new ImapConnectionService(getDatabase(), createImapTransport()).list(user.id);
  const pendingRebuilds = await getDatabase().imapFolderState.findMany({
    where: { connection: { mailbox: { userId: user.id } }, pendingUidValidity: { not: null } },
    select: { connectionId: true },
  });
  return <MailboxSettings microsoftConfigured={!!getMicrosoftConfig() && parseAllowedImapHosts(process.env.IMAP_ALLOWED_HOSTS).has(MICROSOFT_IMAP_HOST)} mailboxes={mailboxes} connections={connections} pendingRebuildIds={pendingRebuilds.map((state) => state.connectionId)} />;
}
