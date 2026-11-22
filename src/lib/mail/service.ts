import { Prisma, type PrismaClient, type Message } from "@/generated/prisma/client";
import {
  isValidMailboxAddress,
  normalizeMailboxAddress,
  mailboxAddressNormalizationVersion,
  normalizeMailboxAddresses,
} from "./mailbox-addresses";
import {
  folderDefinitions,
  MailInputError,
  MailNotFoundError,
  type MailQuery,
  type MessagePatch,
  type MailMessage,
  type MailAddress,
  type MailAttachment,
  type WorkspaceData,
  type StorageFolderKind,
} from "./types";

const pageSize = 50;
const storageKinds = folderDefinitions
  .filter((f) => f.id !== "starred")
  .map((f) => f.id);
function mailboxInput(input: { address: string; name?: string }) {
  const address = normalizeMailboxAddress(input.address);
  const name = input.name?.trim() || null;
  if (
    !isValidMailboxAddress(address) ||
    (name && name.length > 80)
  ) {
    throw new MailInputError("请填写有效的邮箱地址，名称不超过 80 个字符。");
  }
  return { address, name };
}
type HeaderRow = Pick<
  Message,
  | "id"
  | "senderName"
  | "senderEmail"
  | "subject"
  | "preview"
  | "receivedAt"
  | "isRead"
  | "isStarred"
>;
type SummaryRow = HeaderRow & { attachmentCount: bigint | number };
type MessageRow = Message & { folderKind: StorageFolderKind };

const listTime = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  month: "numeric",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  hour12: false,
});
const readerDate = new Intl.DateTimeFormat("zh-CN", {
  timeZone: "Asia/Shanghai",
  dateStyle: "full",
  timeStyle: "short",
  hour12: false,
});

function toMessageHeader(message: HeaderRow) {
  return {
    id: message.id,
    sender: { name: message.senderName, email: message.senderEmail },
    subject: message.subject,
    preview: message.preview,
    timestamp: message.receivedAt.toISOString(),
    displayTime: listTime.format(message.receivedAt),
    unread: !message.isRead,
    starred: message.isStarred,
  };
}

function storedAddresses(value: unknown): MailAddress[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is MailAddress => entry !== null && typeof entry === "object" &&
    typeof entry.name === "string" && typeof entry.email === "string");
}

function storedAttachments(value: unknown): MailAttachment[] | undefined {
  if (!Array.isArray(value)) return undefined;
  return value.flatMap((entry) => {
    if (entry === null || typeof entry !== "object" || typeof entry.name !== "string") return [];
    const sizeBytes = typeof entry.sizeBytes === "number" && Number.isSafeInteger(entry.sizeBytes) && entry.sizeBytes >= 0
      ? entry.sizeBytes : undefined;
    const contentType = typeof entry.contentType === "string" ? entry.contentType : undefined;
    const size = sizeBytes === undefined ? (typeof entry.size === "string" ? entry.size : "")
      : sizeBytes < 1024 ? `${sizeBytes} B`
      : sizeBytes < 1024 * 1024 ? `${Number((sizeBytes / 1024).toFixed(1))} KB`
      : `${Number((sizeBytes / (1024 * 1024)).toFixed(1))} MB`;
    return [{ name: entry.name, size, ...(contentType === undefined ? {} : { contentType }),
      ...(sizeBytes === undefined ? {} : { sizeBytes }) }];
  });
}

function toMessage(message: MessageRow): MailMessage {
  return {
    ...toMessageHeader(message),
    recipient: { name: message.recipientName, email: message.recipientEmail },
    to: storedAddresses(message.to),
    cc: storedAddresses(message.cc),
    bodyTruncated: Boolean(message.bodyTruncated),
    displayDate: readerDate.format(message.receivedAt),
    folder: message.folderKind,
    body: Array.isArray(message.body)
      ? message.body.filter((p): p is string => typeof p === "string")
      : [],
    links: Array.isArray(message.links)
      ? (message.links as MailMessage["links"])
      : undefined,
    attachments: storedAttachments(message.attachments),
  };
}

type MessageFilters = Pick<WorkspaceData, "folder" | "q" | "unreadOnly">;

