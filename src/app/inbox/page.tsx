import type { Metadata } from "next";
import { MailboxWorkspace } from "@/components/mailbox/mailbox-workspace";

export const metadata: Metadata = {
  title: "收件箱",
};

export default function InboxPage() {
  return <MailboxWorkspace />;
}
