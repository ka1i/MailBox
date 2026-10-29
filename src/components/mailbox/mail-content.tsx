"use client";

import { useState } from "react";
import { MailList } from "@/components/mailbox/mail-list";
import { MailReader } from "@/components/mailbox/mail-reader";
import type { MailMessage } from "@/lib/mail/types";

export function MailContent({
  messages,
  initialSelectedId,
}: {
  messages: MailMessage[];
  initialSelectedId: string;
}) {
  const [selectedId, setSelectedId] = useState(initialSelectedId);
  const selectedMessage = messages.find((message) => message.id === selectedId)
    ?? messages[0];

  if (!selectedMessage) return <p role="status" className="p-6 text-sm text-muted-foreground">还没有邮件</p>;

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      <p role="status" className="sr-only">
        当前邮件：{selectedMessage.subject}
      </p>
      <MailList
        messages={messages}
        selectedId={selectedMessage.id}
        onSelect={setSelectedId}
      />
      <MailReader
        key={selectedMessage.id}
        message={selectedMessage}
      />
    </div>
  );
}
