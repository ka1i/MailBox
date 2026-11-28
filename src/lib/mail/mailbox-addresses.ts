import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { domainToASCII } from "node:url";

export const mailboxAddressNormalizationVersion = 1;
export const normalizationTransactionTimeoutMs = 60_000;

export class MailboxImapConnectionConflictError extends Error {
  readonly code = "imap_connection_conflict";

  constructor() {
    super("Cannot merge mailboxes with multiple IMAP connections; manual resolution is required.");
    this.name = "MailboxImapConnectionConflictError";
  }
}

export function normalizeMailboxAddress(address: string): string {
  return address.trim().toLowerCase();
}

// RFC 5321 dot-strings and quoted local parts can also contain UTF-8 (RFC 6531).
const mailboxAtom = /^[a-z0-9!#$%&'*+/=?^_\x60{|}~\u0080-\u{10ffff}-]+$/iu;
const quotedLocalPart = /^"(?:[\x20-\x21\x23-\x5b\x5d-\x7e\u0080-\u{10ffff}]|\\[\x20-\x7e])*"$/u;
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i;

export function isValidMailboxAddress(address: string): boolean {
  const separator = address.lastIndexOf("@");
  if (separator < 1 || Buffer.byteLength(address) > 254) return false;
  const local = address.slice(0, separator);
  if (Buffer.byteLength(local) > 64 || /[\p{Cc}\p{Cs}]/u.test(local)) return false;
  if (
    !quotedLocalPart.test(local) &&
    (/\s/u.test(local) || !local.split(".").every((atom) => mailboxAtom.test(atom)))
  ) return false;

  // The URL hostname parser also accepts URL delimiters and percent escapes.
  // Check the DNS input before asking it to encode international domain names.
  const domain = address.slice(separator + 1);
  if (!/^[a-z0-9.\u0080-\u{10ffff}-]+$/iu.test(domain)) return false;
  // A nonnumeric suffix prevents URL parsing from turning numeric DNS labels into IPv4 addresses.
  const suffix = ".invalid";
  const asciiDomain = domainToASCII(domain + suffix).slice(0, -suffix.length);
  const labels = asciiDomain.split(".");
  return asciiDomain.length <= 253 && labels.length > 1 && labels.every((label) => dnsLabel.test(label));
}

export async function normalizeUserMailboxAddresses(tx: Prisma.TransactionClient, userId: string) {
  const mailboxes = await tx.mailbox.findMany({
    where: { userId },
    orderBy: { id: "asc" },
    include: { imapConnection: { select: { id: true } } },
  });
  if (mailboxes.every((mailbox) => mailbox.addressNormalizationVersion >= mailboxAddressNormalizationVersion)) return;

  // SQLite CURRENT_TIMESTAMP and Prisma use different text formats. Sort the
  // parsed instants, retaining the database's ID order when they are equal.
  mailboxes.sort((left, right) => left.createdAt.getTime() - right.createdAt.getTime());
  const groups = new Map<string, typeof mailboxes>();
  for (const mailbox of mailboxes) {
    const address = normalizeMailboxAddress(mailbox.address);
    const group = groups.get(address) ?? [];
    group.push(mailbox);
    groups.set(address, group);
  }

  for (const [address, group] of groups) {
    // Preserve the oldest mailbox ID, then its name or the oldest nonempty alias name.
    const primary = group[0];
    if (group.length > 1) {
      if (group.filter((mailbox) => mailbox.imapConnection !== null).length > 1) {
        throw new MailboxImapConnectionConflictError();
      }
      const destinations = new Map(
        (await tx.folder.findMany({ where: { mailboxId: primary.id } })).map((folder) => [folder.kind, folder.id]),
      );
      for (const alias of group.slice(1)) {
        if (alias.imapConnection) {
          // Owner and connection IDs are stable, preserving the credential AAD and remote identities.
          await tx.$executeRaw`UPDATE "ImapConnection" SET "mailboxId" = ${primary.id} WHERE "id" = ${alias.imapConnection.id}`;
        }
        // Copies can have different contents or states. Preserve all of them, while
        // the earliest mailbox containing each source key owns future import matching.
        await tx.$executeRaw`
          UPDATE "Message" AS incoming SET "sourceKey" = NULL
          WHERE incoming."mailboxId" = ${alias.id} AND incoming."sourceKey" IS NOT NULL
            AND EXISTS (
              SELECT 1 FROM "Message" AS existing
              WHERE existing."mailboxId" = ${primary.id}
                AND existing."sourceKey" = incoming."sourceKey"
            )`;
        const folders = await tx.folder.findMany({ where: { mailboxId: alias.id } });
        for (const folder of folders) {
          const destination = destinations.get(folder.kind);
          if (destination) {
            // Raw updates preserve message timestamps and change both FK columns together.
            await tx.$executeRaw`UPDATE "Message" SET "mailboxId" = ${primary.id}, "folderId" = ${destination} WHERE "mailboxId" = ${alias.id} AND "folderId" = ${folder.id}`;
          } else {
            // The composite foreign key cascades mailboxId onto this retained folder's messages.
            await tx.folder.update({ where: { id: folder.id }, data: { mailboxId: primary.id } });
            destinations.set(folder.kind, folder.id);
          }
        }
        // Remaining alias folders are empty and are removed by the mailbox cascade.
        await tx.mailbox.delete({ where: { id: alias.id } });
      }
    }
    if (group.length > 1 || primary.address !== address || primary.addressNormalizationVersion < mailboxAddressNormalizationVersion) {
      const name = primary.name?.trim() ? primary.name : group.find((mailbox) => mailbox.name?.trim())?.name ?? null;
      await tx.mailbox.update({
        where: { id: primary.id },
        data: { address, name, addressNormalizationVersion: mailboxAddressNormalizationVersion, updatedAt: primary.updatedAt },
      });
    }
  }
}

/**
 * Upgrade pending mailbox identities using the same Unicode rules as new writes.
 * Each user's merge is atomic and preserves all messages, including conflicting copies.
 * Normal reads do not invoke this, and already-upgraded users take only the indexed probe.
 */
export async function normalizeMailboxAddresses(db: PrismaClient, userId?: string): Promise<void> {
  const users = await db.mailbox.findMany({
    where: { userId, addressNormalizationVersion: { lt: mailboxAddressNormalizationVersion } },
    select: { userId: true },
    distinct: ["userId"],
  });
  for (const user of users) {
    await db.$transaction((tx) => normalizeUserMailboxAddresses(tx, user.userId), {
      timeout: normalizationTransactionTimeoutMs,
    });
  }
}
