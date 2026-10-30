"use client";

import { useActionState, useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldError, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { loginAction, setupAction } from "@/lib/auth/actions";
import type { AuthFormState } from "@/lib/auth/types";
import { parseAuthForm } from "@/lib/auth/validation";

export function AuthForm({ mode }: { mode: "setup" | "login" }) {
  const setup = mode === "setup";
  const [state, action, pending] = useActionState(setup ? setupAction : loginAction, {});
  const [values, setValues] = useState({ username: "", password: "", confirmPassword: "" });
  const [clientErrors, setClientErrors] = useState<AuthFormState["fieldErrors"]>();
  const errors = clientErrors ?? state.fieldErrors;

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    const { fieldErrors } = parseAuthForm(new FormData(event.currentTarget), mode);
    setClientErrors(fieldErrors);
    if (!fieldErrors) return;

    event.preventDefault();
    const input = event.currentTarget.elements.namedItem(Object.keys(fieldErrors)[0]);
    if (input instanceof HTMLElement) input.focus();
  }

  function handleChange(event: FormEvent<HTMLFormElement>) {
    if (!errors) return;
    setClientErrors(parseAuthForm(new FormData(event.currentTarget), mode).fieldErrors ?? {});
  }

  return (
    <form
      action={action}
      noValidate
      onSubmit={handleSubmit}
      onChange={handleChange}
      aria-label={setup ? "创建本地账户" : "登录本地账户"}
    >
      <FieldGroup className="gap-6">
        <Field data-invalid={Boolean(errors?.username)}>
          <FieldLabel htmlFor="username" className="text-sm">用户名</FieldLabel>
          <Input
            className="h-10 px-3 md:text-sm"
            id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false}
            placeholder="请输入用户名"
            value={values.username} onChange={(event) => setValues({ ...values, username: event.target.value })}
            required minLength={3} maxLength={32} pattern="[A-Za-z0-9][A-Za-z0-9._\-]{2,31}"
            aria-invalid={Boolean(errors?.username)} aria-describedby={errors?.username ? "username-error" : undefined}
          />
          {errors?.username && <FieldError id="username-error">{errors.username}</FieldError>}
        </Field>
        <Field data-invalid={Boolean(errors?.password)}>
          <FieldLabel htmlFor="password" className="text-sm">密码</FieldLabel>
          <Input
            className="h-10 px-3 md:text-sm"
            id="password" name="password" type="password" autoComplete={setup ? "new-password" : "current-password"}
            placeholder="请输入密码"
            value={values.password} onChange={(event) => setValues({ ...values, password: event.target.value })}
            required minLength={setup ? 8 : undefined} maxLength={128}
            aria-invalid={Boolean(errors?.password)} aria-describedby={errors?.password ? "password-error" : undefined}
          />
          {errors?.password && <FieldError id="password-error">{errors.password}</FieldError>}
        </Field>
        {setup && (
          <Field data-invalid={Boolean(errors?.confirmPassword)}>
            <FieldLabel htmlFor="confirm-password" className="text-sm">确认密码</FieldLabel>
            <Input
              className="h-10 px-3 md:text-sm"
              id="confirm-password" name="confirmPassword" type="password" autoComplete="new-password"
              placeholder="请再次输入密码"
              value={values.confirmPassword} onChange={(event) => setValues({ ...values, confirmPassword: event.target.value })}
              required minLength={8} maxLength={128}
              aria-invalid={Boolean(errors?.confirmPassword)} aria-describedby={errors?.confirmPassword ? "confirm-password-error" : undefined}
            />
            {errors?.confirmPassword && <FieldError id="confirm-password-error">{errors.confirmPassword}</FieldError>}
          </Field>
        )}
        <Field>
          {state.error && <FieldError>{state.error}</FieldError>}
          <Button type="submit" className="h-10 text-sm" disabled={pending}>
            {pending ? (setup ? "正在创建…" : "正在登录…") : (setup ? "创建账户" : "登录")}
          </Button>
        </Field>
      </FieldGroup>
    </form>
  );
}
