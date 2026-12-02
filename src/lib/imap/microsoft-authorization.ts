import { createHash, randomBytes } from "node:crypto";
import type { Prisma, PrismaClient } from "@/generated/prisma/client";
import { loadEncryptionKey, type EncryptionKey } from "@/lib/auth/encryption";
import { mailboxInput } from "@/lib/mail/mailbox-input";
import { encryptPurpose, decryptPurpose } from "./credentials";
import { MicrosoftOAuthClient, MicrosoftOAuthError, parseMicrosoftAccountType, validToken, type MicrosoftAccountType } from "./microsoft-oauth";
import { requireMicrosoftSession } from "./microsoft-session";
import type { ImapConnectionService } from "./connection-service";
import type { MicrosoftAuthorizationView, MicrosoftAuthorizationPoll, MicrosoftAuthorizationCancel } from "./microsoft-device-types";

type MicrosoftIdentity = { accountType: MicrosoftAccountType; login?: string };
export type MicrosoftIntent = MicrosoftIdentity & ({ kind: "add"; address: string; name?: string } | { kind: "connect"; mailboxId: string } | { kind: "reauthorize"; mailboxId: string; connectionId: string; configVersion: number });
export type MicrosoftBeginIntent = (MicrosoftIdentity & ({ kind: "add"; address: string; name?: string } | { kind: "connect"; mailboxId: string })) | { kind: "reauthorize"; connectionId: string };
const digest = (s: string) => createHash("sha256").update(s).digest("hex");
const validId = (s: unknown): s is string => typeof s === "string" && s.length > 0 && s.length <= 100;
function validateIntent(value: unknown): MicrosoftIntent {
  const v = value as MicrosoftIntent;
  const accountType = parseMicrosoftAccountType(v?.accountType);
  let login: string | undefined;
  if (v.login !== undefined) {
    if (typeof v.login !== "string" || !v.login.trim() || v.login.length > 1024 || /[\x00-\x1f\x7f]/u.test(v.login)) throw new MicrosoftOAuthError("oauth_invalid");
    login = v.login.trim();
  }
  if (accountType === "personal" && login !== undefined) throw new MicrosoftOAuthError("oauth_invalid");
  const identity = {accountType, ...(login === undefined ? {} : {login})};
  if (v?.kind === "add") { const mailbox=mailboxInput(v); return {...identity,kind:"add",address:mailbox.address,name:mailbox.name ?? undefined}; }
  if (v?.kind === "connect" && validId(v.mailboxId)) return {...identity,kind:"connect",mailboxId:v.mailboxId};
  if (v?.kind === "reauthorize" && validId(v.mailboxId) && validId(v.connectionId) && Number.isSafeInteger(v.configVersion) && v.configVersion > 0 && login === undefined) return {...identity,kind:"reauthorize",mailboxId:v.mailboxId,connectionId:v.connectionId,configVersion:v.configVersion};
  throw new MicrosoftOAuthError("oauth_invalid");
}
type DeviceRequest = { status?: never; version: 1; deviceCode: string; clientId: string; intent: MicrosoftIntent };
type CompletionReceipt = { version: 1; status: "connected"; clientId: string; mailboxId: string };
const LEASE_MS = 60_000; // Bounds the 10-second token request and 20-second IMAP verification.
const pendingContext = (sessionHash: string, stateHash: string) => ["mailbox:microsoft:device:v1", sessionHash, stateHash];
const retryAfter = (date: Date, now: Date) => Math.max(1, Math.ceil((date.getTime() - now.getTime()) / 1000));
function authorizationHash(id: string) {
  if (typeof id !== "string" || !/^[A-Za-z0-9_-]{43}$/u.test(id)) throw new MicrosoftOAuthError("oauth_invalid");
  return digest(id);
}

export class MicrosoftAuthorizationService {
  constructor(
    private db: PrismaClient,
    private client: MicrosoftOAuthClient,
    private connections: ImapConnectionService,
    private key: EncryptionKey = loadEncryptionKey,
    private now: () => Date = () => new Date(),
    private currentClientId: () => string | null = () => client.clientId,
  ) {}

  private checkApplication(clientId: string) {
    if (!clientId || clientId !== this.client.clientId || clientId !== this.currentClientId()) throw new MicrosoftOAuthError("oauth_invalid");
  }

