"use client";
import { useActionState, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import {
  Field,
  FieldError,
  FieldGroup,
  FieldLabel,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { verifyLoginAction } from "@/lib/auth/actions";
export function TwoFactorForm() {
  const [state, action, pending] = useActionState(verifyLoginAction, {});
  const [recovery, setRecovery] = useState(false);
  return (
    <div className="space-y-8">
      <header className="space-y-3 text-center">
        <h1 className="text-2xl font-semibold tracking-tight">两步验证</h1>
        <p className="text-sm leading-relaxed text-muted-foreground">
          {recovery
            ? "输入一个尚未使用的恢复码。"
            : "输入身份验证器中的 6 位验证码。"}
        </p>
      </header>
      <form action={action}>
        <FieldGroup className="gap-6">
          {recovery && <input type="hidden" name="recovery" value="on" />}
          <Field>
            <FieldLabel htmlFor="verification-code">
              {recovery ? "恢复码" : "验证码"}
            </FieldLabel>
            <Input
              key={String(recovery)}
              id="verification-code"
              name="code"
              className="h-10 px-3 md:text-sm"
              autoComplete="one-time-code"
              inputMode={recovery ? "text" : "numeric"}
              placeholder={recovery ? "请输入恢复码" : "请输入 6 位验证码"}
              maxLength={recovery ? 30 : 6}
              pattern={recovery ? undefined : "[0-9]{6}"}
              required
              autoFocus
            />
          </Field>
          {state.error && <FieldError>{state.error}</FieldError>}
          <Button type="submit" className="h-10 text-sm" disabled={pending}>
            {pending ? "正在验证…" : "验证并登录"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            disabled={pending}
            onClick={() => setRecovery(!recovery)}
          >
            {recovery ? "使用身份验证器" : "使用恢复码"}
          </Button>
          <Link
            href="/login"
            className="text-center text-sm text-muted-foreground underline underline-offset-4"
          >
            返回登录
          </Link>
        </FieldGroup>
      </form>
    </div>
  );
}
