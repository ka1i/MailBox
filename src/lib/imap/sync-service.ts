import { randomUUID } from "node:crypto";
import type { ImapConnection, Prisma, PrismaClient } from "@/generated/prisma/client";
import { loadEncryptionKey, type EncryptionKey } from "@/lib/auth/encryption";
import { parseAllowedImapHosts, validateImapConnectionInput } from "./config";
import { ImapServiceError } from "./connection-service";
import { decryptImapCredential, decryptMicrosoftCredential, encryptMicrosoftCredential } from "./credentials";
import { getMicrosoftConfig, MICROSOFT_IMAP_HOST, MicrosoftOAuthClient, MicrosoftOAuthError, parseMicrosoftAccountType } from "./microsoft-oauth";
import { ImportedMessageError, parseImportedMessage } from "./mime";
import { ImapTransportError } from "./transport";
import type { AllowedImapHosts, ImportedMailContent, ImapErrorCode, ImapScanPage, ImapSession, ImapSkipReason, ImapTransport, ImapTransportInput, SyncResult } from "./types";

const BATCH_MS = 20_000;
const LEASE_MS = 60_000;
const BATCH_UIDS = 50;
const MAX_UID = 0xffff_ffff;
const transactionOptions = { maxWait: 1000, timeout: 3000 };
class FenceLost extends Error {}
class BudgetExpired extends Error {}
class DatabaseFailure extends Error {}
type Fence = { userId: string; connectionId: string; mailboxId: string; configVersion: number; token: string };
type Outcome = { content: ImportedMailContent } | { skipReason: ImapSkipReason };
type Acquired = { connection: ImapConnection; fence: Fence };

/** One fixed remote snapshot per batch; only committed outcomes contribute to progress. */
export class ImapSyncService {
  constructor(
    private db: PrismaClient,
    private transport: ImapTransport,
    private key: EncryptionKey = loadEncryptionKey,
    private now: () => Date = () => new Date(),
    private newToken: () => string = randomUUID,
    private allowedHosts: AllowedImapHosts = () => parseAllowedImapHosts(process.env.IMAP_ALLOWED_HOSTS),
    private microsoftClient?: MicrosoftOAuthClient,
  ) {}

  private async database<T>(work: () => Promise<T>): Promise<T> {
    try { return await work(); }
    catch (error) {
      if (error instanceof FenceLost || error instanceof BudgetExpired || error instanceof ImapServiceError) throw error;
      throw new DatabaseFailure();
    }
  }

  private owned(userId: string, connectionId: string) {
    return this.db.imapConnection.findFirst({ where: { id: connectionId, mailbox: { userId } }, include: { folderStates: true } });
  }

  private async acquire(userId: string, connectionId: string): Promise<Acquired | SyncResult> {
    return this.database(async () => {
      const snapshot = await this.owned(userId, connectionId);
      if (!snapshot?.encryptedCredential) return { status: "disconnected" };
      const token = this.newToken();
      return this.db.$transaction(async (tx) => {
        const now = this.now();
        const result = await tx.imapConnection.updateMany({ where: {
          id: connectionId, mailboxId: snapshot.mailboxId, mailbox: { userId }, configVersion: snapshot.configVersion,
          encryptedCredential: { not: null }, OR: [{ leaseToken: null }, { leaseExpiresAt: { lte: now } }],
        }, data: { leaseToken: token, leaseExpiresAt: new Date(now.getTime() + LEASE_MS) } });
        if (!result.count) {
          const current = await tx.imapConnection.findFirst({ where: { id: connectionId, mailbox: { userId } } });
          return { status: current?.encryptedCredential ? "busy" : "disconnected" };
        }
        const connection = await tx.imapConnection.findUniqueOrThrow({ where: { id: connectionId } });
        return { connection, fence: { userId, connectionId, mailboxId: connection.mailboxId, configVersion: connection.configVersion, token } };
      }, transactionOptions);
    });
  }

  private fenceWhere(fence: Fence): Prisma.ImapConnectionWhereInput {
    return { id: fence.connectionId, mailboxId: fence.mailboxId, mailbox: { userId: fence.userId }, configVersion: fence.configVersion,
      leaseToken: fence.token, encryptedCredential: { not: null }, leaseExpiresAt: { gt: this.now() } };
  }

