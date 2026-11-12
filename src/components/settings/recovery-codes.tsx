"use client";

import { useCallback, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type { SettingsState } from "@/lib/auth/account-actions";

const channelName = "mailbox-recovery-codes";

export function notifyRecoveryBatchChanged() {
  if (typeof BroadcastChannel === "undefined") return;
  const channel = new BroadcastChannel(channelName);
  channel.postMessage("changed");
  channel.close();
}

export function RecoveryCodes({ batch, onExpired }: {
  batch: NonNullable<SettingsState["recoveryBatch"]>;
  onExpired: (id: string) => void;
}) {
  const [verification, setVerification] = useState<"checking" | "current" | "unavailable">("checking");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "failed">("idle");
  const requests = useRef<AbortController | null>(null);
  const copyRequest = useRef(0);

  const verify = useCallback(async () => {
    const signal = requests.current?.signal;
    if (!signal || signal.aborted) return false;
    try {
      const response = await fetch("/settings/account/recovery-batch", { cache: "no-store", signal });
      if (!response.ok && response.status !== 401) throw new Error("Batch verification failed");
      const current = response.ok ? (await response.json()).id : null;
      if (signal.aborted) return false;
      if (current !== batch.id) {
        requests.current?.abort();
        onExpired(batch.id);
        return false;
      }
      setVerification("current");
      return true;
    } catch {
      if (!signal.aborted) setVerification("unavailable");
      return false;
    }
  }, [batch.id, onExpired]);

  useLayoutEffect(() => {
    function recheck() {
      requests.current?.abort();
      requests.current = new AbortController();
      setVerification("checking");
      void verify();
    }
    function onVisibilityChange() {
      if (document.visibilityState === "visible") recheck();
    }
    const channel = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel(channelName) : null;
    channel?.addEventListener("message", recheck);
    window.addEventListener("focus", recheck);
    document.addEventListener("visibilitychange", onVisibilityChange);
    recheck();
    return () => {
      requests.current?.abort();
      copyRequest.current += 1;
      channel?.close();
      window.removeEventListener("focus", recheck);
      document.removeEventListener("visibilitychange", onVisibilityChange);
    };
  }, [verify]);

  async function copy() {
    const request = ++copyRequest.current;
    try {
      const text = batch.codes.join("\n");
      if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
        // Safari requires the clipboard write itself to start in the click handler.
        // Supply its data only after the server confirms the batch is still current.
        const data = verify().then((valid) => {
          if (!valid || request !== copyRequest.current) throw new Error("Batch unavailable");
          return new Blob([text], { type: "text/plain" });
        });
        await Promise.all([data, navigator.clipboard.write([new ClipboardItem({ "text/plain": data })])]);
      } else {
        if (!await verify() || request !== copyRequest.current) return;
        await navigator.clipboard.writeText(text);
      }
      if (request === copyRequest.current) setCopyStatus("copied");
    } catch {
      if (request === copyRequest.current) setCopyStatus("failed");
    }
  }

  async function download() {
    if (!await verify()) return;
    const url = URL.createObjectURL(new Blob([batch.codes.join("\n")], { type: "text/plain;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = "mailbox-recovery-codes.txt";
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section aria-label="恢复码" className="space-y-3 rounded-lg border p-4">
      <p className="text-sm font-medium">保存恢复码</p>
      {verification === "current" ? (
        <>
          <p className="text-sm text-muted-foreground">
            无法使用验证器时，可用恢复码登录。每个只能使用一次，离开此页后不再显示。
          </p>
          <ul className="grid grid-cols-2 gap-2 font-mono text-xs tabular-nums">
            {batch.codes.map((code) => <li key={code}>{code}</li>)}
          </ul>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={copy}>
              {copyStatus === "copied" ? "已复制" : "复制恢复码"}
            </Button>
            <Button variant="outline" size="sm" onClick={download}>下载恢复码</Button>
          </div>
          {copyStatus === "failed" && (
            <p role="alert" className="text-sm text-destructive">
              无法访问剪贴板，请手动保存恢复码。
            </p>
          )}
        </>
      ) : verification === "checking" ? (
        <p role="status" className="text-sm text-muted-foreground">正在核对恢复码…</p>
      ) : (
        <>
          <p role="alert" className="text-sm text-destructive">暂时无法核对恢复码，请重试。</p>
          <Button variant="outline" size="sm" onClick={() => void verify()}>重新核对</Button>
        </>
      )}
    </section>
  );
}
