import { MailToolbar } from "@/components/mailbox/mail-toolbar";
import { MailSearch } from "@/components/mailbox/mail-search";
import { NavigationToggle } from "@/components/mailbox/navigation-toggle";
import { ThemeSelector } from "@/components/theme-selector";

export function MailboxHeader({
  messageCount,
}: {
  messageCount: number;
}) {
  return (
    <header
      aria-label="邮箱工具栏"
      className="flex h-[51px] shrink-0 items-center border-b bg-background"
    >
      <div className="flex w-(--mail-list-width) shrink-0 items-center gap-2 px-3">
        <NavigationToggle />
        <div className="flex min-w-0 items-baseline gap-2.5">
          <h1 id="inbox-heading" className="shrink-0 text-base font-semibold">
            收件箱
          </h1>
          <span className="truncate text-xs text-muted-foreground tabular-nums">
            {messageCount} 封<span className="sr-only">邮件</span>
          </span>
        </div>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-3 px-3">
        <MailToolbar search={<MailSearch />} />
        <ThemeSelector className="shrink-0" />
      </div>
    </header>
  );
}
