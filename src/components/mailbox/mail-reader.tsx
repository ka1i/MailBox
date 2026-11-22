import { Paperclip } from "lucide-react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import type { MailMessage } from "@/lib/mail/types";

export function MailReader({ message }: { message: MailMessage }) {
  return (
    <section
      id="mail-reader"
      aria-label="邮件阅读区"
      className="@container/reader flex min-h-0 min-w-90 flex-1 flex-col"
    >
      <div
        data-mail-scroll="reader"
        role="region"
        aria-label={`邮件正文：${message.subject}`}
        tabIndex={0}
        className="mailbox-scrollbar relative min-h-0 min-w-0 flex-1 overflow-y-auto overscroll-contain outline-none focus-visible:ring-2 focus-visible:ring-foreground/70 focus-visible:ring-inset"
      >
        <article className="w-full p-3 [overflow-wrap:anywhere]">
          <h2 className="text-[22px] leading-snug font-semibold tracking-tight">
            {message.subject}
          </h2>
          <div className="mt-4 grid grid-cols-[2.5rem_minmax(0,1fr)] items-start gap-x-3 gap-y-1 border-b pb-4 @min-[40rem]/reader:grid-cols-[2.5rem_minmax(0,1fr)_auto]">
            <Avatar size="lg" aria-hidden="true">
              <AvatarFallback>{Array.from(message.sender.name || message.sender.email)[0]}</AvatarFallback>
            </Avatar>
            <address className="min-w-0 text-sm leading-6 not-italic">
              <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                <span className="font-semibold">{message.sender.name}</span>
                <span className="min-w-0 text-xs leading-5 text-muted-foreground [overflow-wrap:anywhere]">
                  &lt;{message.sender.email}&gt;
                </span>
              </div>
              <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                收件人：{(message.to?.length ? message.to : [message.recipient]).map((recipient) => `${recipient.name} <${recipient.email}>`).join("，")}
              </span>
              {!!message.cc?.length && <span className="mt-1 block text-xs leading-5 text-muted-foreground">抄送：{message.cc.map((recipient) => `${recipient.name} <${recipient.email}>`).join("，")}</span>}
            </address>
            <time
              dateTime={message.timestamp}
              className="col-start-2 min-w-0 justify-self-end text-right text-xs leading-5 text-muted-foreground tabular-nums @min-[40rem]/reader:col-start-3 @min-[40rem]/reader:row-start-1 @min-[40rem]/reader:max-w-56"
            >
              {message.displayDate}
            </time>
          </div>
          {message.bodyTruncated && <p role="note" className="mt-5 rounded-md border p-3 text-sm text-muted-foreground">正文过长，以下内容已截断。请在原邮箱中查看完整邮件。</p>}
          <div className="max-w-[75ch] space-y-5 pt-6 text-base leading-[1.75]">
            {message.body.map((paragraph, index) => (
              <p key={index} className="whitespace-pre-wrap">{paragraph}</p>
            ))}
          </div>
          {message.links && (
            <div className="mt-6 space-y-3 text-sm leading-6">
              {message.links
                .filter((link) => /^https?:\/\//i.test(link.href))
                .map((link) => (
                  <p key={link.href}>
                    <span className="mb-1 block text-muted-foreground">
                      {link.label}
                    </span>
                    <a
                      href={link.href}
                      target="_blank"
                      rel="noreferrer"
                      className="rounded-sm underline decoration-primary underline-offset-4 transition-colors duration-150 hover:text-muted-foreground focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-foreground"
                    >
                      {link.href}
                      <span className="sr-only">（在新标签页打开）</span>
                    </a>
                  </p>
                ))}
            </div>
          )}
          {message.attachments && (
            <section aria-label="邮件附件" className="mt-8 border-t pt-5">
              <h3 className="flex items-center gap-2 text-xs font-medium text-muted-foreground">
                <Paperclip className="size-3.5" aria-hidden="true" />
                附件 · {message.attachments.length}
              </h3>
              <ul className="mt-3 space-y-3">
                {message.attachments.map((attachment, index) => (
                  <li
                    key={`${attachment.name}-${index}`}
                    className="min-w-0 rounded-lg bg-muted/60 px-3 py-3"
                  >
                    <p className="text-sm leading-6 [overflow-wrap:anywhere]">
                      {attachment.name}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground tabular-nums">
                      {attachment.contentType || "未知类型"} · {attachment.size}
                    </p>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </article>
      </div>
    </section>
  );
}