function messageFilters(query: MailQuery): MessageFilters {
  const folder = folderDefinitions.find((f) => f.id === (query.folder || "inbox"))?.id;
  if (!folder) throw new MailInputError("文件夹不存在。");
  return {
    folder,
    q: (query.q || "").trim().slice(0, 200),
    unreadOnly: query.unread === "1",
  };
}

// Workspace reads and post-mutation selection use the same ownership, folder
// and literal substring filters, including SQLite's ASCII case folding.
function filteredMessages(
  userId: string,
  mailboxId: string,
  { folder, q, unreadOnly }: MessageFilters,
) {
  return Prisma.sql`
    FROM Message m
    JOIN Mailbox box ON box.id = m.mailboxId
    JOIN Folder f ON f.id = m.folderId AND f.mailboxId = m.mailboxId
    WHERE box.userId = ${userId} AND box.id = ${mailboxId}
      AND ${folder === "starred"
        ? Prisma.sql`m.isStarred = 1 AND f.kind NOT IN ('trash', 'spam')`
        : Prisma.sql`f.kind = ${folder}`}
      ${unreadOnly ? Prisma.sql`AND m.isRead = 0` : Prisma.empty}
      ${q ? Prisma.sql`AND (
        instr(lower(m.subject), lower(${q})) > 0 OR
        instr(lower(m.senderName), lower(${q})) > 0 OR
        instr(lower(m.senderEmail), lower(${q})) > 0 OR
        instr(lower(m.preview), lower(${q})) > 0
      )` : Prisma.empty}
  `;
}

export class MailboxService {
  constructor(private db: PrismaClient) {}

  async createMailbox(
    userId: string,
    input: { address: string; name?: string },
  ) {
    const inputData = mailboxInput(input);
    await normalizeMailboxAddresses(this.db, userId);
    return this.db.mailbox.create({
      data: {
        userId,
        ...inputData,
        addressNormalizationVersion: mailboxAddressNormalizationVersion,
        folders: { create: storageKinds.map((kind) => ({ kind })) },
      },
      select: { id: true, address: true, name: true },
    });
  }

  async renameMailbox(userId: string, id: string, name: string) {
    if (name.trim().length > 80)
      throw new MailInputError("名称不能超过 80 个字符。");
    const result = await this.db.mailbox.updateMany({
      where: { id, userId },
      data: { name: name.trim() || null },
    });
    if (!result.count) throw new MailNotFoundError();
  }

  async list(userId: string, query: MailQuery): Promise<WorkspaceData> {
    // The page count, list rows and selected detail must describe the same snapshot.
    return this.db.$transaction((tx) => this.readWorkspace(tx, userId, query));
  }

