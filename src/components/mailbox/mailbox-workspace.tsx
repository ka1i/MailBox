"use client";
import { useOptimistic, useState, useTransition, type CSSProperties } from "react";
import { unstable_rethrow, useRouter } from "next/navigation";
import Link from "next/link";
import { MailboxNavigation } from "./mailbox-navigation";
import { MailboxHeader } from "./mailbox-header";
import { MailContent } from "./mail-content";
import {
  MailboxNavigationProvider,
  useMailboxNavigation,
} from "./navigation-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import { Button, buttonVariants } from "@/components/ui/button";
import type { AuthUser } from "@/lib/auth/types";
import type { WorkspaceData, MailQuery, MessagePatch } from "@/lib/mail/types";
import { inboxUrl } from "@/lib/mail/urls";
import { updateMailAction } from "@/lib/mail/actions";

export function MailboxWorkspace(props: {
  user: AuthUser;
  data: WorkspaceData;
}) {
  return (
    <TooltipProvider delay={200}>
      <MailboxNavigationProvider userId={props.user.id}>
        <Workspace {...props} />
      </MailboxNavigationProvider>
    </TooltipProvider>
  );
}
function Workspace({ user, data }: { user: AuthUser; data: WorkspaceData }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  // Overlapping navigations merge into the latest requested view until the
  // router commits a destination or supersedes it with browser history.
  const [requested, requestNavigation] = useOptimistic<MailQuery, MailQuery>(
    {},
    (current, changes) => ({ ...current, ...changes }),
  );
  const view = inboxUrl(data, { message: data.selectedMessage?.id });
  const [error, setError] = useState<{ view: string; text: string } | null>(null);
  if (error && error.view !== view) setError(null);
  const { listWidth, navigationWidth } = useMailboxNavigation();
  function navigate(changes: MailQuery) {
    setError(null);
    startTransition(() => {
      requestNavigation(changes);
      router.push(inboxUrl(data, { ...requested, ...changes }), { scroll: false });
    });
  }
  function mutate(patch: MessagePatch) {
    const message = data.selectedMessage;
    if (!message) return;
    const destination = new URL(view, window.location.href);
    setError(null);
    startTransition(async () => {
      try {
        const result = await updateMailAction(message.id, patch, destination.search);
        if (result.error) setError({ view, text: result.error });
      } catch (error) {
        unstable_rethrow(error);
        setError({ view, text: "保存失败，请检查连接后重试。" });
      }
    });
  }
  return (
    <div className="flex h-dvh w-full overflow-x-auto overflow-y-hidden">
      <div
        style={
          {
            "--preferred-list-width": `${listWidth}px`,
            "--navigation-width": `${navigationWidth}px`,
          } as CSSProperties
        }
        className="mailbox-workspace relative flex min-h-0 min-w-[1024px] flex-1 bg-background text-foreground"
      >
        <a
          href="#main-content"
          className="sr-only z-50 rounded-lg bg-foreground text-sm text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:px-4 focus:py-3"
        >
          跳过导航，进入主要内容
        </a>
        <MailboxNavigation user={user} data={data} navigate={navigate} />
        <main
          id="main-content"
          tabIndex={-1}
          aria-label="邮箱工作台"
          aria-busy={pending}
          className="@container/workspace mailbox-main flex min-h-0 min-w-0 flex-1 flex-col outline-none"
        >
          <MailboxHeader
            data={data}
            requested={requested}
            pending={pending}
            navigate={navigate}
            mutate={mutate}
          />
          {error && (
            <div
              role="alert"
              className="flex items-center gap-3 border-b px-3 py-2 text-sm text-destructive"
            >
              {error.text}
              <Button variant="ghost" size="sm" onClick={() => setError(null)}>
                关闭
              </Button>
            </div>
          )}
          {!data.selectedMailboxId ? (
            <div className="m-auto space-y-3 p-8 text-center">
              <h2 className="text-lg font-semibold">还没有邮箱</h2>
              <p className="text-sm text-muted-foreground">
                添加邮箱，开始整理你的邮件。
              </p>
              <Link href="/settings/mailboxes" className={buttonVariants()}>
                添加邮箱
              </Link>
            </div>
          ) : (
            <MailContent data={data} pending={pending} navigate={navigate} />
          )}
        </main>
      </div>
    </div>
  );
}
