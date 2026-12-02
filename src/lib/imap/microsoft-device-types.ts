/** Safe to serialize to the browser. Provider device and token secrets stay server-side. */
export type MicrosoftAuthorizationView = {
  authorizationId: string;
  userCode: string;
  verificationUri: string;
  expiresAt: number;
  retryAfterSeconds: number;
};
export type MicrosoftAuthorizationPoll =
  | { status: "pending"; retryAfterSeconds: number }
  | { status: "connected"; mailboxId: string };

export type MicrosoftAuthorizationCancel =
  | { status: "cancelled" }
  | Extract<MicrosoftAuthorizationPoll, { status: "connected" }>;