  private async readWorkspace(
    db: Prisma.TransactionClient,
    userId: string,
    query: MailQuery,
  ): Promise<WorkspaceData> {
    const filters = messageFilters(query);
    const { folder, q, unreadOnly } = filters;
    const mailboxes = await db.mailbox.findMany({
      where: { userId },
      select: { id: true, address: true, name: true },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const mailboxId = query.mailbox || mailboxes[0]?.id || null;
    if (mailboxId && !mailboxes.some((mailbox) => mailbox.id === mailboxId))
      throw new MailNotFoundError();
    const empty: WorkspaceData = {
      mailboxes,
      selectedMailboxId: mailboxId,
      folders: folderDefinitions.map((f) => ({
        ...f,
        count: 0,
        unreadCount: 0,
      })),
      folder,
      messages: [],
      selectedMessage: null,
      total: 0,
      page: 1,
      pages: 1,
      q,
      unreadOnly,
    };
    if (!mailboxId) return empty;
    const scope = { mailboxId, mailbox: { userId } };
    const view = filteredMessages(userId, mailboxId, filters);
    const [count] = await db.$queryRaw<{ total: bigint }[]>`
      SELECT COUNT(*) AS total ${view}
    `;
    const total = Number(count.total);
    const pages = Math.max(1, Math.ceil(total / pageSize));
    const requestedPage = Number(query.page);
    const page = Number.isFinite(requestedPage)
      ? Math.max(1, Math.min(pages, Math.floor(requestedPage)))
      : 1;
    const rows = await db.$queryRaw<SummaryRow[]>`
      SELECT m.id, m.senderName, m.senderEmail, m.subject, m.preview, m.receivedAt,
             m.isRead, m.isStarred, coalesce(json_array_length(m.attachments), 0) AS attachmentCount
      ${view} ORDER BY m.receivedAt DESC, m.id DESC
      LIMIT ${pageSize} OFFSET ${(page - 1) * pageSize}
    `;
    const messages = rows.map((row) => ({
      ...toMessageHeader(row),
      attachmentCount: Number(row.attachmentCount),
    }));
    const selectedId = query.message || messages[0]?.id;
    let selectedMessage: MailMessage | null = null;
    if (selectedId) {
      const [selected] = await db.$queryRaw<MessageRow[]>`
        SELECT m.*, f.kind AS folderKind ${view} AND m.id = ${selectedId}
      `;
      if (!selected) throw new MailNotFoundError();
      selectedMessage = toMessage(selected);
    }
    const counts = await db.message.groupBy({
      by: ["folderId", "isRead"],
      where: scope,
      _count: { _all: true },
    });
    const folders = await db.folder.findMany({
      where: { mailboxId },
      select: { id: true, kind: true },
    });
    const starred = await db.message.groupBy({
      by: ["isRead"],
      where: {
        ...scope,
        isStarred: true,
        folder: { kind: { notIn: ["trash", "spam"] } },
      },
      _count: { _all: true },
    });
    return {
      ...empty,
      total,
      page,
      pages,
      messages,
      selectedMessage,
      folders: folderDefinitions.map((f) => {
        const id = folders.find((row) => row.kind === f.id)?.id;
        const rows =
          f.id === "starred"
            ? starred
            : counts.filter((row) => row.folderId === id);
        return {
          ...f,
          count: rows.reduce((sum, row) => sum + row._count._all, 0),
          unreadCount: rows
            .filter((row) => !row.isRead)
            .reduce((sum, row) => sum + row._count._all, 0),
        };
      }),
    };
  }

  /** Return the updated message ID when it still belongs to the originating view. */
  async updateMessage(
    userId: string,
    id: string,
    patch: MessagePatch,
    originatingView?: MailQuery,
  ) {
    if (
      !patch ||
      typeof patch !== "object" ||
      Array.isArray(patch) ||
      Object.keys(patch).some(
        (key) => !["read", "starred", "moveTo", "restore"].includes(key),
      ) ||
      (patch.read !== undefined && typeof patch.read !== "boolean") ||
      (patch.starred !== undefined && typeof patch.starred !== "boolean") ||
      (patch.restore !== undefined && patch.restore !== true) ||
      (patch.moveTo !== undefined && !storageKinds.includes(patch.moveTo)) ||
      (patch.restore && patch.moveTo)
    )
      throw new MailInputError();
    return this.db.$transaction(async (tx) => {
      const message = await tx.message.findFirst({
        where: { id, mailbox: { userId } },
        select: { mailboxId: true, restoreFolderKind: true, folder: { select: { kind: true } } },
      });
      if (!message) throw new MailNotFoundError();
      const data: Prisma.MessageUncheckedUpdateInput = {};
      if (patch.read !== undefined) data.isRead = patch.read;
      if (patch.starred !== undefined) data.isStarred = patch.starred;
      let target = patch.moveTo;
      if (patch.restore) {
        if (message.folder.kind !== "trash")
          throw new MailInputError("只能恢复垃圾箱中的邮件。");
        target = (message.restoreFolderKind || "inbox") as StorageFolderKind;
      }
      if (target && target !== message.folder.kind) {
        const folder = await tx.folder.findUnique({
          where: {
            mailboxId_kind: { mailboxId: message.mailboxId, kind: target },
          },
        });
        if (!folder) throw new MailInputError();
        data.folderId = folder.id;
        data.restoreFolderKind =
          target === "trash" ? message.folder.kind : null;
      }
      await tx.message.update({ where: { id }, data, select: { id: true } });
      if (!originatingView?.mailbox || originatingView.message !== id) return null;
      const view = filteredMessages(userId, originatingView.mailbox, messageFilters(originatingView));
      const [selected] = await tx.$queryRaw<{ id: string }[]>`
        SELECT m.id ${view} AND m.id = ${id}
      `;
      return selected?.id ?? null;
    });
  }
}
