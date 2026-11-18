"use client";
import { MailboxBrand, NavigationContents } from "./navigation-contents";
import { useMailboxNavigation } from "./navigation-provider";
import { PaneResizer } from "./pane-resizer";
import type { MailQuery, WorkspaceData } from "@/lib/mail/types";
import type { AuthUser } from "@/lib/auth/types";
export function MailboxNavigation({
  user,
  data,
  navigate,
}: {
  user: AuthUser;
  data: WorkspaceData;
  navigate: (changes: MailQuery) => void;
}) {
  const { isExpanded } = useMailboxNavigation();
  return (
    <>
      <aside
        id="desktop-navigation"
        data-mode={isExpanded ? "expanded" : "collapsed"}
        aria-label="邮箱导航"
        className="group/navigation flex w-16 shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground data-[mode=expanded]:w-(--navigation-width)"
      >
        <div className="flex h-[51px] shrink-0 items-center border-b border-sidebar-border bg-background px-3.5">
          <MailboxBrand />
        </div>
        <NavigationContents user={user} data={data} expanded={isExpanded} navigate={navigate} />
      </aside>
      {isExpanded && <PaneResizer panel="navigation" />}
    </>
  );
}
