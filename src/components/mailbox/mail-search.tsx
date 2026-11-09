"use client";
import { Search } from "lucide-react";
import { useState } from "react";
import { Input } from "@/components/ui/input";
export function MailSearch({
  value,
  disabled,
  onSearch,
}: {
  value: string;
  disabled: boolean;
  onSearch: (value: string) => void;
}) {
  const [query, setQuery] = useState({
    committed: value,
    draft: value,
    submitted: null as string | null,
  });
  if (query.committed !== value) {
    // A submitted search can finish after the user has already started typing again.
    setQuery({
      committed: value,
      draft: query.submitted === value ? query.draft : value,
      submitted: null,
    });
  }
  function submit(text: string) {
    const normalized = text.trim();
    setQuery((current) => ({ ...current, draft: normalized, submitted: normalized }));
    onSearch(normalized);
  }
  return (
    <form
      role="search"
      aria-label="邮件搜索"
      className="relative w-full min-w-0"
      onSubmit={(event) => {
        event.preventDefault();
        submit(query.draft);
      }}
    >
      <label htmlFor="mail-search" className="sr-only">
        搜索主题或发件人
      </label>
      <Search
        className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
        aria-hidden="true"
      />
      <Input
        id="mail-search"
        name="q"
        type="search"
        placeholder="搜索邮件"
        value={query.draft}
        disabled={disabled}
        maxLength={200}
        className="pl-9"
        onChange={(event) => {
          const draft = event.target.value;
          if (!draft && (query.submitted ?? value)) submit("");
          else setQuery((current) => ({ ...current, draft }));
        }}
      />
      <button type="submit" className="sr-only" disabled={disabled}>
        搜索
      </button>
    </form>
  );
}
