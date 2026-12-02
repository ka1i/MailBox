"use client";

import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { acceptImapRebuildAction, disconnectImapConnectionAction, syncImapBatchAction } from "@/lib/imap/actions";
import type { ConnectionSummary, ImapErrorCode, SyncResult } from "@/lib/imap/types";
import { FormFeedback } from "./form-feedback";

const errors: Record<ImapErrorCode, string> = {
  reauthorization_required: "Microsoft 授权已失效，请重新使用 Microsoft 登录。", oauth_unavailable: "Microsoft 暂时无法刷新授权，请稍后重试。",
  authentication: "认证失败，请更新授权码。", connection: "无法连接服务器，请稍后重试。", tls: "无法验证服务器证书，连接已取消。", timeout: "同步超时，请稍后重试。", invalid_configuration: "配置无效或登录已失效，请刷新并检查主机白名单。", credential_unavailable: "凭据不可用，请更新授权码或检查服务器加密配置。", database: "暂时无法保存同步进度，请重试。",
};
function syncErrorMessage(code: ImapErrorCode, authType: ConnectionSummary["authType"]): string {
  if (authType === "microsoft_oauth") {
    if (code === "authentication") return "Microsoft 邮箱认证失败，请检查登录名和 IMAP 设置并重新登录。";
    if (code === "credential_unavailable") return "Microsoft 凭据不可用，请重新使用 Microsoft 登录，或联系管理员检查服务器加密配置。";
  }
  return errors[code];
}
const skippedLabels = { too_large: "邮件过大", invalid_mime: "邮件格式无效", vanished: "邮件已从服务器移除" };
export function ImapSyncControls({ connection, mailboxAddress, rebuildRequired }: { connection: ConnectionSummary; mailboxAddress: string; rebuildRequired: boolean }) {
  const [result, sync, syncing] = useActionState<SyncResult | null, FormData>(syncImapBatchAction, null);
  const [disconnectState, disconnect, disconnecting] = useActionState(disconnectImapConnectionAction, {});
  const [rebuildState, rebuild, rebuilding] = useActionState(acceptImapRebuildAction, {});
  const pending = syncing || disconnecting || rebuilding;
  const needsRebuild = rebuildRequired;
  return <div className="space-y-4 text-sm">
    <form action={sync} aria-label={`同步 IMAP：${mailboxAddress}`} className="space-y-3">
      <input type="hidden" name="connectionId" value={connection.id} />
      <Button type="submit" disabled={pending || !connection.connected}>{syncing ? "正在同步…" : result?.status === "progress" && result.hasMore ? "继续同步" : "同步一批"}</Button>
      <p className="text-muted-foreground">每次只同步一批收件箱邮件；不会自动继续。已导入邮件的阅读、星标和移动仅保存在 Mailbox。</p>
      {!connection.connected ? <p role="status">连接已断开</p> : syncing ? <p role="status">正在同步…</p> : result?.status === "busy" ? <p role="status">正在同步，请稍后重试。</p> : result?.status === "disconnected" ? <p role="status">连接已断开</p> : result?.status === "failed" ? <p role="alert" className="text-destructive">{syncErrorMessage(result.code, connection.authType)}</p> : result?.status === "progress" ? <div role="status" className="space-y-1">
        <p>已导入 {result.imported} 封，跳过 {result.skipped} 封。</p>
        {Object.entries(result.skippedByReason).map(([reason, count]) => <p key={reason}>{skippedLabels[reason as keyof typeof skippedLabels]}：{count} 封</p>)}
        <p>{result.hasMore ? "扫描进度已保存，可继续同步；本批没有新邮件也可能仍在扫描历史记录。" : "已同步到最新"}</p>
      </div> : connection.lastErrorCode ? <p role="alert" className="text-destructive">{syncErrorMessage(connection.lastErrorCode, connection.authType)}</p> : null}
    </form>
    {needsRebuild && <form action={rebuild} aria-label={`重建 IMAP 索引：${mailboxAddress}`} className="space-y-3 rounded-md border p-3">
      <input type="hidden" name="connectionId" value={connection.id} />
      <p>服务器重新建立了邮件索引。重建索引会保留历史邮件，并重新读取收件箱，可能产生重复副本。</p>
      <label className="flex items-start gap-2"><input type="checkbox" name="confirmRebuild" value="yes" required disabled={pending} className="mt-1" />我了解重建索引可能产生重复副本</label>
      <Button variant="outline" type="submit" disabled={pending || !connection.connected}>{rebuilding ? "正在重建…" : "确认重建索引"}</Button>
    </form>}
    <FormFeedback state={rebuildState} />
    <form action={disconnect} aria-label={`断开 IMAP：${mailboxAddress}`} className="space-y-2">
      <input type="hidden" name="connectionId" value={connection.id} />
      <Button variant="outline" type="submit" disabled={pending || !connection.connected}>{disconnecting ? "正在断开…" : "断开连接"}</Button>
      <p className="text-muted-foreground">断开会删除本地保存的凭据，已导入的邮件仍保留。</p>
      {connection.authType === "microsoft_oauth" && <p className="text-muted-foreground">这不会撤销 Microsoft 账户中的应用授权。</p>}
      <FormFeedback state={disconnectState} />
    </form>
  </div>;
}
