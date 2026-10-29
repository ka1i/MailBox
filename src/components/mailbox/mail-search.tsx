import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";

export function MailSearch() {
  return (
    <div className="relative w-full min-w-0">
      <label htmlFor="mail-search" className="sr-only">搜索邮件</label>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        id="mail-search"
        type="search"
        placeholder="搜索邮件"
        disabled
        className="pl-9"
      />
    </div>
  );
}
