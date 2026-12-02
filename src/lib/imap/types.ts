export type AddImapMailboxInput = ImapConnectionInput & { address: string; name?: string };

export type ImapConnectionInput = {
  host: string;
  login: string;
  password: string;
};

export type ImapTransportInput = ImapConnectionInput | { host: string; login: string; authType: "microsoft_oauth"; accessToken: string };

/** Protocol UIDs are positive uint32 numbers; persistence uses Prisma BigInt. */
export type ImapIdentity = {
  connectionId: string;
  folderPath: "INBOX";
  uidValidity: string;
  uid: number;
};

export type ImapErrorCode =
  | "reauthorization_required"
  | "oauth_unavailable"
  | "authentication"
  | "connection"
  | "tls"
  | "timeout"
  | "invalid_configuration"
  | "credential_unavailable"
  | "database";

export type ImapSkipReason = "too_large" | "invalid_mime" | "vanished";

export type ImapReadResult = {
  source: Buffer;
  internalDate: Date;
  seen: boolean;
  flagged: boolean;
} | { rejected: "too_large" | "vanished" };

export type ImapScanPage = {
  /** Lowest matching UIDs in the scanned interval, strictly increasing. */
  uids: number[];
  /** Safe checkpoint only after every returned UID outcome has been persisted. */
  scannedThrough: number;
  /** The checkpoint reaches the session's frozen upper bound. */
  exhausted: boolean;
};

/** One frozen INBOX generation. Methods share the signal passed to open(). */
export interface ImapSession {
  readonly uidValidity: string;
  readonly snapshotUpperUid: number;
  /** One bounded numeric interval; limit is a positive safe integer. Empty pages can advance a partial scan. */
  scanPage(afterUid: number, limit: number): Promise<ImapScanPage>;
  read(uid: number): Promise<ImapReadResult>;
  close(): Promise<void>;
}

export interface ImapTransport {
  open(input: ImapTransportInput, signal: AbortSignal): Promise<ImapSession>;
}

/** Safe display content only; MIME Message-ID is deliberately not an import identity. */
export type ImportedMailContent = {
  senderName: string;
  senderEmail: string;
  recipientName: string;
  recipientEmail: string;
  to: import("@/lib/mail/types").MailAddress[];
  cc: import("@/lib/mail/types").MailAddress[];
  subject: string;
  preview: string;
  body: string[];
  bodyTruncated: boolean;
  attachments: { name: string; contentType: string; sizeBytes: number }[];
  receivedAt: Date;
  isRead: boolean;
  isStarred: boolean;
};

export type ConnectionAuthentication = { authType: "password"; microsoftAccountType: null } | { authType: "microsoft_oauth"; microsoftAccountType: import("./microsoft-oauth").MicrosoftAccountType };

export type ConnectionSummary = ConnectionAuthentication & {
  id: string;
  configVersion: number;
  mailboxId: string;
  host: string;
  login: string;
  connected: boolean;

  lastSuccessAt: string | null;
  lastErrorCode: ImapErrorCode | null;
};

export type SyncResult =
  | { status: "progress"; imported: number; skipped: number; skippedByReason: Partial<Record<ImapSkipReason, number>>; hasMore: boolean }
  | { status: "busy" | "disconnected" | "rebuild_required" }
  | { status: "failed"; code: ImapErrorCode };

/** Read on every connection attempt so deployment policy changes take effect. */
export type AllowedImapHosts = () => ReadonlySet<string>;