  private async mutate<T>(fence: Fence, work: (tx: Prisma.TransactionClient) => Promise<T>, checkBudget?: () => void): Promise<T> {
    return this.database(() => this.db.$transaction(async (tx) => {
      // First statement both obtains the SQLite write lock and validates ownership.
      const guarded = await tx.imapConnection.updateMany({ where: this.fenceWhere(fence), data: { leaseToken: fence.token } });
      if (!guarded.count) throw new FenceLost();
      const locked = await tx.imapConnection.findUniqueOrThrow({ where: { id: fence.connectionId } });
      const value = await work(tx);
      // Roll back all writes if this tiny transaction crossed either deadline.
      if (locked.leaseExpiresAt!.getTime() <= this.now().getTime()) throw new FenceLost();
      checkBudget?.();
      return value;
    }, transactionOptions));
  }

  private async lost(fence: Pick<Fence, "userId" | "connectionId">): Promise<SyncResult> {
    try {
      const current = await this.owned(fence.userId, fence.connectionId);
      if (!current?.encryptedCredential) return { status: "disconnected" };
      return { status: current.folderStates.some((state) => state.pendingUidValidity !== null) ? "rebuild_required" : "busy" };
    } catch { return { status: "failed", code: "database" }; }
  }

  private async finish(fence: Fence, code?: ImapErrorCode): Promise<void> {
    await this.mutate(fence, async (tx) => {
      await tx.imapConnection.update({ where: { id: fence.connectionId }, data: {
        leaseToken: null, leaseExpiresAt: null, lastErrorCode: code ?? null,
        ...(code ? {} : { lastSuccessAt: this.now() }),
      } });
    });
  }

  private async reconcile(fence: Fence, version: string, checkBudget: () => void) {
    return this.mutate(fence, async (tx) => {
      const where = { connectionId_folderPath: { connectionId: fence.connectionId, folderPath: "INBOX" } };
      let state = await tx.imapFolderState.findUnique({ where });
      if (!state) state = await tx.imapFolderState.create({ data: { connectionId: fence.connectionId, uidValidity: version } });
      if (state.uidValidity === null) state = await tx.imapFolderState.update({ where, data: { uidValidity: version, lastUid: BigInt(0), pendingUidValidity: null } });
      else if (state.uidValidity !== version) {
        await tx.imapFolderState.update({ where, data: { pendingUidValidity: version } });
        return { rebuild: true as const, cursor: Number(state.lastUid) };
      } else if (state.pendingUidValidity !== null) {
        state = await tx.imapFolderState.update({ where, data: { pendingUidValidity: null } });
      }
      return { rebuild: false as const, cursor: Number(state.lastUid) };
    }, checkBudget);
  }

  private async checkpoint(fence: Fence, version: string, previous: number, next: number, checkBudget: () => void, outcome?: Outcome) {
    return this.mutate(fence, async (tx) => {
      const moved = await tx.imapFolderState.updateMany({ where: {
        connectionId: fence.connectionId, folderPath: "INBOX", uidValidity: version, pendingUidValidity: null, lastUid: BigInt(previous),
      }, data: { lastUid: BigInt(next) } });
      if (!moved.count) throw new FenceLost();
      if (!outcome) return null;
      const identity = { connectionId: fence.connectionId, folderPath: "INBOX", uidValidity: version, uid: BigInt(next) };
      const existing = await tx.imapImport.findUnique({ where: { connectionId_folderPath_uidValidity_uid: identity } });
      if (existing) return null;
      if ("skipReason" in outcome) {
        await tx.imapImport.create({ data: { ...identity, skipReason: outcome.skipReason } });
        return outcome.skipReason;
      }
      // Resolve the destination under the same lock; never persist a stale mailbox snapshot.
      const inbox = await tx.folder.findUniqueOrThrow({ where: { mailboxId_kind: { mailboxId: fence.mailboxId, kind: "inbox" } } });
      const message = await tx.message.create({ data: { ...outcome.content, mailboxId: fence.mailboxId, folderId: inbox.id, sourceKey: null } });
      await tx.imapImport.create({ data: { ...identity, messageId: message.id } });
      return "imported" as const;
    }, checkBudget);
  }

