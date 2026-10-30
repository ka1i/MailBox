"use client";

import { MailboxBrand, NavigationContents } from "@/components/mailbox/navigation-contents";
import { useMailboxNavigation } from "@/components/mailbox/navigation-provider";
import type { MailAddress, MailFolder } from "@/lib/mail/types";
import type { AuthUser } from "@/lib/auth/types";

export function MailboxNavigation({
  user,
  account,
  folders,
}: {
  user: AuthUser;
  account: MailAddress | null;
  folders: MailFolder[];
}) {
  const { isExpanded } = useMailboxNavigation();

  return (
    <aside
      id="desktop-navigation"
      data-mode={isExpanded ? "expanded" : "collapsed"}
      aria-label="邮箱导航"
      className="group/navigation flex w-16 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground data-[mode=expanded]:w-56"
    >
      <div className="flex h-[51px] shrink-0 items-center border-b border-sidebar-border bg-background px-3.5">
        <MailboxBrand />
      </div>
      <NavigationContents
        user={user}
        account={account}
        folders={folders}
        expanded={isExpanded}
      />
    </aside>
  );
}
