import { randomUUID } from "node:crypto";
import { Prisma, type ImapConnection, type PrismaClient } from "@/generated/prisma/client";
import { loadEncryptionKey, type EncryptionKey } from "@/lib/auth/encryption";
import { ImapConfigurationError, parseAllowedImapHosts, validateImapConnectionInput } from "./config";
import { encryptImapCredential, encryptMicrosoftCredential } from "./credentials";
import { MICROSOFT_IMAP_HOST, MicrosoftOAuthError, parseMicrosoftAccountType, type MicrosoftTokens } from "./microsoft-oauth";
import { requireMicrosoftSession, type MicrosoftSession } from "./microsoft-session";
import type { MicrosoftIntent } from "./microsoft-authorization";
import { ImapTransportError } from "./transport";
import { mailboxInput } from "@/lib/mail/mailbox-input";
import { storageFolderKinds } from "@/lib/mail/types";
import { mailboxAddressNormalizationVersion, normalizationTransactionTimeoutMs, normalizeMailboxAddress, normalizeUserMailboxAddresses } from "@/lib/mail/mailbox-addresses";
import type { AddImapMailboxInput, AllowedImapHosts, ConnectionAuthentication, ConnectionSummary, ImapConnectionInput, ImapErrorCode, ImapTransport, ImapTransportInput } from "./types";

export class ImapServiceError extends Error {
  constructor(readonly code: ImapErrorCode | "not_found" | "configuration_changed" | "duplicate_mailbox") {
    super(code);
    this.name = "ImapServiceError";
  }
}

const errorCodes: readonly string[] = ["reauthorization_required", "oauth_unavailable", "authentication", "connection", "tls", "timeout", "invalid_configuration", "credential_unavailable", "database"];
function summary(row: ImapConnection): ConnectionSummary {
  const identity = row.authType === "microsoft_oauth"
    ? {authType: "microsoft_oauth" as const, microsoftAccountType: parseMicrosoftAccountType(row.microsoftAccountType)}
    : row.authType === "password" && row.microsoftAccountType === null
      ? {authType: "password" as const, microsoftAccountType: null}
      : null;
  if (!identity) throw new ImapServiceError("credential_unavailable");
  return { id: row.id, mailboxId: row.mailboxId, host: row.host, login: row.login, configVersion: row.configVersion, ...identity,
    connected: row.encryptedCredential !== null, lastSuccessAt: row.lastSuccessAt?.toISOString() ?? null,
    lastErrorCode: row.lastErrorCode && errorCodes.includes(row.lastErrorCode) ? row.lastErrorCode as ImapErrorCode : null };
}

/** Domain operations require an authenticated user ID supplied by the server boundary. */
export class ImapConnectionService {
  constructor(
    private db: PrismaClient,
    private transport: ImapTransport,
    private key: EncryptionKey = loadEncryptionKey,
    private allowedHosts: AllowedImapHosts = () => parseAllowedImapHosts(process.env.IMAP_ALLOWED_HOSTS),
  ) {}

