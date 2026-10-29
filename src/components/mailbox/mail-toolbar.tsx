"use client";

import {
  Archive,
  ArchiveX,
  Mail,
  MoreVertical,
  Star,
  Trash2,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

type MailAction = { label: string; icon: LucideIcon };

const actions = {
  archive: { label: "归档邮件", icon: Archive },
  junk: { label: "移至垃圾邮件", icon: ArchiveX },
  trash: { label: "删除邮件", icon: Trash2 },
  unread: { label: "标记为未读", icon: Mail },
  star: { label: "添加星标", icon: Star },
} satisfies Record<string, MailAction>;

function MailActionButton({
  action: { label, icon: Icon },
  collapsible = false,
}: {
  action: MailAction;
  collapsible?: boolean;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <span
            className={cn(
              "inline-flex shrink-0",
              collapsible && "hidden @min-[704px]/mail-actions:inline-flex",
            )}
          />
        }
      >
        <Button
          variant="ghost"
          size="icon"
          disabled
          aria-label={label}
        >
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{label}</TooltipContent>
    </Tooltip>
  );
}

function MailActionMenuItem({ action: { label, icon: Icon } }: { action: MailAction }) {
  return (
    <DropdownMenuItem disabled>
      <Icon aria-hidden="true" />
      {label}
    </DropdownMenuItem>
  );
}

export function MailToolbar({ search }: { search: ReactNode }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<"narrow" | "compact" | "wide">("narrow");

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    // The menu is portalled, so it cannot inherit the toolbar's container query.
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      setLayout(width < 400 ? "narrow" : width < 704 ? "compact" : "wide");
    });
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  return (
    <div
      ref={containerRef}
      role="group"
      aria-label="邮件搜索与操作"
      className="@container/mail-actions min-w-0 flex-1"
    >
      <div className="flex items-center gap-3">
        <div
          role="group"
          aria-label="邮件处理"
          className="hidden shrink-0 items-center gap-1 @min-[400px]/mail-actions:flex"
        >
          <MailActionButton action={actions.archive} />
          <MailActionButton action={actions.junk} collapsible />
          <MailActionButton action={actions.trash} />
        </div>
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-3">
          <div className="min-w-0 max-w-60 flex-1">{search}</div>
          <div
            role="group"
            aria-label="更多邮件操作"
            className="flex shrink-0 items-center gap-1"
          >
            <DropdownMenu>
              <Tooltip>
                <TooltipTrigger
                  render={<span className="inline-flex shrink-0" />}
                >
                  <DropdownMenuTrigger
                    disabled
                    render={
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="更多邮件操作"
                      />
                    }
                  >
                    <MoreVertical aria-hidden="true" />
                  </DropdownMenuTrigger>
                </TooltipTrigger>
                <TooltipContent side="bottom">更多邮件操作</TooltipContent>
              </Tooltip>
              <DropdownMenuContent
                align="end"
                sideOffset={8}
                aria-label="更多邮件操作"
                className="w-48 max-w-[calc(100vw-1rem)]"
              >
                {layout !== "wide" && (
                  <>
                    <DropdownMenuGroup aria-label="邮件处理">
                      {(layout === "narrow"
                        ? [actions.archive, actions.junk, actions.trash]
                        : [actions.junk]
                      ).map((action) => (
                        <MailActionMenuItem key={action.label} action={action} />
                      ))}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuGroup aria-label="邮件状态">
                  {[actions.unread, actions.star].map((action) => (
                    <MailActionMenuItem key={action.label} action={action} />
                  ))}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </div>
  );
}
