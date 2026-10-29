"use client";

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import {
  Archive,
  ChevronRight,
  ChevronsUpDown,
  File,
  Inbox,
  Send,
  ShieldAlert,
  Star,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from "@/components/ui/collapsible";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { MailAddress, MailFolder } from "@/lib/mail/types";
import { cn } from "@/lib/utils";

const expandedContent =
  "hidden group-data-[mode=expanded]/navigation:block";
const disabledNavigationClassName =
  "aria-disabled:opacity-50 aria-disabled:hover:bg-transparent aria-disabled:active:translate-y-0 dark:aria-disabled:hover:bg-transparent";
const folderIcons = {
  inbox: Inbox,
  drafts: File,
  sent: Send,
  archive: Archive,
  starred: Star,
  spam: ShieldAlert,
  trash: Trash2,
};
type NavigationProps = {
  account: MailAddress | null;
  folders: MailFolder[];
  expanded: boolean;
};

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
      <span className={cn("text-sm font-semibold tracking-tight", expandedContent)} aria-hidden="true">
        Mailbox
      </span>
    </div>
  );
}

export function NavigationContents({
  account,
  folders,
  expanded,
}: NavigationProps) {
  const [isMailboxExpanded, setIsMailboxExpanded] = useState(true);

  return (
    <>
      <nav aria-label="邮件文件夹" className="min-h-0 flex-1 overflow-y-auto px-1.5 py-3 group-data-[mode=expanded]/navigation:px-[3px]">
        {account ? <Collapsible
          open={!expanded || isMailboxExpanded}
          onOpenChange={setIsMailboxExpanded}
          className="group/mailbox"
        >
          <Tooltip>
            <TooltipTrigger
              render={
                <CollapsibleTrigger
                  aria-label={`邮箱分组：${account.email}`}
                  render={
                    <Button
                      variant="ghost"
                      size="sm"
                      className="mb-2 hidden w-full justify-start gap-2 group-data-[mode=expanded]/navigation:flex"
                    />
                  }
                />
              }
            >
              <span className="min-w-0 flex-1 truncate text-left">{account.email}</span>
              <ChevronRight
                className="shrink-0 transition-transform duration-150 group-data-open/mailbox:rotate-90"
                aria-hidden="true"
              />
            </TooltipTrigger>
            <TooltipContent side="right">{account.email}</TooltipContent>
          </Tooltip>
          <CollapsibleContent>
            <ul className="flex flex-col gap-0.5 group-data-[mode=expanded]/navigation:px-0.5">
              {folders.map((folder) => {
                const Icon = folderIcons[folder.id];
                const isCurrent = folder.id === "inbox";
                const countDescription = folder.count === null
                  ? ""
                  : `${folder.count}${isCurrent ? " 封未读" : " 封邮件"}`;

                return (
                  <li key={folder.id}>
                    <Tooltip>
                      <TooltipTrigger
                        role={isCurrent ? "link" : undefined}
                        render={
                          <Button
                            variant={isCurrent ? "secondary" : "ghost"}
                            render={isCurrent ? <Link href="/inbox" /> : undefined}
                            nativeButton={!isCurrent}
                            disabled={!isCurrent}
                            focusableWhenDisabled
                            aria-current={isCurrent ? "page" : undefined}
                            aria-label={expanded ? undefined : `${folder.label}${countDescription ? ` ${countDescription}` : ""}`}
                            className={cn(
                              "w-full justify-start gap-2.5 group-data-[mode=collapsed]/navigation:justify-center group-data-[mode=collapsed]/navigation:px-0",
                              disabledNavigationClassName,
                            )}
                          />
                        }
                      >
                        <span className="relative shrink-0" aria-hidden="true">
                          <Icon />
                          {isCurrent && folder.count !== null && folder.count > 0 && (
                            <span className="absolute -top-0.5 -right-1 size-1.5 rounded-full bg-primary group-data-[mode=expanded]/navigation:hidden dark:bg-sidebar-primary" />
                          )}
                        </span>
                        <span className={cn("min-w-0 flex-1 truncate text-left", expandedContent)}>
                          {folder.label}
                        </span>
                        {folder.count !== null && (
                          <span className={cn(
                            "tabular-nums",
                            expandedContent,
                          )}>
                            {folder.count}
                            <span className="sr-only">{isCurrent ? " 封未读" : " 封邮件"}</span>
                          </span>
                        )}
                      </TooltipTrigger>
                      <TooltipContent side="right">
                        {folder.label}{countDescription ? ` · ${countDescription}` : ""}
                      </TooltipContent>
                    </Tooltip>
                  </li>
                );
              })}
            </ul>
          </CollapsibleContent>
        </Collapsible> : <p className="px-2 text-xs text-muted-foreground">尚未连接邮箱</p>}
      </nav>
      {account && <div className="mt-auto shrink-0 p-1">
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                variant="ghost"
                disabled
                focusableWhenDisabled
                aria-label={`${account.name} ${account.email}，切换账户`}
                aria-description="当前账户，切换账户"
                className={cn(
                  "h-12 min-w-0 w-full justify-center gap-2 p-1 text-left group-data-[mode=expanded]/navigation:justify-start",
                  disabledNavigationClassName,
                )}
              />
            }
          >
            <Avatar aria-hidden="true">
              <AvatarFallback>{account.name.slice(0, 1)}</AvatarFallback>
            </Avatar>
            <span className={cn("min-w-0 flex-1", expandedContent)}>
              <span className="block truncate text-sm font-medium">{account.name}</span>
              <span className="mt-0.5 block truncate text-xs font-normal text-muted-foreground">
                {account.email}
              </span>
            </span>
            <ChevronsUpDown
              className={cn("shrink-0", expandedContent)}
              aria-hidden="true"
            />
          </TooltipTrigger>
          <TooltipContent side="right" className="max-w-72 break-all">
            {account.name} · {account.email}
          </TooltipContent>
        </Tooltip>
      </div>}
    </>
  );
}