  async begin(token: string, input: MicrosoftBeginIntent): Promise<MicrosoftAuthorizationView> {
    const session = await requireMicrosoftSession(this.db, token, this.now());
    this.checkApplication(this.client.clientId);
    let intent: MicrosoftIntent;
    if (input?.kind === "reauthorize" && validId(input.connectionId)) {
      const row = await this.db.imapConnection.findFirst({where: {id: input.connectionId, mailbox: {userId: session.userId}, authType: "microsoft_oauth"}});
      if (!row) throw new MicrosoftOAuthError("oauth_invalid");
      intent = {kind: "reauthorize", connectionId: row.id, mailboxId: row.mailboxId, configVersion: row.configVersion, accountType: parseMicrosoftAccountType(row.microsoftAccountType)};
    } else {
      intent = validateIntent(input);
      if (intent.kind === "connect" && !await this.db.mailbox.findFirst({where: {id: intent.mailboxId, userId: session.userId, imapConnection: null}})) throw new MicrosoftOAuthError("oauth_invalid");
    }
    const authorizationId = randomBytes(32).toString("base64url"), stateHash = digest(authorizationId);
    // Reserve before network work: a newer begin supersedes even an in-flight request.
    await this.db.$transaction(async tx => {
      await tx.user.updateMany({where: {id: session.userId}, data: {id: session.userId}});
      await requireMicrosoftSession(tx, token, this.now(), session);
      this.checkApplication(this.client.clientId);
      await tx.microsoftAuthorization.deleteMany({where: {OR: [{sessionHash: session.sessionHash}, {expiresAt: {lte: this.now()}}]}});
      await tx.microsoftAuthorization.create({data: {stateHash, sessionHash: session.sessionHash, credentialVersion: session.credentialVersion,
        encryptedRequest: encryptPurpose({version: 1, clientId: this.client.clientId, intent, deviceCode: null}, this.key(), pendingContext(session.sessionHash, stateHash)),
        expiresAt: new Date(this.now().getTime() + LEASE_MS), intervalSeconds: 5, nextPollAt: new Date(this.now().getTime() + LEASE_MS)}});
    });
    try {
      const grant = await this.client.forAccountType(intent.accountType).beginDeviceAuthorization();
      await this.db.$transaction(async tx => {
        await tx.user.updateMany({where: {id: session.userId}, data: {id: session.userId}});
        await requireMicrosoftSession(tx, token, this.now(), session);
        this.checkApplication(this.client.clientId);
        if (grant.expiresAt <= this.now().getTime()) throw new MicrosoftOAuthError("oauth_expired");
        const changed = await tx.microsoftAuthorization.updateMany({where: {stateHash, sessionHash: session.sessionHash, expiresAt: {gt: this.now()}}, data: {
          encryptedRequest: encryptPurpose({version: 1, clientId: this.client.clientId, intent, deviceCode: grant.deviceCode}, this.key(), pendingContext(session.sessionHash, stateHash)),
          expiresAt: new Date(grant.expiresAt), intervalSeconds: grant.intervalSeconds, nextPollAt: new Date(this.now().getTime() + grant.intervalSeconds * 1000)}});
        if (!changed.count) throw new MicrosoftOAuthError("oauth_invalid");
      });
      return {authorizationId, userCode: grant.userCode, verificationUri: grant.verificationUri, expiresAt: grant.expiresAt, retryAfterSeconds: grant.intervalSeconds};
    } catch (error) {
      await this.db.microsoftAuthorization.deleteMany({where: {stateHash, sessionHash: session.sessionHash}});
      throw error;
    }
  }

  private readRequest(row: { encryptedRequest: string; sessionHash: string; stateHash: string }): DeviceRequest | CompletionReceipt {
    let request: DeviceRequest | CompletionReceipt;
    try {
      request = decryptPurpose(row.encryptedRequest, this.key(), pendingContext(row.sessionHash, row.stateHash)) as DeviceRequest | CompletionReceipt;
      if (request?.version !== 1) throw Error();
      if (request.status === "connected") {
        if (!validId(request.mailboxId)) throw Error();
      } else {
        if (request.status !== undefined || !validToken(request.deviceCode)) throw Error();
        request.intent = validateIntent(request.intent);
      }
    } catch { throw new MicrosoftOAuthError("oauth_invalid"); }
    this.checkApplication(request.clientId);
    return request;
  }

  async cancel(token: string, authorizationId: string): Promise<MicrosoftAuthorizationCancel> {
    const stateHash = authorizationHash(authorizationId);
    const session = await requireMicrosoftSession(this.db, token, this.now());
    return this.db.$transaction(async tx => {
      // Serialize cancellation with the final connection write, so the winner is observable.
      await tx.user.updateMany({where: {id: session.userId}, data: {id: session.userId}});
      await requireMicrosoftSession(tx, token, this.now(), session);
      const row = await tx.microsoftAuthorization.findUnique({where: {stateHash}});
      if (!row || row.sessionHash !== session.sessionHash || row.credentialVersion !== session.credentialVersion) throw new MicrosoftOAuthError("oauth_invalid");
      if (row.expiresAt <= this.now()) throw new MicrosoftOAuthError("oauth_expired");
      const request = this.readRequest(row);
      if (request.status === "connected") return {status: "connected", mailboxId: request.mailboxId};
      await tx.microsoftAuthorization.delete({where: {stateHash}});
      return {status: "cancelled"};
    });
  }

