"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeft, Mail, Plus } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { MailboxSummary } from "@/lib/mail/types";
import type { ConnectionSummary } from "@/lib/imap/types";
import { AddMailboxForm } from "./add-mailbox-form";
import { MailboxForm } from "./mailbox-form";
import { ImapConnectionForm } from "./imap-connection-form";
import { MicrosoftForm } from "./microsoft-form";
import { microsoftMessages } from "@/lib/imap/microsoft-feedback";
import { ImapSyncControls } from "./imap-sync-controls";

export function MailboxSettings({ mailboxes, connections, pendingRebuildIds, microsoftConfigured = false }: {
  mailboxes: MailboxSummary[];
  connections: ConnectionSummary[];
  pendingRebuildIds: string[];
  microsoftConfigured?: boolean;
}) {
  const params = useSearchParams();
  const router = useRouter();
  const adding = params.has("add") || !mailboxes.length;
  const mailbox = mailboxes.find((item) => item.id === params.get("mailbox")) ?? mailboxes[0];
  const connection = connections.find((item) => item.mailboxId === mailbox?.id);
  return <div className="space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-4">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold">邮箱管理</h1>
        <p className="text-sm text-muted-foreground">管理邮箱账号与收信连接。</p>
      </div>
      {mailboxes.length > 0 && (adding ? (
        <Link href={`/settings/mailboxes?mailbox=${mailbox.id}`} className={cn(buttonVariants({ variant: "ghost" }), "min-h-11 text-sm")}>
          <ArrowLeft aria-hidden="true" />返回已添加的邮箱
        </Link>
      ) : (
        <Link href="/settings/mailboxes?add=1" className={cn(buttonVariants({ variant: "outline" }), "min-h-11 text-sm")}>
          <Plus aria-hidden="true" />添加邮箱
        </Link>
      ))}
    </header>
    {params.get("microsoft") === "connected" ? <p role="status" className="text-sm">Microsoft 已授权，收信连接已保存。</p> : params.get("microsoft") && <p role="alert" className="text-sm text-destructive">{microsoftMessages[params.get("microsoft")!] ?? microsoftMessages.oauth_unavailable}</p>}
    {adding ? <div className="w-full max-w-[560px]"><AddMailboxForm microsoftConfigured={microsoftConfigured} /></div> : mailbox && (
      <div className="grid min-w-0 gap-6 @min-[720px]/settings:grid-cols-[208px_minmax(0,1fr)]">
        <div className="space-y-2 @min-[720px]/settings:hidden">
          <label htmlFor="mailbox-selector" className="text-sm font-medium">选择邮箱账号</label>
          <select id="mailbox-selector" value={mailbox.id} onChange={(event) => router.push(`/settings/mailboxes?mailbox=${event.target.value}`)} className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
            {mailboxes.map((item) => <option key={item.id} value={item.id}>{item.name ? `${item.name}（${item.address}）` : item.address}</option>)}
          </select>
        </div>
        <nav aria-label="邮箱账号" className="hidden min-w-0 space-y-1 self-start @min-[720px]/settings:block">
          {mailboxes.map((item) => {
            const connected = connections.some((entry) => entry.mailboxId === item.id && entry.connected);
            const selected = mailbox.id === item.id;
            return <Link key={item.id} href={`/settings/mailboxes?mailbox=${item.id}`} aria-current={selected ? "page" : undefined} className={cn("flex min-w-0 items-start gap-2 rounded-md px-3 py-3 text-sm outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring", selected && "bg-secondary text-secondary-foreground")}>
              <Mail aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
              <span className="min-w-0 space-y-1 [overflow-wrap:anywhere]">
                <span className="block font-medium">{item.name || item.address}</span>
                {item.name && <span className="block text-xs text-muted-foreground">{item.address}</span>}
                <span className="block text-xs text-muted-foreground">{connected ? "已连接收信" : "尚未连接收信"}</span>
              </span>
            </Link>;
          })}
        </nav>
        <div className="min-w-0">
          <MailboxDetail microsoftConfigured={microsoftConfigured} key={mailbox.id} mailbox={mailbox} connection={connection} rebuildRequired={!!connection && pendingRebuildIds.includes(connection.id)} />
        </div>
      </div>
    )}
  </div>;
}

