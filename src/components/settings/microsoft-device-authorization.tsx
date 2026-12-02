"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { cancelMicrosoftAuthorizationAction } from "@/lib/imap/actions";
import type { ImapFormState } from "@/lib/imap/actions";
import type { MicrosoftAuthorizationView, MicrosoftAuthorizationPoll } from "@/lib/imap/microsoft-device-types";
import { microsoftMessages } from "@/lib/imap/microsoft-feedback";

type Props = {
  authorization: MicrosoftAuthorizationView;
  onFinish: (id: string, feedback: ImapFormState) => void;
};

export function MicrosoftDeviceAuthorization({ authorization, onFinish }: Props) {
  const router = useRouter();
  const region = useRef<HTMLElement>(null);
  const cancelRequested = useRef(false);
  const active = useRef(true);
  const completed = useRef(false);
  const [cancelling, setCancelling] = useState(false);
  const [cancelError, setCancelError] = useState<string>();
  const { authorizationId, expiresAt } = authorization;

  const connected = useCallback((mailboxId: string) => {
    if (!active.current || completed.current) return;
    completed.current = true;
    onFinish(authorizationId, {});
    router.replace(`/settings/mailboxes?mailbox=${encodeURIComponent(mailboxId)}&microsoft=connected`);
  }, [authorizationId, onFinish, router]);

  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);

  useEffect(() => {
    region.current?.focus();
    let stopped = false;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (error: string) => {
      if (!stopped && !cancelRequested.current) onFinish(authorizationId, { error });
    };
    const schedule = (seconds: number) => {
      const remaining = expiresAt - Date.now();
      if (remaining <= 0) { finish(microsoftMessages.oauth_expired); return; }
      timer = setTimeout(poll, Math.min(Math.max(1, seconds) * 1000, remaining));
    };
    async function poll() {
      if (stopped || cancelRequested.current) return;
      if (Date.now() >= expiresAt) { finish(microsoftMessages.oauth_expired); return; }
      try {
        // Fetch stays independent of Next's serialized Server Action queue, so cancel can interrupt a poll.
        const response = await fetch("/auth/microsoft/device", {
          method: "POST", headers: { "x-mailbox-authorization": authorizationId },
          cache: "no-store", signal: controller.signal,
        });
        const result = await response.json() as MicrosoftAuthorizationPoll | {status:"error";error:string};
        if (stopped || cancelRequested.current) return;
        if (result.status === "connected") {
          connected(result.mailboxId);
        } else if (result.status === "error") {
          finish(result.error);
        } else {
          schedule(result.retryAfterSeconds);
        }
      } catch {
        finish(microsoftMessages.oauth_unavailable);
      }
    }
    schedule(authorization.retryAfterSeconds);
    return () => { stopped = true; clearTimeout(timer); controller.abort(); };
  }, [authorizationId, authorization.retryAfterSeconds, expiresAt, onFinish, connected]);

  async function cancel() {
    cancelRequested.current = true;
    setCancelling(true);
    setCancelError(undefined);
    try {
      const result = await cancelMicrosoftAuthorizationAction(authorizationId);
      if (!active.current || completed.current) return;
      if (result.status === "error") {
        setCancelError(result.error);
        setCancelling(false);
      } else if (result.status === "connected") {
        connected(result.mailboxId);
      } else {
        completed.current = true;
        onFinish(authorizationId, { success: "已取消 Microsoft 授权。" });
      }
    } catch {
      if (!active.current || completed.current) return;
      setCancelError("取消失败，请重试。");
      setCancelling(false);
    }
  }

  return (
    <section ref={region} tabIndex={-1} aria-label="Microsoft 设备授权" className="space-y-5 outline-none">
      <div className="space-y-2">
        <h3 className="text-base font-medium">在微软页面完成登录</h3>
        <p className="text-sm leading-relaxed text-muted-foreground">复制以下验证码，在微软页面输入。完成登录后返回这里。</p>
        <output aria-label="Microsoft 验证码" className="block w-fit max-w-full select-all break-all rounded-md border bg-muted px-4 py-3 font-mono text-2xl font-medium tracking-wide">{authorization.userCode}</output>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button render={<a href={authorization.verificationUri} target="_blank" rel="noopener noreferrer"/>}>打开微软登录页面</Button>
        <Button variant="outline" onClick={cancel} disabled={cancelling}>{cancelling ? "正在取消…" : "取消授权"}</Button>
      </div>
      <p role="status" className="text-sm text-muted-foreground">{cancelError ? "取消尚未完成，请重试。" : cancelling ? "正在取消授权…" : "正在等待 Microsoft 授权… 验证码到期后需重新获取。"}</p>
      {cancelError && <p role="alert" className="text-sm text-destructive">{cancelError}</p>}
    </section>
  );
}
