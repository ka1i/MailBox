"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { changePasswordAction } from "@/lib/auth/account-actions";
import { FormFeedback } from "./form-feedback";
import { SensitiveForm } from "./sensitive-form";
export function PasswordForm() {
  const [state, action, pending] = useActionState(changePasswordAction, {});
  return (
    <SensitiveForm action={action} aria-label="修改密码" className="w-full max-w-[560px]">
      <FieldGroup>
        <Field>
          <FieldLabel htmlFor="current-password">当前密码</FieldLabel>
          <Input
            id="current-password"
            name="currentPassword"
            type="password"
            autoComplete="current-password"
            placeholder="请输入当前密码"
            required
            maxLength={128}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="new-password">新密码</FieldLabel>
          <Input
            id="new-password"
            name="newPassword"
            type="password"
            autoComplete="new-password"
            placeholder="请输入新密码"
            required
            minLength={8}
            maxLength={128}
          />
        </Field>
        <Field>
          <FieldLabel htmlFor="confirm-new-password">确认新密码</FieldLabel>
          <Input
            id="confirm-new-password"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            placeholder="请再次输入新密码"
            required
            minLength={8}
            maxLength={128}
          />
        </Field>
        <FormFeedback state={state} />
        <Button type="submit" disabled={pending}>
          {pending ? "正在保存…" : "修改密码并重新登录"}
        </Button>
      </FieldGroup>
    </SensitiveForm>
  );
}