function MailboxDetail({ mailbox, connection, rebuildRequired, microsoftConfigured }: {
  mailbox: MailboxSummary;
  connection?: ConnectionSummary;
  rebuildRequired: boolean;
  microsoftConfigured: boolean;
}) {
  const [editingCredential, setEditingCredential] = useState(false);
  const [connectionMethod, setConnectionMethod] = useState("password");
  return <div className="space-y-6">
    <header aria-label="账号信息" className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="break-all text-base font-semibold">{mailbox.name || mailbox.address}</h2>
        <span className="rounded bg-muted px-2 py-1 text-xs">{connection?.connected ? "已连接收信" : "尚未连接收信"}</span>
      </div>
      {mailbox.name && <p className="break-all text-sm text-muted-foreground">{mailbox.address}</p>}
      <details className="text-sm">
        <summary className="w-fit cursor-pointer rounded py-1 text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">修改显示名称</summary>
        <div className="pt-3"><MailboxForm mailbox={mailbox} /></div>
      </details>
    </header>
    <section aria-label={`IMAP：${mailbox.address}`} className="space-y-5 border-t pt-5">
      <h3 className="text-sm font-semibold">{connection ? "收信状态" : "设置收信"}</h3>
      {!connection && <>
        <p role="status" className="text-sm">此邮箱尚未连接收信。</p>
        <div className="max-w-[560px] space-y-4">
          <label className="block space-y-2 text-sm font-medium"><span>连接方式</span><select aria-label="连接方式" value={connectionMethod} onChange={event=>setConnectionMethod(event.target.value)} className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <option value="password">IMAP 授权码或应用密码</option><option value="personal">Outlook.com 个人邮箱</option><option value="organization">Microsoft 365 / Exchange Online</option>
          </select></label>
          {connectionMethod === "password" ? <ImapConnectionForm mailbox={mailbox}/> : <MicrosoftForm key={connectionMethod} configured={microsoftConfigured} mailboxId={mailbox.id} mailboxAddress={mailbox.address} accountType={connectionMethod === "organization" ? "organization" : "personal"}/>}
        </div>
      </>}
      {connection && <>
        <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-sm [overflow-wrap:anywhere]">
          <dt className="text-muted-foreground">状态</dt><dd>{connection.connected ? "已连接" : "未连接"}</dd>
          <dt className="text-muted-foreground">最近成功同步</dt><dd>{connection.lastSuccessAt ? new Date(connection.lastSuccessAt).toLocaleString("zh-CN", { timeZone: "Asia/Shanghai" }) : "尚未同步"}</dd>
        </dl>
        <ImapSyncControls key={`${connection.id}:${connection.configVersion}`} connection={connection} mailboxAddress={mailbox.address} rebuildRequired={rebuildRequired} />
        <div className="space-y-4 border-t pt-5">
          <h3 className="text-sm font-semibold">连接设置</h3>
          <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-5 gap-y-2 text-sm [overflow-wrap:anywhere]">
            <dt className="text-muted-foreground">服务器</dt><dd>{connection.host}</dd>
            <dt className="text-muted-foreground">远程登录名</dt><dd>{connection.login}</dd>
            <dt className="text-muted-foreground">安全连接</dt><dd>TLS · 端口 993</dd>
          </dl>
        <div className="space-y-3">
          {connection.authType === "microsoft_oauth" ? <MicrosoftForm configured={microsoftConfigured} connectionId={connection.id} accountType={connection.microsoftAccountType}/> : <>
            <Button variant="outline" onClick={() => setEditingCredential(!editingCredential)} aria-expanded={editingCredential}>{editingCredential ? "取消更新" : connection.connected ? "更新授权码" : "重新连接"}</Button>
            {editingCredential && <div className="space-y-3">
              <p className="text-sm text-muted-foreground">已保存的主机和登录名不能修改。输入新授权码以连接同一账号。</p>
              <ImapConnectionForm mailbox={mailbox} connection={connection} />
            </div>}
          </>}
        </div>
        </div>
      </>}
    </section>
  </div>;
}
