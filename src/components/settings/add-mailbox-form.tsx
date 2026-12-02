"use client";

import Image from "next/image";
import { ArrowLeft, ChevronRight, Mail } from "lucide-react";
import { mailProviders, type MailProviderId } from "./mail-providers";
import { MicrosoftForm } from "./microsoft-form";
import { useActionState, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { addImapMailboxAction } from "@/lib/imap/actions";
import { SensitiveForm } from "./sensitive-form";
import { ImapFields } from "./imap-fields";
import { FormFeedback } from "./form-feedback";

export function AddMailboxForm({ microsoftConfigured = false }: { microsoftConfigured?: boolean }) {
  const [selected,setSelected]=useState<MailProviderId | null>(null);
  const lastProvider = useRef<MailProviderId | null>(null);
  const providerRows = useRef(new Map<MailProviderId, HTMLButtonElement>());
  useLayoutEffect(() => {
    if (!selected && lastProvider.current) providerRows.current.get(lastProvider.current)?.focus();
  }, [selected]);
  const selectedProvider = mailProviders.find(provider => provider.id === selected);
  if (!selectedProvider) return <section aria-labelledby="add-mailbox-heading" className="space-y-5">
    <header className="space-y-2"><h2 id="add-mailbox-heading" className="text-base font-semibold">添加邮箱</h2><p className="text-sm leading-relaxed text-muted-foreground">选择你的邮箱提供商，验证收信连接后保存。</p></header>
    <div role="group" aria-label="选择邮箱提供商">
    <div className="overflow-hidden rounded-xl border divide-y">
      {mailProviders.map(provider=><button key={provider.id} ref={node => { if (node) providerRows.current.set(provider.id, node); else providerRows.current.delete(provider.id); }} type="button" aria-label={provider.name} onClick={()=>{ lastProvider.current = provider.id; setSelected(provider.id); }} className="flex min-h-14 w-full items-center gap-3 bg-background px-4 py-2.5 text-left text-sm outline-none transition-colors hover:bg-accent active:bg-accent focus-visible:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
        <span className="flex min-w-0 flex-1 items-center"><ProviderBrand id={provider.id}/></span><ChevronRight aria-hidden="true" className="size-4 text-muted-foreground"/>
      </button>)}
    </div>
    </div>
  </section>;
  return <section aria-labelledby="provider-heading" className="space-y-5">
    <Button variant="ghost" onClick={()=>setSelected(null)} className="-ml-2" aria-label="返回提供商"><ArrowLeft aria-hidden="true"/>返回提供商</Button>
    <h2 id="provider-heading" aria-label={selectedProvider.name}><ProviderBrand id={selectedProvider.id}/></h2>
    {selectedProvider.kind === "microsoft" ? <MicrosoftForm configured={microsoftConfigured} accountType={selectedProvider.accountType}/> : <PasswordMailboxForm key={selectedProvider.id} providerId={selectedProvider.id}/>}
  </section>;
}

function PasswordMailboxForm({providerId}: {providerId: MailProviderId}) {
  const [address, setAddress] = useState("");
  const [name, setName] = useState("");
  const [state, action, pending] = useActionState(addImapMailboxAction, {});
  return <SensitiveForm action={action} aria-label="添加邮箱" className="w-full">
    <FieldGroup>
      <Field>
        <FieldLabel htmlFor="mailbox-address">邮箱地址</FieldLabel>
        <Input id="mailbox-address" name="address" type="text" inputMode="email" autoComplete="email" autoFocus value={address} onChange={(event) => setAddress(event.target.value)} placeholder="请输入邮箱地址" readOnly={pending} required maxLength={254} />
      </Field>
      <ImapFields address={address} prefix="add-imap" pending={pending} providerId={providerId} feedback={state}>
      <Field>
        <div className="flex items-center gap-1"><FieldLabel htmlFor="mailbox-name">显示名称</FieldLabel><span className="text-sm text-muted-foreground">（可选）</span></div>
        <Input id="mailbox-name" name="name" value={name} onChange={(event) => setName(event.target.value)} placeholder="例如：工作邮箱" readOnly={pending} maxLength={80} />
      </Field>
      </ImapFields>
      <p className="text-xs leading-relaxed text-muted-foreground">授权码在操作后清空。连接成功后可手动同步邮件。</p>
      <FormFeedback state={state} />
      <Button type="submit" disabled={pending}>{pending ? "正在添加并连接…" : "添加并连接"}</Button>
    </FieldGroup>
  </SensitiveForm>;
}

function ProviderBrand({id}: {id: MailProviderId}) {
  if (id === "icloud") return <span className="flex items-center gap-2.5"><Image src="/mail-providers/icloud.png" width={42} height={27} className="h-6 w-auto" alt=""/><span className="text-xl font-medium tracking-tight">iCloud</span></span>;
  if (id === "exchange") return <span className="text-lg font-medium tracking-tight text-[#0067b8] dark:text-[#55b6ff]">Microsoft Exchange</span>;
  if (id === "outlook") return <span className="flex items-center gap-2.5"><Image src="/mail-providers/outlook.svg" width={36} height={36} className="size-7" alt=""/><span className="text-xl font-medium tracking-tight">Outlook.com</span></span>;
  if (id === "netease163" || id === "netease126") return <><Image src={`/mail-providers/${id}.png`} width={id === "netease163" ? 142 : 146} height={31} alt="" className="h-6 w-auto dark:hidden"/><Image src={`/mail-providers/${id}-dark.png`} width={id === "netease163" ? 142 : 146} height={31} alt="" className="hidden h-6 w-auto dark:block"/></>;
  if (id === "qq") return <Image src="/mail-providers/qq.png" width={149} height={34} alt="" className="h-7 w-auto"/>;
  return <span className="flex items-center gap-3 text-base"><Mail aria-hidden="true" className="size-7 text-muted-foreground"/>其他邮箱</span>;
}
