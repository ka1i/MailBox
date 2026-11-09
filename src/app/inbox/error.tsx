"use client";
import { Button } from "@/components/ui/button";
export default function InboxError({ retry }: { retry: () => void }) {
  return (
    <main className="m-auto space-y-4 p-8 text-center">
      <h1 className="text-xl font-semibold">暂时无法打开邮箱</h1>
      <p className="text-sm text-muted-foreground">请稍后重试。</p>
      <Button onClick={retry}>重新加载</Button>
    </main>
  );
}
