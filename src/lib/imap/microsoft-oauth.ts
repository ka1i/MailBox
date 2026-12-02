import { MICROSOFT_APPLICATION_CLIENT_ID } from "./microsoft-application";

export type MicrosoftAccountType = "personal" | "organization";
export function parseMicrosoftAccountType(value: unknown): MicrosoftAccountType {
  if (value !== "personal" && value !== "organization") throw new MicrosoftOAuthError("oauth_invalid");
  return value;
}
function authority(type: MicrosoftAccountType) {
  return `https://login.microsoftonline.com/${parseMicrosoftAccountType(type) === "personal" ? "consumers" : "organizations"}/oauth2/v2.0`;
}
export const MICROSOFT_IMAP_HOST = "outlook.office365.com";
export const MICROSOFT_IMAP_SCOPE = "https://outlook.office.com/IMAP.AccessAsUser.All";
const SCOPES = `${MICROSOFT_IMAP_SCOPE} offline_access`;
const REQUEST_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 65_536;
const MAX_LIFETIME_SECONDS = 86_400;
const MIN_POLL_INTERVAL_SECONDS = 5;
const MAX_POLL_INTERVAL_SECONDS = 300;
export type MicrosoftTokens = { version: 1; accessToken: string; refreshToken: string; expiresAt: number };
export type MicrosoftConfig = { clientId: string };
export type MicrosoftDeviceGrant = { deviceCode: string; userCode: string; verificationUri: string; expiresAt: number; intervalSeconds: number };
export type MicrosoftDevicePoll = { status: "authorized"; tokens: MicrosoftTokens } | { status: "pending" } | { status: "slow_down" };
export class MicrosoftOAuthError extends Error {
  constructor(readonly code: "oauth_unavailable" | "reauthorization_required" | "oauth_invalid" | "oauth_cancelled" | "oauth_unconfigured" | "oauth_expired") { super(code); }
}
function validClientId(value: unknown): value is string {
  return typeof value === "string" && value.length > 0 && value.length <= 256 && /^[A-Za-z0-9._-]+$/u.test(value);
}
export function getMicrosoftConfig(): MicrosoftConfig | null {
  const clientId = process.env.MICROSOFT_CLIENT_ID?.trim() || MICROSOFT_APPLICATION_CLIENT_ID;
  return validClientId(clientId) ? { clientId } : null;
}
export function validToken(value: unknown): value is string { return typeof value === "string" && value.length > 0 && value.length <= 32768 && !/[\x00-\x20\x7f]/u.test(value); }
export function validateMicrosoftTokens(value: unknown): MicrosoftTokens {
  const v = value as MicrosoftTokens | null;
  if (!v || v.version !== 1 || !validToken(v.accessToken) || !validToken(v.refreshToken) || !Number.isSafeInteger(v.expiresAt) || v.expiresAt <= 0) throw new MicrosoftOAuthError("oauth_invalid");
  return { version: 1, accessToken: v.accessToken, refreshToken: v.refreshToken, expiresAt: v.expiresAt };
}
function validLifetime(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 1 && value <= MAX_LIFETIME_SECONDS;
}
function verificationUri(value: unknown): string {
  if (typeof value !== "string" || value.length > 256) throw new MicrosoftOAuthError("oauth_unavailable");
  const url = new URL(value);
  // Only the documented Microsoft device sign-in page may be sent to the browser.
  if (url.protocol !== "https:" || !["microsoft.com", "www.microsoft.com"].includes(url.hostname) || url.pathname !== "/devicelogin" || url.username || url.password || url.port || value.includes("?") || value.includes("#") || value !== url.href) throw new MicrosoftOAuthError("oauth_unavailable");
  return url.href;
}

