import type { PrismaClient } from "@/generated/prisma/client";
import type { AuthUser } from "./types";
import { DUMMY_PASSWORD_HASH, hashPassword, verifyPassword } from "./password";
import { hashSessionToken, isSessionToken, newSession } from "./session";
import { normalizeUsername, passwordError } from "./validation";

type AuthSession = { token: string; expiresAt: Date; user: AuthUser };

export class SetupClosedError extends Error {}
export class InvalidCredentialsError extends Error {}

export class AuthService {
  constructor(private db: PrismaClient, private now: () => Date = () => new Date()) {}

  async isInitialized(): Promise<boolean> {
    return (await this.db.appState.findUnique({ where: { id: 1 } })) !== null;
  }

  async setup(rawUsername: string, password: string): Promise<AuthUser> {
    const username = normalizeUsername(rawUsername);
    if (!username || passwordError(password)) throw new InvalidCredentialsError();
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

  async login(rawUsername: string, password: string): Promise<AuthSession | null> {
    const username = normalizeUsername(rawUsername);
    if (!username || !password || password.length > 128) return null;
    const user = await this.db.user.findUnique({ where: { usernameKey: username.toLowerCase() } });
    const valid = await verifyPassword(user?.passwordHash ?? DUMMY_PASSWORD_HASH, password);
    if (!user || !valid) return null;
    const session = newSession(this.now());
    await this.db.session.deleteMany({ where: { expiresAt: { lte: this.now() } } });
    await this.db.session.create({
      data: {
        tokenHash: session.tokenHash,
        expiresAt: session.expiresAt,
        userId: user.id,
        credentialVersion: user.credentialVersion,
      },
    });
    if (await this.getSessionUser(session.token) === null) return null;
    return { token: session.token, expiresAt: session.expiresAt, user: { id: user.id, username: user.username } };
  }

  async getSessionUser(token: string): Promise<AuthUser | null> {
    if (!isSessionToken(token)) return null;
    const session = await this.db.session.findUnique({
      where: { tokenHash: hashSessionToken(token) },
      select: {
        credentialVersion: true, expiresAt: true,
        user: { select: { id: true, username: true, credentialVersion: true } },
      },
    });
    if (!session || session.expiresAt <= this.now() || session.credentialVersion !== session.user.credentialVersion) return null;
    return { id: session.user.id, username: session.user.username };
  }

  async logout(token: string): Promise<void> {
    if (isSessionToken(token)) {
      await this.db.session.deleteMany({ where: { tokenHash: hashSessionToken(token) } });
    }
  }

  async resetPassword(rawUsername: string, password: string): Promise<void> {
    const username = normalizeUsername(rawUsername);
    if (!username || passwordError(password)) throw new InvalidCredentialsError();
    const passwordHash = await hashPassword(password);
    await this.db.$transaction(async (tx) => {
      const user = await tx.user.update({
        where: { usernameKey: username.toLowerCase() },
        data: { passwordHash, credentialVersion: { increment: 1 } },
      });
      await tx.session.deleteMany({ where: { userId: user.id } });
    });
  }
}
