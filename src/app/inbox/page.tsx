import type { Metadata } from "next";
import { Suspense } from "react";
import { notFound, redirect } from "next/navigation";
import { MailboxWorkspace } from "@/components/mailbox/mailbox-workspace";
import { requireUser } from "@/lib/auth/request";
import { getDatabase } from "@/lib/db";
import { MailboxService } from "@/lib/mail/service";
import { inboxUrl } from "@/lib/mail/urls";
import {
  MailInputError,
  MailNotFoundError,
  type MailQuery,
} from "@/lib/mail/types";

export const metadata: Metadata = { title: "收件箱" };

export default function InboxPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <Suspense
      fallback={
        <p role="status" className="m-auto p-6 text-sm text-muted-foreground">
          正在打开 Mailbox…
        </p>
      }
    >
      <AuthenticatedInbox searchParams={searchParams} />
    </Suspense>
  );
}
async function AuthenticatedInbox({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const user = await requireUser();
  const params = await searchParams;
  const query: MailQuery = {};
  for (const key of [
    "mailbox",
    "folder",
    "message",
    "q",
    "unread",
    "page",
  ] as const) {
    const value = params[key];
    if (typeof value === "string") query[key] = value;
  }
  let data;
  try {
    data = await new MailboxService(getDatabase()).list(user.id, query);
  } catch (error) {
    if (error instanceof MailNotFoundError || error instanceof MailInputError)
      notFound();
    throw error;
  }
  if (query.page !== undefined && query.page !== String(data.page)) {
    redirect(inboxUrl(data, { message: query.message }));
  }
  return <MailboxWorkspace user={user} data={data} />;
}