  async acceptRebuild(userId: string, connectionId: string): Promise<void> {
    try {
      await this.database(() => this.db.$transaction(async (tx) => {
        // A no-op write locks the owned row without revoking a lease for a no-op acceptance.
        const owned = await tx.imapConnection.updateMany({ where: { id: connectionId, mailbox: { userId } }, data: { id: connectionId } });
        if (!owned.count) throw new ImapServiceError("not_found");
        const where = { connectionId_folderPath: { connectionId, folderPath: "INBOX" } };
        const state = await tx.imapFolderState.findUnique({ where });
        if (!state?.pendingUidValidity) return;
        await tx.imapConnection.update({ where: { id: connectionId }, data: { leaseToken: null, leaseExpiresAt: null } });
        await tx.imapFolderState.update({ where, data: { uidValidity: state.pendingUidValidity, lastUid: BigInt(0), pendingUidValidity: null } });
      }, transactionOptions));
    } catch (error) { if (error instanceof ImapServiceError) throw error; throw new ImapServiceError("database"); }
  }

  async runBatch(userId: string, connectionId: string): Promise<SyncResult> {
    const deadline = this.now().getTime() + BATCH_MS;
    const controller = new AbortController();
    let cancel!: (error: BudgetExpired) => void;
    const interrupted = new Promise<never>((_, reject) => { cancel = reject; });
    void interrupted.catch(() => {});
    const abort = () => { controller.abort(); cancel(new BudgetExpired()); };
    const timer = setTimeout(abort, BATCH_MS);
    const checkBudget = () => { if (controller.signal.aborted || this.now().getTime() >= deadline) { abort(); throw new BudgetExpired(); } };
    const wait = async <T>(work: () => Promise<T>) => {
      checkBudget();
      try {
        const value = await Promise.race([work(), interrupted]);
        checkBudget();
        return value;
      } catch (error) {
        // Aborting the transport can reject its promise before our cancellation
        // promise settles. That timeout belongs to the batch boundary.
        checkBudget();
        throw error;
      }
    };
    const progress: Extract<SyncResult, { status: "progress" }> = { status: "progress", imported: 0, skipped: 0, skippedByReason: {}, hasMore: true };
    let acquired: Acquired | undefined;
    let session: ImapSession | undefined;
    try {
      const result = await this.acquire(userId, connectionId);
      if (!("fence" in result)) return result;
      acquired = result;
      checkBudget();
      const input = await this.connectionInput(result);
      checkBudget();
      session = await wait(() => {
        const opening = this.transport.open(input, controller.signal);
        void opening.then((opened) => { if (controller.signal.aborted) void opened.close().catch(() => {}); }, () => {});
        return opening;
      });
      if (!/^[1-9]\d*$/u.test(session.uidValidity) || Number(session.uidValidity) > MAX_UID || !Number.isInteger(session.snapshotUpperUid) || session.snapshotUpperUid < 0 || session.snapshotUpperUid > MAX_UID) throw new ImapTransportError("connection");
      const { fence } = result;
      const generation = await this.reconcile(fence, session.uidValidity, checkBudget);
      if (generation.rebuild) {
        await this.mutate(fence, async (tx) => { await tx.imapConnection.update({ where: { id: connectionId }, data: { leaseToken: null, leaseExpiresAt: null } }); });
        return { status: "rebuild_required" };
      }
      let cursor = generation.cursor;
      let processed = 0;
      const mailbox = await this.database(() => this.db.mailbox.findUniqueOrThrow({ where: { id: fence.mailboxId } }));
      while (processed < BATCH_UIDS) {
        const page = await wait(() => session!.scanPage(cursor, BATCH_UIDS - processed));
        this.validatePage(page, cursor, session.snapshotUpperUid, BATCH_UIDS - processed);
        for (const uid of page.uids) {
          const read = await wait(() => session!.read(uid));
          let outcome: Outcome;
          if ("rejected" in read) outcome = { skipReason: read.rejected };
          else {
            try { outcome = { content: await wait(() => parseImportedMessage(read.source, { ...read, mailboxAddress: mailbox.address })) }; }
            catch (error) { if (!(error instanceof ImportedMessageError)) throw error; outcome = { skipReason: error.reason }; }
          }
          const committed = await this.checkpoint(fence, session.uidValidity, cursor, uid, checkBudget, outcome);
          cursor = uid; processed++;
          if (committed === "imported") progress.imported++;
          else if (committed) { progress.skipped++; progress.skippedByReason[committed] = (progress.skippedByReason[committed] ?? 0) + 1; }
        }
        // Even an empty page is durable scan progress. No inferred exhaustion or lookahead.
        await this.checkpoint(fence, session.uidValidity, cursor, page.scannedThrough, checkBudget);
        cursor = page.scannedThrough;
        if (page.exhausted) { progress.hasMore = false; break; }
      }
      await this.finish(fence);
      return progress;
    } catch (error) {
      if (!acquired) return { status: "failed", code: "database" };
      if (error instanceof FenceLost) return this.lost(acquired.fence);
      const code: ImapErrorCode | undefined = error instanceof BudgetExpired ? undefined :
        error instanceof DatabaseFailure ? "database" : error instanceof ImapTransportError ? error.code :
          error instanceof MicrosoftOAuthError ? error.code === "reauthorization_required" ? "reauthorization_required" : "oauth_unavailable" :
          error instanceof ImapServiceError && error.code !== "not_found" && error.code !== "configuration_changed" && error.code !== "duplicate_mailbox" ? error.code : "connection";
      try { await this.finish(acquired.fence, code); }
      catch (terminal) { return terminal instanceof FenceLost ? this.lost(acquired.fence) : { status: "failed", code: "database" }; }
      return code ? { status: "failed", code } : progress;
    } finally {
      clearTimeout(timer); controller.abort();
      if (session) {
        let cleanupTimer: ReturnType<typeof setTimeout> | undefined;
        try { await Promise.race([session.close(), new Promise<void>((resolve) => { cleanupTimer = setTimeout(resolve, 1000); })]); }
        catch { /* Cleanup diagnostics never replace a committed, safely classified result. */ }
        finally { clearTimeout(cleanupTimer); }
      }
    }
  }

