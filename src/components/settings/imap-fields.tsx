"use client";

import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";
import { passwordProvider, passwordProviders as providers, type MailProviderId } from "./mail-providers";

/** Suggestions follow the address until each independent field is edited.
 * Server fields stay mounted in the disclosure so native validation and FormData
 * retain them. Only ordinary configuration is collapsed; credentials never are.
 */
export function ImapFields({ address, prefix, pending, credentialOnly = false, providerId, feedback, children }: {
  address: string; prefix: string; pending: boolean; credentialOnly?: boolean; providerId?: MailProviderId;
  feedback?: { error?: string }; children?: ReactNode;
}) {
  const providerRef = useRef<HTMLSelectElement>(null);
  const serverSettings = useRef<HTMLDetailsElement>(null);
  const hostRef = useRef<HTMLInputElement>(null);
  const [chosenProvider, setChosenProvider] = useState<string | null>(providerId ?? null);
  const [editedHost, setEditedHost] = useState<string | null>(null);
  const [editedLogin, setEditedLogin] = useState<string | null>(null);
  const normalized = address.trim().toLowerCase();
  const provider = passwordProvider(normalized, chosenProvider);
  useLayoutEffect(() => {
    // React action forms reset native controls. Keep the select's reset default
    // aligned with the current draft, without cancelling password clearing.
    for (const option of providerRef.current?.options ?? []) {
      option.defaultSelected = option.value === provider.id;
    }
  }, [provider.id]);
  useLayoutEffect(() => {
    // The existing action contract has no field codes. A failed request reveals
    // configuration conservatively, without coupling UI logic to error wording.
    if (feedback?.error && serverSettings.current) {
      serverSettings.current.open = true;
      hostRef.current?.focus();
    }
  }, [feedback]);
  return <>
    <Field>
      <FieldLabel htmlFor={`${prefix}-password`}>授权码或应用密码</FieldLabel>
      <Input id={`${prefix}-password`} name="password" type="password" autoComplete="new-password" required maxLength={4096} readOnly={pending} aria-describedby={provider.id === "icloud" ? `${prefix}-password-help` : undefined} />
      {provider.id === "icloud" && <p id={`${prefix}-password-help`} className="text-xs leading-relaxed text-muted-foreground">请使用 Apple 账户生成的 App 专用密码。登录名通常为邮箱 @ 前的部分；若连接失败，也可尝试完整邮箱地址。</p>}
    </Field>
    {children}
    {!credentialOnly && <details ref={serverSettings} open={provider.id === "other" ? true : undefined} className="text-sm" onInvalidCapture={(event) => {
      const field = event.target;
      if (!(field instanceof HTMLInputElement)) return;
      // Keep native validation uncancelled so the browser explains the error.
      // Reveal before its interactive validation focuses the first bad field;
      // later invalid events must not move focus to another control.
      if (field.form?.querySelector(":invalid") === field) {
        if (serverSettings.current) serverSettings.current.open = true;
        field.focus();
      }
    }}>
      <summary className="w-fit cursor-pointer rounded py-1 font-medium outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">服务器设置</summary>
      <div className="space-y-4 pt-4">
        {!providerId && <Field>
          <FieldLabel htmlFor={`${prefix}-provider`}>服务商</FieldLabel>
          <select ref={providerRef} id={`${prefix}-provider`} value={provider.id} disabled={pending} className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring" onChange={(event) => setChosenProvider(event.target.value)}>
            {providers.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </select>
        </Field>}
        <Field>
          <FieldLabel htmlFor={`${prefix}-host`}>服务器主机名</FieldLabel>
          <Input ref={hostRef} id={`${prefix}-host`} name="host" value={editedHost ?? provider.host} onChange={(event) => setEditedHost(event.target.value)} placeholder="例如：imap.example.com" autoCapitalize="none" autoComplete="off" required maxLength={253} readOnly={pending} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${prefix}-login`}>远程登录名</FieldLabel>
          <Input id={`${prefix}-login`} name="login" value={editedLogin ?? (provider.id === "icloud" ? normalized.split("@")[0] : normalized)} onChange={(event) => setEditedLogin(event.target.value)} placeholder="远程邮箱账号" autoCapitalize="none" autoComplete="username" required maxLength={1024} readOnly={pending} />
        </Field>
        <p className="text-xs leading-relaxed text-muted-foreground">服务器为可编辑建议，仍须符合服务器白名单。使用 TLS 安全连接，端口 993。远程登录名可与此邮箱地址不同。</p>
      </div>
    </details>}
  </>;
}
