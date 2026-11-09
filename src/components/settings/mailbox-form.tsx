"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { saveMailboxAction } from "@/lib/auth/account-actions";
import type { MailboxSummary } from "@/lib/mail/types";
import { FormFeedback } from "./form-feedback";
export function MailboxForm({ mailbox }: { mailbox?: MailboxSummary }) {
  const [state, action, pending] = useActionState(saveMailboxAction, {});
  return (
    <form
      action={action}
      aria-label={mailbox ? `编辑邮箱：${mailbox.address}` : "添加邮箱"}
      className="max-w-sm"
    >
      <FieldGroup>
        {mailbox ? (
          <>
            <input type="hidden" name="mailboxId" value={mailbox.id} />
            <p className="break-all text-sm font-medium">{mailbox.address}</p>
          </>
        ) : (
          <Field>
            <FieldLabel htmlFor="mailbox-address">邮箱地址</FieldLabel>
            <Input
              id="mailbox-address"
              name="address"
              type="text"
              inputMode="email"
              autoComplete="email"
              defaultValue={state.draft?.address ?? ""}
              placeholder="请输入邮箱地址"
              readOnly={pending}
              required
              maxLength={254}
            />
          </Field>
        )}
        <Field>
          <FieldLabel
            htmlFor={mailbox ? `mailbox-name-${mailbox.id}` : "mailbox-name"}
          >
            显示名称
          </FieldLabel>
          <Input
            id={mailbox ? `mailbox-name-${mailbox.id}` : "mailbox-name"}
            name="name"
            defaultValue={state.draft?.name ?? mailbox?.name ?? ""}
            placeholder="例如：工作邮箱"
            readOnly={pending}
            maxLength={80}
          />
        </Field>
        <FormFeedback state={state} />
        <Button
          type="submit"
          disabled={pending}
          variant={mailbox ? "outline" : "default"}
        >
          {pending ? "正在保存…" : mailbox ? "保存名称" : "添加邮箱"}
        </Button>
      </FieldGroup>
    </form>
  );
}
