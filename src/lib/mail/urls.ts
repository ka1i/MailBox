import type { MailQuery, WorkspaceData } from "./types";

export function inboxUrl(
  data: Pick<
    WorkspaceData,
    "selectedMailboxId" | "folder" | "q" | "unreadOnly" | "page"
  >,
  changes: MailQuery = {},
) {
  const params = new URLSearchParams();
  const values = {
    mailbox: data.selectedMailboxId || "",
    folder: data.folder,
    q: data.q,
    unread: data.unreadOnly ? "1" : "",
    page: data.page > 1 ? String(data.page) : "",
    ...changes,
  };
  for (const [key, value] of Object.entries(values))
    if (value) params.set(key, value);
  return `/inbox${params.size ? `?${params}` : ""}`;
}