  private async database<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) { if (error instanceof ImapServiceError || error instanceof MicrosoftOAuthError) throw error; throw new ImapServiceError("database"); }
  }

  private validate(input: ImapConnectionInput) {
    try { return validateImapConnectionInput(input, this.allowedHosts()); }
    catch { throw new ImapServiceError("invalid_configuration"); }
  }

  private async verify(input: ImapTransportInput) {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const timeout = new Promise<never>((_, reject) => {
      timer = setTimeout(() => { controller.abort(); reject(new ImapTransportError("timeout")); }, 20_000);
    });
    try {
      const opening = this.transport.open(input, controller.signal);
      // A transport resolving after cancellation must not leave a session behind.
      void opening.then((session) => { if (controller.signal.aborted) void session.close().catch(() => {}); }, () => {});
      const session = await Promise.race([opening, timeout]);
      await Promise.race([session.close(), timeout]);
    } catch (error) {
      throw new ImapServiceError(error instanceof ImapTransportError ? error.code : error instanceof ImapConfigurationError ? "invalid_configuration" : "connection");
    } finally { clearTimeout(timer!); controller.abort(); }
  }

  /** Verify first; all persistent records and legacy normalization commit together. */
  async addMailbox(userId: string, input: AddImapMailboxInput): Promise<ConnectionSummary> {
    const mailbox = mailboxInput(input);
    const value = this.validate(input);
    const owned = await this.database(() => this.db.user.findUnique({ where: { id: userId }, select: { id: true } }));
    if (!owned) throw new ImapServiceError("not_found");
    const duplicate = await this.database(() => this.db.mailbox.findMany({ where: { userId }, select: { address: true } }));
    if (duplicate.some((row) => normalizeMailboxAddress(row.address) === mailbox.address)) throw new ImapServiceError("duplicate_mailbox");
    await this.verify(value);
    const id = randomUUID();
    const mailboxId = randomUUID();
    let encryptedCredential: string;
    try { encryptedCredential = encryptImapCredential(value.password, this.key(), { userId, connectionId: id }); }
    catch { throw new ImapServiceError("credential_unavailable"); }
    return this.createMailbox(userId, mailbox, value, id, mailboxId, encryptedCredential, {authType: "password", microsoftAccountType: null});
  }

  private async createMailbox(userId: string, mailbox: ReturnType<typeof mailboxInput>, value: {host: string; login: string}, id: string, mailboxId: string, encryptedCredential: string, authentication: ConnectionAuthentication, guard?: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    return this.database(async () => {
      try {
        return await this.db.$transaction(async (tx) => {
          // Lock before reading identities so competing additions observe the winner.
          const owner = await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
          if (!owner.count) throw new ImapServiceError("not_found");
          await guard?.(tx);
          await normalizeUserMailboxAddresses(tx, userId);
          if (await tx.mailbox.findUnique({ where: { userId_address: { userId, address: mailbox.address } } })) throw new ImapServiceError("duplicate_mailbox");
          const created = await tx.mailbox.create({ data: {
            id: mailboxId, userId, ...mailbox, addressNormalizationVersion: mailboxAddressNormalizationVersion,
            folders: { create: storageFolderKinds.map((kind) => ({ kind })) },
            imapConnection: { create: { id, host: value.host, login: value.login, encryptedCredential, ...authentication } },
          }, include: { imapConnection: true } });
          return summary(created.imapConnection!);
        }, { maxWait: 1000, timeout: normalizationTransactionTimeoutMs });
      } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") {
          const existing = await this.db.mailbox.findUnique({ where: { userId_address: { userId, address: mailbox.address } }, select: { id: true } });
          if (existing) throw new ImapServiceError("duplicate_mailbox");
        }
        throw error;
      }
    });
  }

  async test(userId: string, mailboxId: string, input: ImapConnectionInput): Promise<void> {
    const mailbox = await this.database(() => this.db.mailbox.findFirst({ where: { id: mailboxId, userId } }));
    if (!mailbox) throw new ImapServiceError("not_found");
    await this.verify(this.validate(input));
  }

  async save(userId: string, mailboxId: string, input: ImapConnectionInput): Promise<ConnectionSummary> {
    const mailbox = await this.database(() => this.db.mailbox.findFirst({ where: { id: mailboxId, userId }, include: { imapConnection: true } }));
    if (!mailbox) throw new ImapServiceError("not_found");
    const value = this.validate(input);
    const existing = mailbox.imapConnection;
    if (existing && existing.authType !== "password") throw new ImapServiceError("configuration_changed");
    if (existing && (existing.host !== value.host || existing.login !== value.login)) throw new ImapServiceError("configuration_changed");
    return this.persist(userId, mailboxId, existing, value);
  }

  async replaceCredential(userId: string, connectionId: string, password: string): Promise<ConnectionSummary> {
    const existing = await this.database(() => this.db.imapConnection.findFirst({ where: { id: connectionId, mailbox: { userId } } }));
    if (!existing) throw new ImapServiceError("not_found");
    if (existing.authType !== "password") throw new ImapServiceError("configuration_changed");
    return this.persist(userId, existing.mailboxId, existing, this.validate({ host: existing.host, login: existing.login, password }));
  }

  private async persist(userId: string, mailboxId: string, existing: ImapConnection | null, value: ImapConnectionInput) {
    await this.verify(value);
    const id = existing?.id ?? randomUUID();
    let encryptedCredential: string;
    try { encryptedCredential = encryptImapCredential(value.password, this.key(), { userId, connectionId: id }); }
    catch { throw new ImapServiceError("credential_unavailable"); }
    return this.storeConnection(userId, mailboxId, existing, value, id, encryptedCredential, {authType: "password", microsoftAccountType: null});
  }

  private async storeConnection(userId: string, mailboxId: string, existing: ImapConnection | null, value: {host: string; login: string}, id: string, encryptedCredential: string, authentication: ConnectionAuthentication, guard?: (tx: Prisma.TransactionClient) => Promise<unknown>) {
    return this.database(() => this.db.$transaction(async (tx) => {
      const owner = await tx.user.updateMany({ where: { id: userId }, data: { id: userId } });
      if (!owner.count) throw new ImapServiceError("not_found");
      await guard?.(tx);
      if (existing) {
        const changed = await tx.imapConnection.updateMany({ where: { id, mailboxId, mailbox: { userId }, configVersion: existing.configVersion, authType: existing.authType, microsoftAccountType: existing.microsoftAccountType, host: existing.host, login: existing.login },
          data: { encryptedCredential, ...authentication, configVersion: { increment: 1 }, leaseToken: null, leaseExpiresAt: null, lastErrorCode: null } });
        if (!changed.count) throw new ImapServiceError("configuration_changed");
      } else {
        // Obtain the write lock before checking the one-connection-per-mailbox invariant.
        const owned = await tx.mailbox.updateMany({ where: { id: mailboxId, userId }, data: { id: mailboxId } });
        if (!owned.count || await tx.imapConnection.findUnique({ where: { mailboxId } })) throw new ImapServiceError("configuration_changed");
        await tx.imapConnection.create({ data: { id, mailboxId, host: value.host, login: value.login, encryptedCredential, ...authentication } });
      }
      return summary(await tx.imapConnection.findUniqueOrThrow({ where: { id } }));
    }, { maxWait: 1000, timeout: 3000 }));
  }

  /** Token input never bypasses IMAP verification; session is rechecked inside the final write. */
  async authorizeMicrosoft(sessionToken: string, session: MicrosoftSession, intent: MicrosoftIntent, tokens: MicrosoftTokens, now: () => Date, clientId: string, finalGuard?: (tx: Prisma.TransactionClient, mailboxId: string) => Promise<unknown>): Promise<ConnectionSummary> {
    const accountType = parseMicrosoftAccountType(intent.accountType);
    const userId = session.userId;
    let existing: ImapConnection | null = null;
    let mailboxId: string = randomUUID();
    let mailbox: ReturnType<typeof mailboxInput> | undefined;
    if (intent.kind === "add") {
      mailbox = mailboxInput(intent);
      const duplicates = await this.database(() => this.db.mailbox.findMany({where: {userId},select:{address:true}}));
      if (duplicates.some(row => normalizeMailboxAddress(row.address) === mailbox!.address)) throw new ImapServiceError("duplicate_mailbox");
    } else {
      const owned = await this.database(() => this.db.mailbox.findFirst({where:{id:intent.mailboxId,userId},include:{imapConnection:true}}));
      if (!owned) throw new ImapServiceError("not_found");
      mailboxId = owned.id; mailbox = mailboxInput({address:owned.address,name:owned.name ?? undefined}); existing = owned.imapConnection;
      if (intent.kind === "reauthorize" ? !existing || existing.id !== intent.connectionId || existing.configVersion !== intent.configVersion || existing.authType !== "microsoft_oauth" || existing.microsoftAccountType !== accountType || existing.host !== MICROSOFT_IMAP_HOST : existing !== null) throw new ImapServiceError("configuration_changed");
    }
    const login = existing?.login ?? (accountType === "organization" ? intent.login ?? mailbox.address : mailbox.address);
    try { validateImapConnectionInput({host: MICROSOFT_IMAP_HOST,login,password:"oauth"}, this.allowedHosts()); }
    catch { throw new ImapServiceError("invalid_configuration"); }
    await this.verify({host: MICROSOFT_IMAP_HOST,login,authType:"microsoft_oauth",accessToken:tokens.accessToken});
    const id = existing?.id ?? randomUUID();
    let encrypted: string;
    try { encrypted = encryptMicrosoftCredential(tokens,this.key(),{userId,connectionId:id},accountType,clientId); }
    catch { throw new ImapServiceError("credential_unavailable"); }
    const guard = async (tx: Prisma.TransactionClient) => {
      await requireMicrosoftSession(tx,sessionToken,now(),session);
      await finalGuard?.(tx, mailboxId);
    };
    const value = {host: MICROSOFT_IMAP_HOST, login};
    const authentication = {authType: "microsoft_oauth" as const, microsoftAccountType: accountType};
    return intent.kind === "add" ? this.createMailbox(userId,mailbox,value,id,mailboxId,encrypted,authentication,guard) : this.storeConnection(userId,mailboxId,existing,value,id,encrypted,authentication,guard);
  }

  async disconnect(userId: string, connectionId: string): Promise<void> {
    const changed = await this.database(() => this.db.imapConnection.updateMany({ where: { id: connectionId, mailbox: { userId } },
      data: { encryptedCredential: null, configVersion: { increment: 1 }, leaseToken: null, leaseExpiresAt: null, lastErrorCode: null } }));
    if (!changed.count) throw new ImapServiceError("not_found");
  }

  async list(userId: string): Promise<ConnectionSummary[]> {
    return (await this.database(() => this.db.imapConnection.findMany({ where: { mailbox: { userId } }, orderBy: { createdAt: "asc" } }))).map(summary);
  }
}
