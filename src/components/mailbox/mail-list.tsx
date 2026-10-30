import { Paperclip } from "lucide-react";
import type { MailMessage } from "@/lib/mail/types";
import { cn } from "@/lib/utils";

export function MailList({
  messages,
  selectedId,
  onSelect,
}: {
  messages: MailMessage[];
  selectedId: string;
  onSelect: (id: string) => void;
}) {
  const unreadCount = messages.filter((message) => message.unread).length;

  return (
    <section
      aria-labelledby="inbox-heading"
      className="flex min-h-0 min-w-0 w-(--mail-list-width) shrink-0 flex-col border-r"
    >
      <div
        data-mail-scroll="list"
        role="region"
        aria-label={`邮件列表，${unreadCount} 封未读`}
        tabIndex={0}
        className="mailbox-scrollbar relative min-h-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-inset"
      >
        <ol className="divide-y divide-border">
          {messages.map((message) => {
            const selected = message.id === selectedId;
            const secondaryTextClassName = selected
              ? "text-foreground/60"
              : "text-muted-foreground";

            return (
              <li
                key={message.id}
                className={cn("relative min-w-0 transition-colors duration-150", selected ? "bg-accent/80" : "hover:bg-muted/50")}
              >
                {selected && (
                  <span className="absolute inset-y-0 left-0 w-0.5 bg-primary dark:bg-sidebar-primary" aria-hidden="true" />
                )}
                <article className="relative min-h-25 min-w-0 px-4 py-2.5">
                  <button
                    type="button"
                    aria-label={`${message.unread ? "未读，" : ""}${message.sender.name}，${message.subject}`}
                    aria-current={selected ? "true" : undefined}
                    aria-controls="mail-reader"
                    onClick={() => onSelect(message.id)}
                    className="absolute inset-0 z-10 w-full cursor-pointer outline-none transition-colors duration-150 focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-inset active:bg-muted/30"
                  />
                  {message.unread && (
                    <span className="absolute top-5 left-1.5 size-1.5 -translate-y-1/2 rounded-full bg-primary dark:bg-sidebar-primary">
                      <span className="sr-only">未读</span>
                    </span>
                  )}
                  <div className="flex items-center gap-2">
                    <span className={cn("min-w-0 flex-1 truncate text-sm leading-5", message.unread ? "font-semibold" : "font-medium")}>
                      {message.sender.name}
                    </span>
                    {!!message.attachments?.length && (
                      <span className={cn("inline-flex shrink-0", secondaryTextClassName)}>
                        <Paperclip className="size-3.5" aria-hidden="true" />
                        <span className="sr-only">包含 {message.attachments.length} 个附件</span>
                      </span>
                    )}
                    <time dateTime={message.timestamp} className={cn("shrink-0 text-xs tabular-nums", secondaryTextClassName)}>
                      {message.displayTime}
                    </time>
                  </div>
                  <h2 className={cn("mt-0.5 truncate text-sm leading-5", message.unread ? "font-semibold" : "font-medium")}>
                    {message.subject}
                  </h2>
                  <p className={cn("mt-0.5 line-clamp-2 text-[13px] leading-[18px] [overflow-wrap:anywhere]", secondaryTextClassName)}>
                    {message.preview}
                  </p>
                </article>
              </li>
            );
          })}
        </ol>
        <p className="border-t px-4 py-5 text-center text-xs text-muted-foreground tabular-nums">
          {messages.length} 封邮件，{unreadCount} 封未读
        </p>
      </div>
    </section>
  );
}
