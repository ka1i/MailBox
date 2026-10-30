export class LoginRateLimiter {
  private attempts = 0;
  private windowStart: number | undefined;

  consume(now = Date.now()): boolean {
    if (this.windowStart === undefined || now - this.windowStart >= 60_000 || now < this.windowStart) {
      this.windowStart = now;
      this.attempts = 0;
    }
    if (this.attempts >= 5) return false;
    this.attempts++;
    return true;
  }
}

const globalLimiter = globalThis as typeof globalThis & { mailboxLoginLimiter?: LoginRateLimiter };
export const loginRateLimiter = globalLimiter.mailboxLoginLimiter ??= new LoginRateLimiter();
