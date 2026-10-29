export type MailAddress = {
  name: string;
  email: string;
};

export type MailMessage = {
  id: string;
  sender: MailAddress;
  recipient: MailAddress;
  subject: string;
  preview: string;
  timestamp: string;
  displayTime: string;
  displayDate: string;
  unread: boolean;
  body: string[];
  links?: { label: string; href: string }[];
  attachments?: { name: string; size: string }[];
};

export type MailFolder = {
  id: "inbox" | "drafts" | "sent" | "archive" | "starred" | "spam" | "trash";
  label: string;
  count: number | null;
};

export const mailFolders: MailFolder[] = [
  { id: "inbox", label: "收件箱", count: 0 },
  { id: "starred", label: "星标", count: null },
  { id: "drafts", label: "草稿", count: 0 },
  { id: "sent", label: "已发送", count: 0 },
  { id: "archive", label: "归档", count: null },
  { id: "spam", label: "垃圾邮件", count: null },
  { id: "trash", label: "垃圾箱", count: 0 },
];