  async poll(token: string, authorizationId: string): Promise<MicrosoftAuthorizationPoll> {
    const stateHash = authorizationHash(authorizationId);
    const session = await requireMicrosoftSession(this.db, token, this.now());
    const leaseToken = randomBytes(32).toString("base64url");
    const claimed = await this.db.$transaction(async tx => {
      await tx.user.updateMany({where: {id: session.userId}, data: {id: session.userId}});
      await requireMicrosoftSession(tx, token, this.now(), session);
      const row = await tx.microsoftAuthorization.findUnique({where: {stateHash}});
      if (!row || row.sessionHash !== session.sessionHash || row.credentialVersion !== session.credentialVersion) throw new MicrosoftOAuthError("oauth_invalid");
      if (row.expiresAt <= this.now()) throw new MicrosoftOAuthError("oauth_expired");
      const request = this.readRequest(row);
      if (request.status === "connected") return {status: "connected" as const, mailboxId: request.mailboxId};
      const waitUntil = row.leaseExpiresAt && row.leaseExpiresAt > row.nextPollAt ? row.leaseExpiresAt : row.nextPollAt;
      if (waitUntil > this.now()) return {status: "pending" as const, retryAfterSeconds: retryAfter(waitUntil, this.now())};
      const leaseExpiresAt = new Date(this.now().getTime() + LEASE_MS);
      await tx.microsoftAuthorization.update({where: {stateHash}, data: {leaseToken, leaseExpiresAt, nextPollAt: new Date(this.now().getTime() + row.intervalSeconds * 1000)}});
      return {request, intervalSeconds: row.intervalSeconds};
    });
    if (claimed.status === "pending" || claimed.status === "connected") return claimed;
    const where = (): Prisma.MicrosoftAuthorizationWhereInput => ({stateHash, sessionHash: session.sessionHash, credentialVersion: session.credentialVersion, leaseToken, leaseExpiresAt: {gt: this.now()}, expiresAt: {gt: this.now()}});
    try {
      const result = await this.client.forAccountType(claimed.request.intent.accountType).pollDeviceAuthorization(claimed.request.deviceCode);
      if (result.status !== "authorized") {
        return await this.db.$transaction(async tx => {
          await tx.user.updateMany({where: {id: session.userId}, data: {id: session.userId}});
          await requireMicrosoftSession(tx, token, this.now(), session);
          this.checkApplication(claimed.request.clientId);
          const intervalSeconds = claimed.intervalSeconds + (result.status === "slow_down" ? 5 : 0);
          const changed = await tx.microsoftAuthorization.updateMany({where: where(), data: {intervalSeconds, nextPollAt: new Date(this.now().getTime() + intervalSeconds * 1000), leaseToken: null, leaseExpiresAt: null}});
          if (!changed.count) throw new MicrosoftOAuthError("oauth_invalid");
          return {status: "pending" as const, retryAfterSeconds: intervalSeconds};
        });
      }
      // Avoid unnecessary IMAP work if cancellation happened during the token request.
      await requireMicrosoftSession(this.db, token, this.now(), session);
      this.checkApplication(claimed.request.clientId);
      if (!await this.db.microsoftAuthorization.findFirst({where: where()})) throw new MicrosoftOAuthError("oauth_invalid");
      const guard = async (tx: Prisma.TransactionClient, mailboxId: string) => {
        this.checkApplication(claimed.request.clientId);
        // Consume the secret grant, retaining only a read-only result until its original expiry.
        const consumed = await tx.microsoftAuthorization.updateMany({where: where(), data: {
          encryptedRequest: encryptPurpose({version: 1, status: "connected", clientId: claimed.request.clientId, mailboxId}, this.key(), pendingContext(session.sessionHash, stateHash)),
          leaseToken: null, leaseExpiresAt: null,
        }});
        if (!consumed.count) throw new MicrosoftOAuthError("oauth_invalid");
      };
      const connection = await this.connections.authorizeMicrosoft(token, session, claimed.request.intent, result.tokens, this.now, claimed.request.clientId, guard);
      return {status: "connected", mailboxId: connection.mailboxId};
    } catch (error) {
      // Never remove a newer authorization or a different poll's claim.
      await this.db.microsoftAuthorization.deleteMany({where: {stateHash, sessionHash: session.sessionHash, leaseToken}});
      throw error;
    }
  }
}
