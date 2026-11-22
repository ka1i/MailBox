"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { FieldGroup } from "@/components/ui/field";
import { replaceImapCredentialAction, saveImapConnectionAction, testImapConnectionAction, type ImapFormState } from "@/lib/imap/actions";
import type { ConnectionSummary } from "@/lib/imap/types";
import type { MailboxSummary } from "@/lib/mail/types";
import { SensitiveForm } from "./sensitive-form";
import { FormFeedback } from "./form-feedback";

import { ImapFields } from "./imap-fields";

export function ImapConnectionForm({ mailbox, connection }: { mailbox: MailboxSummary; connection?: ConnectionSummary }) {
  const [state, action, pending] = useActionState(async (_previous: ImapFormState, data: FormData) => {
    if (connection) return replaceImapCredentialAction({}, data);
    return data.get("intent") === "test" ? testImapConnectionAction({}, data) : saveImapConnectionAction({}, data);
  }, {});
  const prefix = `imap-${mailbox.id}`;
  return (
    <SensitiveForm action={action} aria-label={`${connection ? "更新 IMAP 授权码" : "连接 IMAP"}：${mailbox.address}`} className="w-full max-w-[560px]">
      <FieldGroup>
        <input type="hidden" name={connection ? "connectionId" : "mailboxId"} value={connection?.id ?? mailbox.id} />
        <ImapFields address={mailbox.address} prefix={prefix} pending={pending} credentialOnly={!!connection} feedback={state} />
        <p className="text-xs leading-relaxed text-muted-foreground">{connection ? "授权码在操作后清空，不会回显已保存的授权码。" : "授权码在操作后清空。测试连接不会保存，连接邮箱时需重新输入。"}</p>
        <FormFeedback state={state} />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="intent" value="save" disabled={pending}>{pending ? "正在连接…" : connection ? "更新授权码并连接" : "连接邮箱"}</Button>
          {!connection && <Button type="submit" name="intent" value="test" variant="outline" disabled={pending}>测试连接</Button>}
        </div>
      </FieldGroup>
    </SensitiveForm>
  );
}
