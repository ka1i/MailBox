import { MailToolbar } from "./mail-toolbar";
import { MailSearch } from "./mail-search";
import { NavigationToggle } from "./navigation-toggle";
import { ThemeSelector } from "@/components/theme-selector";
import { Button } from "@/components/ui/button";
import type { WorkspaceData, MailQuery, MessagePatch } from "@/lib/mail/types";
export function MailboxHeader({
  data,
  requested,
  pending,
  navigate,
  mutate,
}: {
  data: WorkspaceData;
  requested: MailQuery;
  pending: boolean;
  navigate: (query: MailQuery) => void;
  mutate: (patch: MessagePatch) => void;
}) {
  return (
    <header
      aria-label="邮箱工具栏"
      className="flex h-[51px] shrink-0 items-center border-b bg-background"
    >
      <div className="flex w-(--mail-list-width) shrink-0 items-center gap-2 px-3">
        <NavigationToggle />
        <div className="flex min-w-0 items-baseline gap-2">
          <h1 id="inbox-heading" className="truncate text-base font-semibold">
            {data.folders.find((f) => f.id === data.folder)?.label || "收件箱"}
          </h1>
          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
            {data.total} 封
          </span>
        </div>
        <Button
          variant={data.unreadOnly ? "secondary" : "ghost"}
          size="sm"
          className="ml-auto shrink-0"
          aria-pressed={data.unreadOnly}
          disabled={pending || !data.selectedMailboxId}
          onClick={() =>
            navigate({
              unread: data.unreadOnly ? "" : "1",
              message: "",
              page: "",
            })
          }
        >
          未读
        </Button>
      </div>
      <div className="flex min-w-0 flex-1 items-center gap-3 px-3">
        <MailToolbar
          message={data.selectedMessage}
          pending={pending}
          mutate={mutate}
          search={
            <MailSearch
              key={`${requested.mailbox ?? data.selectedMailboxId}:${requested.folder ?? data.folder}`}
              value={requested.q ?? data.q}
              disabled={!data.selectedMailboxId}
              onSearch={(q) => navigate({ q, message: "", page: "" })}
            />
          }
        />
        <ThemeSelector className="shrink-0" />
      </div>
    </header>
  );
}
