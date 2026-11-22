"use client";

import { useState, type ReactNode } from "react";
import { Input } from "@/components/ui/input";
import { Field, FieldLabel } from "@/components/ui/field";

export function ImapFields({ address, prefix, pending, credentialOnly = false, children }: {
  address: string; prefix: string; pending: boolean; credentialOnly?: boolean;
  feedback?: { error?: string }; children?: ReactNode;
}) {
  const [editedHost, setEditedHost] = useState("");
  const [editedLogin, setEditedLogin] = useState(address.trim().toLowerCase());
  return <>
    <Field>
      <FieldLabel htmlFor={`${prefix}-password`}>授权码或应用密码</FieldLabel>
      <Input id={`${prefix}-password`} name="password" type="password" autoComplete="new-password" required maxLength={4096} readOnly={pending} />
    </Field>
    {children}
    {!credentialOnly && <>
      <Field>
        <FieldLabel htmlFor={`${prefix}-host`}>服务器主机名</FieldLabel>
        <Input id={`${prefix}-host`} name="host" value={editedHost} onChange={(event) => setEditedHost(event.target.value)} placeholder="例如：imap.example.com" autoCapitalize="none" autoComplete="off" required maxLength={253} readOnly={pending} />
      </Field>
      <Field>
        <FieldLabel htmlFor={`${prefix}-login`}>远程登录名</FieldLabel>
        <Input id={`${prefix}-login`} name="login" value={editedLogin} onChange={(event) => setEditedLogin(event.target.value)} autoCapitalize="none" autoComplete="username" required maxLength={1024} readOnly={pending} />
      </Field>
      <p className="text-xs leading-relaxed text-muted-foreground">使用 TLS 安全连接，端口 993。远程登录名可与此邮箱地址不同。</p>
    </>}
  </>;
}