/** Fixed Microsoft endpoints; injection changes HTTP implementation, never production configuration. */
export class MicrosoftOAuthClient {
  readonly clientId: string;
  constructor(config: MicrosoftConfig, private request: typeof fetch = fetch, private now: () => Date = () => new Date(), private accountType: MicrosoftAccountType = "personal") {
    parseMicrosoftAccountType(accountType);
    if (!validClientId(config.clientId)) throw new MicrosoftOAuthError("oauth_unconfigured");
    this.clientId = config.clientId;
  }
  forAccountType(type: MicrosoftAccountType): MicrosoftOAuthClient {
    return new MicrosoftOAuthClient({ clientId: this.clientId }, this.request, this.now, parseMicrosoftAccountType(type));
  }
  async beginDeviceAuthorization(): Promise<MicrosoftDeviceGrant> {
    const { value, ok } = await this.post("devicecode", {});
    if (!ok || !validToken(value.device_code) || typeof value.user_code !== "string" || !/^[A-Za-z0-9-]{1,128}$/u.test(value.user_code) || !validLifetime(value.expires_in)) throw new MicrosoftOAuthError("oauth_unavailable");
    const interval = value.interval === undefined ? MIN_POLL_INTERVAL_SECONDS : value.interval;
    if (typeof interval !== "number" || !Number.isSafeInteger(interval) || interval < 1 || interval > MAX_POLL_INTERVAL_SECONDS) throw new MicrosoftOAuthError("oauth_unavailable");
    try {
      return { deviceCode: value.device_code, userCode: value.user_code, verificationUri: verificationUri(value.verification_uri), expiresAt: this.expiresAt(value.expires_in), intervalSeconds: Math.max(MIN_POLL_INTERVAL_SECONDS, interval) };
    } catch { throw new MicrosoftOAuthError("oauth_unavailable"); }
  }
  async pollDeviceAuthorization(deviceCode: string): Promise<MicrosoftDevicePoll> {
    if (!validToken(deviceCode)) throw new MicrosoftOAuthError("oauth_invalid");
    const { value, ok, status } = await this.post("token", { grant_type: "urn:ietf:params:oauth:grant-type:device_code", device_code: deviceCode });
    if (!ok) {
      if (status === 400) {
        if (value.error === "authorization_pending") return { status: "pending" };
        if (value.error === "slow_down") return { status: "slow_down" };
        if (value.error === "authorization_declined" || value.error === "access_denied") throw new MicrosoftOAuthError("oauth_cancelled");
        if (value.error === "expired_token") throw new MicrosoftOAuthError("oauth_expired");
        if (value.error === "bad_verification_code" || value.error === "invalid_grant") throw new MicrosoftOAuthError("oauth_invalid");
      }
      throw new MicrosoftOAuthError("oauth_unavailable");
    }
    return { status: "authorized", tokens: this.tokens(value) };
  }
  async refresh(refreshToken: string): Promise<MicrosoftTokens> {
    if (!validToken(refreshToken)) throw new MicrosoftOAuthError("oauth_invalid");
    const { value, ok, status } = await this.post("token", { grant_type: "refresh_token", refresh_token: refreshToken });
    if (!ok) throw new MicrosoftOAuthError(status === 400 && (value.error === "invalid_grant" || value.error === "interaction_required") ? "reauthorization_required" : "oauth_unavailable");
    return this.tokens(value, refreshToken);
  }
  private expiresAt(seconds: number): number {
    const expiry = this.now().getTime() + seconds * 1000;
    if (!Number.isSafeInteger(expiry) || expiry <= 0) throw new MicrosoftOAuthError("oauth_unavailable");
    return expiry;
  }
  private tokens(value: Record<string, unknown>, previousRefreshToken?: string): MicrosoftTokens {
    if (value.token_type !== "Bearer" || !validLifetime(value.expires_in) || typeof value.scope !== "string" || !value.scope.split(" ").includes(MICROSOFT_IMAP_SCOPE)) throw new MicrosoftOAuthError("oauth_unavailable");
    try { return validateMicrosoftTokens({ version: 1, accessToken: value.access_token, refreshToken: value.refresh_token === undefined ? previousRefreshToken : value.refresh_token, expiresAt: this.expiresAt(value.expires_in) }); }
    catch { throw new MicrosoftOAuthError("oauth_unavailable"); }
  }
  private async post(endpoint: "devicecode" | "token", fields: Record<string, string>): Promise<{ value: Record<string, unknown>; ok: boolean; status: number }> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    // Race both fetch and body reads: injected transports may ignore AbortSignal.
    const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { controller.abort(); reject(new MicrosoftOAuthError("oauth_unavailable")); }, REQUEST_TIMEOUT_MS); });
    try {
      const result = await Promise.race([this.request(`${authority(this.accountType)}/${endpoint}`, { method: "POST", redirect: "error", cache: "no-store", signal: controller.signal, headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: this.clientId, scope: SCOPES, ...fields }) }), timeout]);
      if (!result.body) throw new MicrosoftOAuthError("oauth_unavailable");
      const reader = result.body.getReader();
      let bytes = 0;
      const chunks: Uint8Array[] = [];
      try {
        for (;;) {
          const part = await Promise.race([reader.read(), timeout]);
          if (part.done) break;
          bytes += part.value.length;
          if (bytes > MAX_RESPONSE_BYTES) throw new MicrosoftOAuthError("oauth_unavailable");
          chunks.push(part.value);
        }
      } finally { void reader.cancel().catch(() => {}); }
      const value: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
      if (!value || typeof value !== "object" || Array.isArray(value)) throw new MicrosoftOAuthError("oauth_unavailable");
      return { value: value as Record<string, unknown>, ok: result.ok, status: result.status };
    } catch (error) { if (error instanceof MicrosoftOAuthError) throw error; throw new MicrosoftOAuthError("oauth_unavailable"); }
    finally { clearTimeout(timer); }
  }
}
