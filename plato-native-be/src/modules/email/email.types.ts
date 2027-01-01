// The shapes shared by the mailbox adapters, the sync, the extension's code lookup and the web app.

export const EMAIL_PROVIDERS = ['gmail', 'outlook'] as const;
export type EmailProvider = (typeof EMAIL_PROVIDERS)[number];

/** received: "we got your application". follow_up: any other word from the employer about it. */
export const EMAIL_KINDS = [
  'received',
  'follow_up',
  'interview',
  'offer',
  'rejection',
] as const;
export type EmailKind = (typeof EMAIL_KINDS)[number];

/** One email, the same shape whichever provider it came from. `body` is plain text. */
export interface MailMessage {
  id: string;
  fromName: string | null;
  fromAddress: string; // lower case
  subject: string;
  receivedAt: Date;
  body: string;
  /** http(s) links in the email, in order. */
  links: string[];
  /** The calendar invite inside it (text/calendar), when there is one. */
  invite?: string;
}
export type MailHeader = Omit<MailMessage, 'body' | 'links' | 'invite'>;

export interface MailTokens {
  accessToken: string;
  expiresAt: Date;
  /** Present on the first exchange; providers may also rotate it on refresh. */
  refreshToken?: string;
}

/** The provider refused the refresh token: only the seeker can fix it, by connecting again. */
export class MailAuthError extends Error {}

/** A mailbox provider. Adapters only talk to the provider: no database, no matching. Read only by scope. */
export interface MailAdapter {
  readonly provider: EmailProvider;
  /** Client id and secret are set on this server. */
  ready(): boolean;
  authUrl(p: { state: string; challenge: string; redirectUri: string }): string;
  exchange(p: {
    code: string;
    verifier: string;
    redirectUri: string;
  }): Promise<MailTokens>;
  refresh(refreshToken: string): Promise<MailTokens>;
  address(accessToken: string): Promise<string>;
  /** Sender, subject and date only, newest first: bodies are read just for the emails that match. */
  headers(
    accessToken: string,
    /** spam: look there too (sign-in codes often land in it); replies are never taken from it. */
    p: { after: Date; max: number; spam?: boolean },
  ): Promise<MailHeader[]>;
  read(accessToken: string, id: string): Promise<MailMessage>;
  /** Ends Plato's access at the provider, where it offers that. Never throws. */
  revoke(refreshToken: string): Promise<void>;
}

/** What a job site emailed to prove the address, for the run waiting on it. Never stored or logged. */
export type VerificationResult =
  | { status: 'not_connected' }
  | { status: 'waiting' } // connected, nothing has arrived yet: ask again
  | { status: 'found'; code?: string; link?: string };

// ---- Web API ----
// GET    /integrations/email                      -> EmailStatus
// POST   /integrations/email/start  { provider }  -> { url }
// POST   /integrations/email/finish { code, state } -> EmailStatus   (the web page /integrations/email/callback calls it)
// DELETE /integrations/email                      -> EmailStatus
// GET    /integrations/email/applications/:applicationId?page=1&limit=5 -> ApplicationEmailPage
export interface EmailStatus {
  /** Providers set up on this server; an empty list hides nothing but disables Continue. */
  available: EmailProvider[];
  connection: {
    provider: EmailProvider;
    address: string;
    status: 'active' | 'reconnect';
    lastSyncAt: string | null;
  } | null;
}
export interface ApplicationEmailPage {
  items: {
    id: string;
    kind: EmailKind;
    fromName: string | null;
    fromAddress: string;
    subject: string;
    body: string;
    receivedAt: string;
    meetingUrl: string | null;
  }[];
  total: number;
  page: number;
  limit: number;
}
