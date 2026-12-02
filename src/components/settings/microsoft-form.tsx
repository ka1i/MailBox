"use client";
import { useActionState, useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { beginMicrosoftAuthorizationAction } from "@/lib/imap/actions";
import type { MicrosoftAccountType } from "@/lib/imap/microsoft-oauth";
import { FormFeedback } from "./form-feedback";
import { MicrosoftDeviceAuthorization } from "./microsoft-device-authorization";
import type { ImapFormState, MicrosoftAuthorizationFormState } from "@/lib/imap/actions";

export function MicrosoftForm({ configured, mailboxId, connectionId, accountType = "personal", mailboxAddress = "" }: { configured: boolean; mailboxId?: string; connectionId?: string; accountType?: MicrosoftAccountType; mailboxAddress?: string }) {
  const [address,setAddress]=useState("");
  const [name,setName]=useState("");
  const [login,setLogin]=useState<string | null>(null);
  const [state,action,pending]=useActionState<MicrosoftAuthorizationFormState, FormData>(beginMicrosoftAuthorizationAction,{status:"idle"});
  const [finished,setFinished]=useState<{id:string;feedback:ImapFormState} | null>(null);
  const onFinish=useCallback((id:string,feedback:ImapFormState)=>setFinished({id,feedback}),[]);
  const authorization=state.status === "pending" && finished?.id !== state.authorization.authorizationId ? state.authorization : null;
  if (authorization) return <MicrosoftDeviceAuthorization key={authorization.authorizationId} authorization={authorization} onFinish={onFinish}/>;
  const organization = accountType === "organization";
  return <form action={action} aria-label={organization ? "连接 Exchange" : "连接 Outlook"} className="w-full">
    <FieldGroup>
      {!configured && <p role="status" className="rounded-lg bg-muted p-3 text-sm leading-relaxed">当前发行版尚未配置 Microsoft 连接，请联系项目维护者。</p>}
      <input type="hidden" name="kind" value={connectionId ? "reauthorize" : mailboxId ? "connect" : "add"}/>
      {!connectionId && <input type="hidden" name="accountType" value={accountType}/>}
      {connectionId && <input type="hidden" name="connectionId" value={connectionId}/>}
      {mailboxId && <input type="hidden" name="mailboxId" value={mailboxId}/>}
      {!mailboxId && !connectionId && <>
        <Field><FieldLabel htmlFor="microsoft-address">邮箱地址</FieldLabel><Input id="microsoft-address" name="address" value={address} onChange={event=>setAddress(event.target.value)} type="text" inputMode="email" autoCapitalize="none" autoComplete="email" autoFocus placeholder={organization ? "name@company.com" : "name@outlook.com"} maxLength={254} required readOnly={pending}/></Field>
        <Field><div className="flex items-center gap-1"><FieldLabel htmlFor="microsoft-name">显示名称</FieldLabel><span className="text-sm text-muted-foreground">（可选）</span></div><Input id="microsoft-name" name="name" value={name} onChange={event=>setName(event.target.value)} placeholder={organization ? "例如：工作邮箱" : "例如：个人邮箱"} maxLength={80} readOnly={pending}/></Field>
      </>}
      {organization && !connectionId && <Field><FieldLabel htmlFor="microsoft-login">组织登录名</FieldLabel><Input id="microsoft-login" name="login" value={login ?? (mailboxId ? mailboxAddress : address)} onChange={event=>setLogin(event.target.value)} type="text" autoCapitalize="none" autoComplete="username" required maxLength={1024} readOnly={pending}/><p className="text-xs leading-relaxed text-muted-foreground">可与邮箱地址不同，请填写组织分配的登录名（UPN）。</p></Field>}
      <p className="text-sm leading-relaxed text-muted-foreground">{organization ? "适用于 Microsoft 365 / Exchange Online 企业或学校邮箱。组织需要允许邮箱访问并启用 IMAP。自建 Exchange 可通过其他邮箱尝试 IMAP 连接。" : "使用你的 Outlook / Hotmail 账户登录。请先在 Outlook 设置的“转发和 IMAP”中启用 IMAP。"}</p>
      <FormFeedback state={state.status === "error" ? {error:state.error} : finished?.feedback ?? {}}/>
      <Button type="submit" disabled={!configured || pending}>{pending ? "正在获取验证码…" : organization ? "登录企业邮箱" : "登录 Outlook"}</Button>
      <p className="text-xs leading-relaxed text-muted-foreground">获取验证码后，在微软页面登录。收信连接验证成功后才保存。</p>
    </FieldGroup>
  </form>;
}
