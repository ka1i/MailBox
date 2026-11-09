import Link from "next/link";
export default function MailNotFound() {
  return (
    <main className="m-auto space-y-4 p-8 text-center">
      <h1 className="text-xl font-semibold">找不到这封邮件或文件夹</h1>
      <p className="text-sm text-muted-foreground">
        邮件可能已移走，请返回收件箱重新选择。
      </p>
      <Link href="/inbox" className="text-sm underline underline-offset-4">
        返回收件箱
      </Link>
    </main>
  );
}
