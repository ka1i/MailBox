import { MailboxNavigation } from "@/components/mailbox/mailbox-navigation";
import { MailboxHeader } from "@/components/mailbox/mailbox-header";
import { MailContent } from "@/components/mailbox/mail-content";
import { MailboxNavigationProvider } from "@/components/mailbox/navigation-provider";
import { TooltipProvider } from "@/components/ui/tooltip";
import type { AuthUser } from "@/lib/auth/types";
import {
  mailFolders,
} from "@/lib/mail/types";

export function MailboxWorkspace({ user }: { user: AuthUser }) {
  return (
    <TooltipProvider delay={200}>
      <MailboxNavigationProvider>
        <div className="flex h-dvh w-full overflow-x-auto overflow-y-hidden">
          <div className="mailbox-workspace relative flex min-h-0 min-w-[1024px] flex-1 bg-background text-foreground [--mail-list-width:22.5rem]">
            <a
              href="#main-content"
              className="sr-only z-50 rounded-lg bg-foreground text-sm text-background focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:px-4 focus:py-3 focus:outline-2 focus:outline-offset-2 focus:outline-foreground"
            >
              跳过导航，进入主要内容
            </a>
            <MailboxNavigation user={user} account={null} folders={mailFolders} />
            <main
              id="main-content"
              tabIndex={-1}
              aria-label="邮箱工作台"
              className="flex min-h-0 min-w-0 flex-1 flex-col outline-none"
            >
              <MailboxHeader messageCount={0} />
              <MailContent
                messages={[]}
                initialSelectedId=""
              />
            </main>
          </div>
        </div>
      </MailboxNavigationProvider>
    </TooltipProvider>
  );
}
