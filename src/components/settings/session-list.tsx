"use client";
import { useActionState } from "react";
import { Button } from "@/components/ui/button";
import { revokeSessionsAction } from "@/lib/auth/account-actions";
import { FormFeedback } from "./form-feedback";
type Session = {
  id: string;
  createdAt: string;
  expiresAt: string;
  current: boolean;
};
function RevokeSession({ session }: { session?: Session }) {
  const [state, action, pending] = useActionState(revokeSessionsAction, {});
  return (
    <form action={action} className="space-y-2">
      {session && <input type="hidden" name="sessionId" value={session.id} />}
      <Button type="submit" variant="outline" size="sm" disabled={pending}>
        {pending ? "正在退出…" : session ? "退出" : "退出其他会话"}
      </Button>
      <FormFeedback state={state} />
    </form>
  );
}
export function SessionList({ sessions }: { sessions: Session[] }) {
  const date = (value: string) =>
    new Intl.DateTimeFormat("zh-CN", {
      dateStyle: "medium",
      timeStyle: "short",
      timeZone: "Asia/Shanghai",
    }).format(new Date(value));
  return (
    <div className="space-y-4">
      <ul className="divide-y">
        {sessions.map((session) => (
          <li
            key={session.id}
            className="flex flex-wrap items-center justify-between gap-3 py-4"
          >
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-medium">
                {session.current ? "当前会话" : "其他会话"}
              </p>
              <p className="text-xs leading-relaxed text-muted-foreground tabular-nums [overflow-wrap:anywhere]">
                登录于 {date(session.createdAt)} · 到期{" "}
                {date(session.expiresAt)}
              </p>
            </div>
            {!session.current && <RevokeSession session={session} />}
          </li>
        ))}
      </ul>
      {sessions.length > 1 && <RevokeSession />}
    </div>
  );
}
