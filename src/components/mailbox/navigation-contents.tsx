"use client";

import Image from "next/image";
import Link from "next/link";
import {
  Archive,
  ChevronRight,
  File,
  Inbox,
  Mail,
  Plus,
  Send,
  ShieldAlert,
  Star,
  Trash2,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { UserMenu } from "@/components/auth/user-menu";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  folderDefinitions,
  type FolderKind,
  type MailQuery,
  type WorkspaceData,
  type MailboxSummary,
} from "@/lib/mail/types";
import { inboxUrl } from "@/lib/mail/urls";
import type { AuthUser } from "@/lib/auth/types";
import { cn } from "@/lib/utils";

const expandedContent = "hidden group-data-[mode=expanded]/navigation:block";
const folderIcons = {
  inbox: Inbox,
  drafts: File,
  sent: Send,
  archive: Archive,
  starred: Star,
  spam: ShieldAlert,
  trash: Trash2,
};
function folderLinkProps(
  data: WorkspaceData,
  navigate: (changes: MailQuery) => void,
  mailbox: string,
  folder: FolderKind,
) {
  const changes = { mailbox, folder, message: "", q: "", unread: "", page: "" };
  return {
    href: inboxUrl(data, changes),
    onNavigate(event: { preventDefault(): void }) {
      event.preventDefault();
      navigate(changes);
    },
  };
}
export function MailboxBrand() {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <Image
        src="/favicon.ico"
        alt="Mailbox"
        width={32}
        height={32}
        loading="eager"
        unoptimized
        className="size-8 shrink-0 object-contain"
      />
      <span
        className={cn("text-sm font-semibold tracking-tight", expandedContent)}
        aria-hidden="true"
      >
        Mailbox
      </span>
    </div>
  );
}
function FolderLinks({
  data,
  mailbox,
  expanded,
  navigate,
}: {
  data: WorkspaceData;
  mailbox: MailboxSummary;
  expanded: boolean;
  navigate: (changes: MailQuery) => void;
}) {
  return (
    <ul className="flex flex-col gap-0.5 group-data-[mode=expanded]/navigation:px-0.5">
      {folderDefinitions.map((folder) => {
        const Icon = folderIcons[folder.id];
        const current =
          data.selectedMailboxId === mailbox.id && data.folder === folder.id;
        const stats =
          data.selectedMailboxId === mailbox.id
            ? data.folders.find((f) => f.id === folder.id)
            : null;
        const count = folder.id === "inbox" ? stats?.unreadCount : stats?.count;
        return (
          <li key={folder.id}>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Link
                    {...folderLinkProps(data, navigate, mailbox.id, folder.id)}
                    aria-current={current ? "page" : undefined}
                    aria-label={!expanded ? folder.label : undefined}
                    className={cn(
                      buttonVariants({ variant: current ? "secondary" : "ghost" }),
                      "w-full justify-start gap-2.5 group-data-[mode=collapsed]/navigation:justify-center group-data-[mode=collapsed]/navigation:px-0",
                    )}
                  />
                }
              >
                <Icon aria-hidden="true" />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate text-left",
                    expandedContent,
                  )}
                >
                  {folder.label}
                </span>
                {!!count && (
                  <span
                    className={cn(
                      "text-muted-foreground tabular-nums",
                      expandedContent,
                    )}
                  >
                    {count}
                    <span className="sr-only">
                      {folder.id === "inbox" ? " 封未读" : " 封邮件"}
                    </span>
                  </span>
                )}
              </TooltipTrigger>
              <TooltipContent side="right">
                {folder.label}
                {count ? ` · ${count}` : ""}
              </TooltipContent>
            </Tooltip>
          </li>
        );
      })}
    </ul>
  );
}
export function NavigationContents({
  user,
  data,
  expanded,
  navigate,
}: {
  user: AuthUser;
  data: WorkspaceData;
  expanded: boolean;
  navigate: (changes: MailQuery) => void;
}) {
  const current = data.mailboxes.find((m) => m.id === data.selectedMailboxId);
  return (
    <>
      <nav
        aria-label="邮件文件夹"
        className="mailbox-scrollbar min-h-0 flex-1 overflow-y-auto px-1.5 py-3 group-data-[mode=expanded]/navigation:px-[3px]"
      >
        {expanded
          ? data.mailboxes.map((mailbox) => (
              <Collapsible
                key={`${mailbox.id}:${data.selectedMailboxId}`}
                defaultOpen={mailbox.id === data.selectedMailboxId}
                className="group/mailbox mb-3"
              >
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <CollapsibleTrigger
                        render={
                          <Button
                            variant="ghost"
                            size="sm"
                            className="mb-1 w-full justify-start gap-2"
                          />
                        }
                      />
                    }
                  >
                    <span
                      className="min-w-0 flex-1 truncate text-left"
                      title={mailbox.address}
                    >
                      {mailbox.name || mailbox.address}
                    </span>
                    <ChevronRight
                      className="shrink-0 transition-transform duration-150 group-data-open/mailbox:rotate-90"
                      aria-hidden="true"
                    />
                  </TooltipTrigger>
                  <TooltipContent side="right">
                    {mailbox.address}
                  </TooltipContent>
                </Tooltip>
                <CollapsibleContent>
                  <FolderLinks
                    data={data}
                    mailbox={mailbox}
                    expanded={expanded}
                    navigate={navigate}
                  />
                </CollapsibleContent>
              </Collapsible>
            ))
          : current && (
              <>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        className="mb-2 w-full"
                        aria-label={`切换邮箱：${current.address}`}
                      />
                    }
                  >
                    <Mail aria-hidden="true" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent
                    side="right"
                    aria-label="切换邮箱"
                    className="w-64"
                  >
                    {data.mailboxes.map((mailbox) => (
                      <DropdownMenuItem
                        key={mailbox.id}
                        render={
                          <Link
                            {...folderLinkProps(data, navigate, mailbox.id, "inbox")}
                          />
                        }
                      >
                        <span className="truncate">{mailbox.address}</span>
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
                <FolderLinks data={data} mailbox={current} expanded={false} navigate={navigate} />
              </>
            )}
        <Tooltip>
          <TooltipTrigger
            render={
              <Link
                href="/settings/mailboxes"
                aria-label="管理邮箱"
                className={cn(
                  buttonVariants({ variant: "ghost" }),
                  "mt-2 w-full justify-start gap-2.5 group-data-[mode=collapsed]/navigation:justify-center group-data-[mode=collapsed]/navigation:px-0",
                )}
              />
            }
          >
            <Plus aria-hidden="true" />
            <span className={expandedContent}>管理邮箱</span>
          </TooltipTrigger>
          <TooltipContent side="right">管理邮箱</TooltipContent>
        </Tooltip>
      </nav>
      <div className="mt-auto shrink-0 p-1">
        <UserMenu user={user} labelClassName={expandedContent} />
      </div>
    </>
  );
}
