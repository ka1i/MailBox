import type { PrismaClient } from "@/generated/prisma/client";
import { loadEncryptionKey, type EncryptionKey } from "./encryption";
import { consumeSecondFactor } from "./two-factor";
import type { AuthUser } from "./types";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "./password";
import { hashSessionToken, isSessionToken, newSession } from "./session";
import { normalizeUsername, passwordError } from "./validation";

type AuthSession = { token: string; expiresAt: Date; user: AuthUser };

export class SetupClosedError extends Error {}
export class InvalidCredentialsError extends Error {}

export class AuthService {
  constructor(
    private db: PrismaClient,
    private now: () => Date = () => new Date(),
    private key: EncryptionKey = loadEncryptionKey,
  ) {}

  private async removeExpiredLoginData(db: Pick<PrismaClient, "session" | "twoFactorEnrollment">) {
    const expired = { expiresAt: { lte: this.now() } };
    await db.session.deleteMany({ where: expired });
    await db.twoFactorEnrollment.deleteMany({ where: expired });
  }

  async isInitialized(): Promise<boolean> {
    return (await this.db.appState.findUnique({ where: { id: 1 } })) !== null;
  }

  async setup(rawUsername: string, password: string): Promise<AuthUser> {
    const username = normalizeUsername(rawUsername);
    if (!username || passwordError(password))
      throw new InvalidCredentialsError();
    if (await this.isInitialized()) throw new SetupClosedError();
    const passwordHash = await hashPassword(password);
    try {
      return await this.db.$transaction(async (tx) => {
        // The singleton primary key arbitrates concurrent setup requests atomically.
        await tx.appState.create({ data: { id: 1 } });
        return tx.user.create({
          data: { username, usernameKey: username.toLowerCase(), passwordHash },
          select: { id: true, username: true },
        });
      });
    } catch (error) {
      // Let a competing connection finish its transaction after a SQLite busy error.
      for (let attempt = 0; attempt < 3; attempt++) {
        if (await this.isInitialized()) throw new SetupClosedError();
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw error;
    }
  }

  async login(
    rawUsername: string,
    password: string,
  ): Promise<AuthSession | null> {
    const username = normalizeUsername(rawUsername);
    if (!username || !password || password.length > 128) return null;
    const user = await this.db.user.findUnique({
      where: { usernameKey: username.toLowerCase() },
    });
    const valid = await verifyPassword(
      user?.passwordHash ?? DUMMY_PASSWORD_HASH,
      password,
    );
    if (!user || !valid || user.twoFactorSecret) return null;
    const session = newSession(this.now());
    await this.removeExpiredLoginData(this.db);
    await this.db.session.create({
      data: {
        tokenHash: session.tokenHash,
        expiresAt: session.expiresAt,
        userId: user.id,
        credentialVersion: user.credentialVersion,
      },
    });
    if ((await this.getSessionUser(session.token)) === null) return null;
    return {
      token: session.token,
      expiresAt: session.expiresAt,
      user: { id: user.id, username: user.username },
    };
  }

  async startLogin(
    rawUsername: string,
    password: string,
  ): Promise<{
    session?: AuthSession;
    challenge?: { token: string; expiresAt: Date };
  } | null> {
    const username = normalizeUsername(rawUsername);
    if (!username || !password || password.length > 128) return null;
    const user = await this.db.user.findUnique({
      where: { usernameKey: username.toLowerCase() },
    });
    if (!user?.twoFactorSecret) {
      const session = await this.login(rawUsername, password);
      return session ? { session } : null;
    }
    if (!(await verifyPassword(user.passwordHash, password))) return null;
    const challenge = newSession(this.now());
    const expiresAt = new Date(this.now().getTime() + 5 * 60_000);
    await this.db.loginChallenge.deleteMany({
      where: { expiresAt: { lte: this.now() } },
    });
    await this.db.loginChallenge.create({
      data: {
        tokenHash: challenge.tokenHash,
        userId: user.id,
        credentialVersion: user.credentialVersion,
        expiresAt,
      },
    });
    return { challenge: { token: challenge.token, expiresAt } };
  }

  async completeLogin(
    token: string,
    code: string,
    recovery: boolean,
  ): Promise<AuthSession | null> {
    if (!isSessionToken(token) || code.length > 100) return null;
    const tokenHash = hashSessionToken(token);
    // Failed attempts must persist even when the factor-validation transaction rolls back.
    const attempt = await this.db.loginChallenge.updateMany({
      where: { tokenHash, expiresAt: { gt: this.now() }, attempts: { lt: 5 } },
      data: { attempts: { increment: 1 } },
    });
    if (!attempt.count) return null;
    return this.db.$transaction(async (tx) => {
      const challenge = await tx.loginChallenge.findUnique({
        where: { tokenHash },
        include: { user: true },
      });
      if (
        !challenge ||
        challenge.expiresAt <= this.now() ||
        challenge.credentialVersion !== challenge.user.credentialVersion
      )
        return null;
      if (
        !(await consumeSecondFactor(
          tx,
          challenge.user,
          code,
          recovery,
          this.now(),
          this.key,
        ))
      )
        return null;
      const consumed = await tx.loginChallenge.deleteMany({
        where: { tokenHash },
      });
      if (!consumed.count) return null;
      await this.removeExpiredLoginData(tx);
      const session = newSession(this.now());
      await tx.session.create({
        data: {
          tokenHash: session.tokenHash,
          userId: challenge.userId,
          credentialVersion: challenge.credentialVersion,
          expiresAt: session.expiresAt,
        },
      });
      return {
        token: session.token,
        expiresAt: session.expiresAt,
        user: { id: challenge.user.id, username: challenge.user.username },
      };
    });
  }

  async getSessionUser(token: string): Promise<AuthUser | null> {
    if (!isSessionToken(token)) return null;
    const session = await this.db.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        credentialVersion: true,
        expiresAt: true,
        user: { select: { id: true, username: true, credentialVersion: true } },
      },
    });
    if (
      !session ||
      session.expiresAt <= this.now() ||
      session.credentialVersion !== session.user.credentialVersion
    )
      return null;
    return { id: session.user.id, username: session.user.username };
  }

  async logout(token: string): Promise<void> {
    if (isSessionToken(token)) {
      await this.db.session.deleteMany({
        where: { tokenHash: hashSessionToken(token) },
      });
    }
  }

  async resetPassword(rawUsername: string, password: string): Promise<void> {
    const username = normalizeUsername(rawUsername);
    if (!username || passwordError(password))
      throw new InvalidCredentialsError();
    const passwordHash = await hashPassword(password);
    await this.db.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { usernameKey: username.toLowerCase() },
        data: { passwordHash, credentialVersion: { increment: 1 } },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
      await tx.loginChallenge.deleteMany({ where: { userId: user.id } });
    });
  }
}
