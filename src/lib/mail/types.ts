export const folderDefinitions = [
  { id: "inbox", label: "收件箱" },
  { id: "starred", label: "星标" },
  { id: "sent", label: "已发送" },
  { id: "drafts", label: "草稿" },
  { id: "archive", label: "归档" },
  { id: "spam", label: "垃圾邮件" },
  { id: "trash", label: "垃圾箱" },
] as const;
export type FolderKind = (typeof folderDefinitions)[number]["id"];
export type StorageFolderKind = Exclude<FolderKind, "starred">;
export const storageFolderKinds = folderDefinitions.filter((folder) => folder.id !== "starred").map((folder) => folder.id);
export type MailAddress = { name: string; email: string };
type MailMessageHeader = {
  id: string;
  sender: MailAddress;
  subject: string;
  preview: string;
  timestamp: string;
  displayTime: string;
  unread: boolean;
  starred: boolean;
};
export type MailMessageSummary = MailMessageHeader & {
  attachmentCount: number;
};
export type MailAttachment = {
  name: string;
  size: string;
  contentType?: string;
  sizeBytes?: number;
};
export type MailMessage = MailMessageHeader & {
  recipient: MailAddress;
  to?: MailAddress[];
  cc?: MailAddress[];
  bodyTruncated?: boolean;
  displayDate: string;
  folder: StorageFolderKind;
  body: string[];
  links?: { label: string; href: string }[];
  attachments?: MailAttachment[];
};
export type MailFolder = {
  id: FolderKind;
  label: string;
  count: number;
  unreadCount: number;
};
export type MailboxSummary = {
  id: string;
  address: string;
  name: string | null;
};
export type MailQuery = Partial<
  Record<"mailbox" | "folder" | "message" | "q" | "unread" | "page", string>
>;
export type MessagePatch = {
  read?: boolean;
  starred?: boolean;
  moveTo?: StorageFolderKind;
  restore?: boolean;
};
export type WorkspaceData = {
  mailboxes: MailboxSummary[];
  selectedMailboxId: string | null;
  folders: MailFolder[];
  folder: FolderKind;
  messages: MailMessageSummary[];
  selectedMessage: MailMessage | null;
  total: number;
  page: number;
  pages: number;
  q: string;
  unreadOnly: boolean;
};
export class MailInputError extends Error {}
export class MailNotFoundError extends Error {}
