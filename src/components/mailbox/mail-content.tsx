"use client";
import { MailList } from "./mail-list";
import { MailReader } from "./mail-reader";
import { PaneResizer } from "./pane-resizer";
import type { MailQuery, WorkspaceData } from "@/lib/mail/types";
export function MailContent({
  data,
  pending,
  navigate,
}: {
  data: WorkspaceData;
  pending: boolean;
  navigate: (query: MailQuery) => void;
}) {
  const emptyMessage = data.q
    ? "没有符合搜索条件的邮件"
    : data.unreadOnly
      ? "没有未读邮件"
      : "此文件夹中还没有邮件";
  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <MailList
        emptyMessage={emptyMessage}
        messages={data.messages}
        selectedId={data.selectedMessage?.id || ""}
        onSelect={(message) => navigate({ message })}
        data={data}
        pending={pending}
        navigate={navigate}
      />
      <PaneResizer panel="list" />
      {data.selectedMessage ? (
        <MailReader
          key={data.selectedMessage.id}
          message={data.selectedMessage}
        />
      ) : (
        <section
          id="mail-reader"
          aria-label="邮件阅读区"
          className="m-auto p-8 text-center text-sm text-muted-foreground"
        >
          {emptyMessage}
        </section>
      )}
    </div>
  );
}