  private async connectionInput({connection, fence}: Acquired): Promise<ImapTransportInput> {
    const owner = {userId:fence.userId,connectionId:connection.id};
    if (connection.authType === "password") {
      let password: string;
      try { password=decryptImapCredential(connection.encryptedCredential!,this.key(),owner); }
      catch { throw new ImapServiceError("credential_unavailable"); }
      try { return validateImapConnectionInput({host:connection.host,login:connection.login,password},this.allowedHosts()); }
      catch { throw new ImapServiceError("invalid_configuration"); }
    }
    if (connection.authType !== "microsoft_oauth") throw new ImapServiceError("credential_unavailable");
    if (connection.host !== MICROSOFT_IMAP_HOST || !this.allowedHosts().has(MICROSOFT_IMAP_HOST)) throw new ImapServiceError("invalid_configuration");
    let accountType;
    try { accountType = parseMicrosoftAccountType(connection.microsoftAccountType); }
    catch { throw new ImapServiceError("credential_unavailable"); }
    let credential;
    try { credential=decryptMicrosoftCredential(connection.encryptedCredential!,this.key(),owner,accountType); }
    catch { throw new ImapServiceError("credential_unavailable"); }
    const config=getMicrosoftConfig();
    const client=this.microsoftClient ?? (config ? new MicrosoftOAuthClient(config,fetch,this.now) : null);
    if (!credential.clientId || credential.clientId !== client?.clientId) throw new ImapServiceError("reauthorization_required");
    let tokens = credential.tokens;
    if (tokens.expiresAt <= this.now().getTime()+120000) {
      tokens=await client.forAccountType(accountType).refresh(tokens.refreshToken);
      let encrypted: string;
      try { encrypted=encryptMicrosoftCredential(tokens,this.key(),owner,accountType,client.clientId); }
      catch { throw new ImapServiceError("credential_unavailable"); }
      // Persist rotated refresh tokens even if the mail budget elapsed during exchange.
      // The lease, ownership, configuration generation and old envelope must all match.
      await this.mutate(fence,async tx => {
        const changed=await tx.imapConnection.updateMany({where:{...this.fenceWhere(fence),authType:"microsoft_oauth",microsoftAccountType:accountType,encryptedCredential:connection.encryptedCredential},data:{encryptedCredential:encrypted}});
        if (!changed.count) throw new FenceLost();
      });
    }
    return {host:connection.host,login:connection.login,authType:"microsoft_oauth",accessToken:tokens.accessToken};
  }

  private validatePage(page: ImapScanPage, cursor: number, upper: number, limit: number) {
    if (!Number.isInteger(page.scannedThrough) || page.scannedThrough < cursor || page.scannedThrough > Math.max(cursor, upper) ||
      (cursor < upper && page.scannedThrough === cursor) || page.exhausted !== (page.scannedThrough >= upper) ||
      !Array.isArray(page.uids) || page.uids.length > limit || page.uids.some((uid, index) => !Number.isInteger(uid) || uid <= (index ? page.uids[index - 1] : cursor) || uid > page.scannedThrough)) throw new ImapTransportError("connection");
  }
}
