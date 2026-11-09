"use client";
import {
  Archive,
  ArchiveX,
  Mail,
  MailOpen,
  MoreVertical,
  RotateCcw,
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
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { MailMessage, MessagePatch } from "@/lib/mail/types";
import { cn } from "@/lib/utils";

type Action = {
  label: string;
  icon: LucideIcon;
  patch: MessagePatch;
  disabled?: boolean;
};
function ActionButton({
  action,
  pending,
  mutate,
  collapsible,
}: {
  action: Action;
  pending: boolean;
  mutate: (patch: MessagePatch) => void;
  collapsible?: boolean;
}) {
  const Icon = action.icon;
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
          aria-label={action.label}
          disabled={pending || action.disabled}
          onClick={() => mutate(action.patch)}
        >
          <Icon aria-hidden="true" />
        </Button>
      </TooltipTrigger>
      <TooltipContent side="bottom">{action.label}</TooltipContent>
    </Tooltip>
  );
}
export function MailToolbar({
  search,
  message,
  pending,
  mutate,
}: {
  search: ReactNode;
  message: MailMessage | null;
  pending: boolean;
  mutate: (patch: MessagePatch) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [layout, setLayout] = useState<"narrow" | "compact" | "wide">("narrow");
  useEffect(() => {
    if (!ref.current) return;
    const observer = new ResizeObserver(([entry]) =>
      setLayout(
        entry.contentRect.width < 400
          ? "narrow"
          : entry.contentRect.width < 704
            ? "compact"
            : "wide",
      ),
    );
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const archive: Action =
    message?.folder === "trash"
      ? { label: "恢复邮件", icon: RotateCcw, patch: { restore: true } }
      : {
          label: "归档邮件",
          icon: Archive,
          patch: { moveTo: "archive" },
          disabled: message?.folder === "archive",
        };
  const junk: Action = {
    label: message?.folder === "spam" ? "移回收件箱" : "移至垃圾邮件",
    icon: ArchiveX,
    patch: { moveTo: message?.folder === "spam" ? "inbox" : "spam" },
    disabled: message?.folder === "trash",
  };
  const trash: Action = {
    label: "移至垃圾箱",
    icon: Trash2,
    patch: { moveTo: "trash" },
    disabled: message?.folder === "trash",
  };
  const states: Action[] = [
    {
      label: message?.unread ? "标记为已读" : "标记为未读",
      icon: message?.unread ? MailOpen : Mail,
      patch: { read: !!message?.unread },
    },
    {
      label: message?.starred ? "移除星标" : "添加星标",
      icon: Star,
      patch: { starred: !message?.starred },
    },
  ];
  const disabled = pending || !message;
  function item(action: Action) {
    const Icon = action.icon;
    return (
      <DropdownMenuItem
        key={action.label}
        disabled={disabled || action.disabled}
        onClick={() => mutate(action.patch)}
      >
        <Icon aria-hidden="true" />
        {action.label}
      </DropdownMenuItem>
    );
  }
  return (
    <div
      ref={ref}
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
          <ActionButton action={archive} pending={disabled} mutate={mutate} />
          <ActionButton
            action={junk}
            pending={disabled}
            mutate={mutate}
            collapsible
          />
          <ActionButton action={trash} pending={disabled} mutate={mutate} />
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
                  render={
                    <DropdownMenuTrigger
                      render={
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="更多邮件操作"
                          disabled={!message || pending}
                        />
                      }
                    />
                  }
                >
                  <MoreVertical aria-hidden="true" />
                </TooltipTrigger>
                <TooltipContent side="bottom">更多邮件操作</TooltipContent>
              </Tooltip>
              <DropdownMenuContent
                align="end"
                sideOffset={8}
                aria-label="更多邮件操作"
                className="w-48"
              >
                {layout !== "wide" && (
                  <>
                    <DropdownMenuGroup aria-label="邮件处理">
                      {(layout === "narrow"
                        ? [archive, junk, trash]
                        : [junk]
                      ).map(item)}
                    </DropdownMenuGroup>
                    <DropdownMenuSeparator />
                  </>
                )}
                <DropdownMenuGroup aria-label="邮件状态">
                  {states.map(item)}
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </div>
      </div>
    </div>
  );
}
