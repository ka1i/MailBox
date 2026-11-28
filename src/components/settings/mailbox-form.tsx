"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { renameMailboxAction } from "@/lib/auth/account-actions";
import type { MailboxSummary } from "@/lib/mail/types";
import { FormFeedback } from "./form-feedback";

export function MailboxForm({ mailbox }: { mailbox: MailboxSummary }) {
  const [state, action, pending] = useActionState(renameMailboxAction, {});
  return <form action={action} aria-label={`编辑邮箱：${mailbox.address}`} className="max-w-sm">
    <FieldGroup>
      <input type="hidden" name="mailboxId" value={mailbox.id} />
      <p className="break-all text-sm font-medium">{mailbox.address}</p>
      <Field>
        <FieldLabel htmlFor={`mailbox-name-${mailbox.id}`}>显示名称</FieldLabel>
        <Input id={`mailbox-name-${mailbox.id}`} name="name" defaultValue={state.draft?.name ?? mailbox.name ?? ""} placeholder="例如：工作邮箱" readOnly={pending} maxLength={80} />
      </Field>
      <FormFeedback state={state} />
      <Button type="submit" disabled={pending} variant="outline">{pending ? "正在保存…" : "保存名称"}</Button>
    </FieldGroup>
  </form>;
}
