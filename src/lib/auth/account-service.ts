import type { Prisma, PrismaClient, Session } from "@/generated/prisma/client";
import { hashPassword, verifyPassword } from "./password";
import { hashSessionToken, isSessionToken } from "./session";
import {
  encryptSecret,
  decryptSecret,
  loadEncryptionKey,
  type EncryptionKey,
} from "./encryption";
import {
  newTotp,
  totpCounter,
  consumeSecondFactor,
  createRecoveryCodes,
} from "./two-factor";
import { passwordError } from "./validation";

export class AccountInputError extends Error {}
export class AccountSessionError extends Error {}

export class AccountService {
  constructor(
    private db: PrismaClient,
    private now: () => Date = () => new Date(),
    private key: EncryptionKey = loadEncryptionKey,
  ) {}

  private async findSession(
    db: Prisma.TransactionClient,
    token: string,
    now: Date,
  ) {
    if (!isSessionToken(token)) return null;
    const session = await db.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      include: { user: true },
    });
    if (
      !session ||
      session.expiresAt <= now ||
      session.credentialVersion !== session.user.credentialVersion
    )
      return null;
    return session;
  }

  private async session(token: string) {
    const session = await this.findSession(this.db, token, this.now());
    if (!session) throw new AccountSessionError();
    return session;
  }

  private async assertSession(tx: Prisma.TransactionClient, session: Session) {
    const current = await tx.session.findFirst({
      where: {
        tokenHash: session.tokenHash,
        userId: session.userId,
        credentialVersion: session.credentialVersion,
        expiresAt: { gt: this.now() },
        user: { credentialVersion: session.credentialVersion },
      },
    });
    if (!current) throw new AccountSessionError();
  }

  private async securityStatus(
    db: Prisma.TransactionClient,
    user: { id: string; twoFactorSecret: string | null },
  ) {
    return {
      twoFactorEnabled: !!user.twoFactorSecret,
      recoveryRemaining: await db.recoveryCode.count({
        where: { userId: user.id },
      }),
    };
  }

  private async activeSessions(
    db: Prisma.TransactionClient,
    current: Session,
    now: Date,
  ) {
    const sessions = await db.session.findMany({
      where: {
        userId: current.userId,
        expiresAt: { gt: now },
        credentialVersion: current.credentialVersion,
      },
      select: { tokenHash: true, createdAt: true, expiresAt: true },
    });
    // SQLite text dates and Unix milliseconds only share an ordering once parsed.
    sessions.sort((left, right) =>
      right.createdAt.getTime() - left.createdAt.getTime() || left.tokenHash.localeCompare(right.tokenHash),
    );
    return sessions.map((s) => ({
      id: s.tokenHash,
      createdAt: s.createdAt.toISOString(),
      expiresAt: s.expiresAt.toISOString(),
      current: s.tokenHash === current.tokenHash,
    }));
  }

  async settings(token: string | undefined) {
    if (!token) return null;
    return this.db.$transaction(async (tx) => {
      const now = this.now();
      const session = await this.findSession(tx, token, now);
      if (!session) return null;
      return {
        username: session.user.username,
        ...(await this.securityStatus(tx, session.user)),
        sessions: await this.activeSessions(tx, session, now),
      };
    });
  }

  async status(token: string) {
    const session = await this.session(token);
    return this.securityStatus(this.db, session.user);
  }

  async listSessions(token: string) {
    const session = await this.session(token);
    return this.activeSessions(this.db, session, this.now());
  }

  async revokeSession(token: string, id: string) {
    const session = await this.session(token);
    await this.db.$transaction(async (tx) => {
      await this.assertSession(tx, session);
      const result = await tx.session.deleteMany({
        where: { tokenHash: id, userId: session.userId },
      });
      if (result.count) return;
      const foreign = await tx.session.findUnique({
        where: { tokenHash: id },
        select: { tokenHash: true },
      });
      if (foreign) {
        throw new AccountInputError("无法退出该会话。");
      }
    });
  }

  async revokeOtherSessions(token: string) {
    const session = await this.session(token);
    await this.db.$transaction(async (tx) => {
      await this.assertSession(tx, session);
      await tx.session.deleteMany({
        where: {
          userId: session.userId,
          tokenHash: { not: session.tokenHash },
        },
      });
      await tx.loginChallenge.deleteMany({ where: { userId: session.userId } });
    });
  }

  async changePassword(
    token: string,
    currentPassword: string,
    newPassword: string,
  ) {
    const session = await this.session(token);
    const error = passwordError(newPassword);
    if (error) throw new AccountInputError(error);
    if (
      currentPassword.length > 128 ||
      !(await verifyPassword(session.user.passwordHash, currentPassword))
    )
      throw new AccountInputError("当前密码不正确。");
    const passwordHash = await hashPassword(newPassword);
    await this.db.$transaction(async (tx) => {
      await this.assertSession(tx, session);
      const result = await tx.user.updateMany({
        where: {
          id: session.userId,
          credentialVersion: session.credentialVersion,
        },
        data: { passwordHash, credentialVersion: { increment: 1 } },
      });
      if (!result.count) throw new AccountSessionError();
      await tx.session.deleteMany({ where: { userId: session.userId } });
      await tx.loginChallenge.deleteMany({ where: { userId: session.userId } });
    });
  }

  async beginEnrollment(token: string, password: string) {
    const session = await this.session(token);
    if (session.user.twoFactorSecret)
      throw new AccountInputError("两步验证已开启。");
    if (
      password.length > 128 ||
      !(await verifyPassword(session.user.passwordHash, password))
    )
      throw new AccountInputError("当前密码不正确。");
    const totp = newTotp(session.user.username);
    await this.db.$transaction(async (tx) => {
      await this.assertSession(tx, session);
      const now = this.now();
      await tx.twoFactorEnrollment.deleteMany({
        where: { expiresAt: { lte: now } },
      });
      const configuration = {
        secret: encryptSecret(totp.secret, this.key(), session.userId),
        expiresAt: new Date(now.getTime() + 10 * 60_000),
      };
      await tx.twoFactorEnrollment.upsert({
        where: { sessionHash: session.tokenHash },
        create: { sessionHash: session.tokenHash, ...configuration },
        update: configuration,
      });
    });
    return totp;
  }

  private async securityChanged(
    tx: Prisma.TransactionClient,
    userId: string,
    version: number,
    sessionHash: string,
  ) {
    const result = await tx.user.updateMany({
      where: { id: userId, credentialVersion: version },
      data: { credentialVersion: { increment: 1 } },
    });
    if (!result.count) throw new AccountSessionError();
    await tx.session.update({
      where: { tokenHash: sessionHash },
      data: { credentialVersion: version + 1 },
    });
    await tx.session.deleteMany({
      where: { userId, tokenHash: { not: sessionHash } },
    });
    await tx.loginChallenge.deleteMany({ where: { userId } });
    await tx.twoFactorEnrollment.deleteMany({ where: { sessionHash } });
  }

  async confirmEnrollment(token: string, code: string) {
    const session = await this.session(token);
    const batch = await this.db.$transaction(async (tx) => {
      await this.assertSession(tx, session);
      const enrollment = await tx.twoFactorEnrollment.findUnique({
        where: { sessionHash: session.tokenHash },
      });
      if (!enrollment || session.user.twoFactorSecret) return null;
      const now = this.now();
      if (enrollment.expiresAt <= now) {
        await tx.twoFactorEnrollment.delete({
          where: { sessionHash: session.tokenHash },
        });
        return null;
      }
      const counter = totpCounter(
        decryptSecret(enrollment.secret, this.key(), session.userId),
        code.trim(),
        now,
      );
      if (counter === null)
        throw new AccountInputError("验证码不正确或已过期。");
      await tx.user.update({
        where: { id: session.userId },
        data: { twoFactorSecret: enrollment.secret, twoFactorCounter: counter },
      });
      const batch = await createRecoveryCodes(tx, session.userId);
      await this.securityChanged(
        tx,
        session.userId,
        session.credentialVersion,
        session.tokenHash,
      );
      return batch;
    });
    if (!batch) throw new AccountInputError("配置已过期，请重新开始。");
    return batch;
  }

  async disableTwoFactor(
    token: string,
    password: string,
    code: string,
    recovery: boolean,
  ) {
    const session = await this.session(token);
    if (
      password.length > 128 ||
      !(await verifyPassword(session.user.passwordHash, password))
    )
      throw new AccountInputError("当前密码不正确。");
    await this.db.$transaction(async (tx) => {
      await this.assertSession(tx, session);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: session.userId },
      });
      if (user.credentialVersion !== session.credentialVersion)
        throw new AccountSessionError();
      if (
        !(await consumeSecondFactor(
          tx,
          user,
          code,
          recovery,
          this.now(),
          this.key,
        ))
      )
        throw new AccountInputError("验证码不正确或已使用。");
      await tx.user.update({
        where: { id: user.id },
        data: { twoFactorSecret: null, twoFactorCounter: -1 },
      });
      await tx.recoveryCode.deleteMany({ where: { userId: user.id } });
      await this.securityChanged(
        tx,
        user.id,
        session.credentialVersion,
        session.tokenHash,
      );
    });
  }

  async regenerateRecoveryCodes(
    token: string,
    password: string,
    code: string,
    recovery: boolean,
  ) {
    const session = await this.session(token);
    if (
      password.length > 128 ||
      !(await verifyPassword(session.user.passwordHash, password))
    )
      throw new AccountInputError("当前密码不正确。");
    return this.db.$transaction(async (tx) => {
      await this.assertSession(tx, session);
      const user = await tx.user.findUniqueOrThrow({
        where: { id: session.userId },
      });
      if (user.credentialVersion !== session.credentialVersion)
        throw new AccountSessionError();
      if (
        !(await consumeSecondFactor(
          tx,
          user,
          code,
          recovery,
          this.now(),
          this.key,
        ))
      )
        throw new AccountInputError("验证码不正确或已使用。");
      return createRecoveryCodes(tx, user.id);
    });
  }
}
