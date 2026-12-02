import "server-only";
import { getDatabase } from "@/lib/db";
import { ImapConnectionService } from "./connection-service";
import { createImapTransport } from "./transport";
import { MicrosoftAuthorizationService } from "./microsoft-authorization";
import { getMicrosoftConfig, MicrosoftOAuthClient, MicrosoftOAuthError } from "./microsoft-oauth";
export function microsoftAuthorizationService() {
  const config = getMicrosoftConfig();
  if (!config) throw new MicrosoftOAuthError("oauth_unconfigured");
  const db = getDatabase();
  return new MicrosoftAuthorizationService(db, new MicrosoftOAuthClient(config), new ImapConnectionService(db,createImapTransport()), undefined, undefined, () => getMicrosoftConfig()?.clientId ?? null);
}
