import { Injectable } from '@nestjs/common';
import type { MailAdapter, MailHeader, MailMessage } from './email.types';
import { getJson, mapLimit, parseFrom, postToken, readBody } from './mail-http';
import { tokenKey } from './token-crypto';

const API = 'https://gmail.googleapis.com/gmail/v1/users/me';
const TOKEN = 'https://oauth2.googleapis.com/token';
const READ = 'https://www.googleapis.com/auth/gmail.readonly';
const SCOPE = /auth\/gmail\.readonly/;

type Part = {
  mimeType?: string;
  filename?: string;
  headers?: { name: string; value: string }[];
  body?: { data?: string };
  parts?: Part[];
};
type Message = { id: string; internalDate: string; payload?: Part };

const client = () => ({
  client_id: process.env.GOOGLE_OAUTH_CLIENT_ID ?? '',
  client_secret: process.env.GOOGLE_OAUTH_CLIENT_SECRET ?? '',
});

function header(m: Message): MailHeader {
  const get = (name: string) =>
    m.payload?.headers?.find((h) => h.name.toLowerCase() === name)?.value ?? '';
  return {
    id: m.id,
    ...parseFrom(get('from')),
    subject: get('subject'),
    receivedAt: new Date(Number(m.internalDate)),
  };
}

// Every inline part of one type; attachments are never read.
function textOf(part: Part | undefined, mime: string): string {
  if (!part) return '';
  const own =
    part.mimeType === mime && !part.filename && part.body?.data
      ? Buffer.from(part.body.data, 'base64url').toString('utf8')
      : '';
  return [own, ...(part.parts ?? []).map((p) => textOf(p, mime))]
    .filter(Boolean)
    .join('\n');
}

// An invite is often a named part (invite.ics), and only its inline copy is read.
const inviteOf = (part: Part | undefined): string | undefined =>
  part?.mimeType === 'text/calendar' && part.body?.data
    ? Buffer.from(part.body.data, 'base64url').toString('utf8')
    : part?.parts?.map(inviteOf).find(Boolean);

@Injectable()
export class GmailAdapter implements MailAdapter {
  readonly provider = 'gmail' as const;

  ready() {
    const c = client();
    return !!(c.client_id && c.client_secret && tokenKey());
  }

  authUrl(p: { state: string; challenge: string; redirectUri: string }) {
    return `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
      client_id: client().client_id,
      redirect_uri: p.redirectUri,
      response_type: 'code',
      scope: `openid email ${READ}`,
      access_type: 'offline',
      prompt: 'consent',
      state: p.state,
      code_challenge: p.challenge,
      code_challenge_method: 'S256',
    }).toString()}`;
  }

  exchange(p: { code: string; verifier: string; redirectUri: string }) {
    return postToken(
      TOKEN,
      {
        ...client(),
        grant_type: 'authorization_code',
        code: p.code,
        code_verifier: p.verifier,
        redirect_uri: p.redirectUri,
      },
      SCOPE,
    );
  }

  refresh(refreshToken: string) {
    return postToken(
      TOKEN,
      {
        ...client(),
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
      SCOPE,
    );
  }

  async address(accessToken: string) {
    const p = await getJson<{ emailAddress: string }>(
      `${API}/profile`,
      accessToken,
    );
    return p.emailAddress.toLowerCase();
  }

  // Gmail leaves spam and trash out by default; the seeker's own mail is left out here.
  async headers(
    accessToken: string,
    p: { after: Date; max: number; spam?: boolean },
  ) {
    const ids: string[] = [];
    let page: string | undefined;
    do {
      const q = new URLSearchParams({
        q: `after:${Math.floor(p.after.getTime() / 1000)} -in:sent -in:drafts -in:chats${p.spam ? ' -in:trash' : ''}`,
        ...(p.spam && { includeSpamTrash: 'true' }),
        maxResults: String(Math.min(500, p.max - ids.length)),
        ...(page && { pageToken: page }),
      });
      const r = await getJson<{
        messages?: { id: string }[];
        nextPageToken?: string;
      }>(`${API}/messages?${q.toString()}`, accessToken);
      ids.push(...(r.messages ?? []).map((m) => m.id));
      page = r.nextPageToken;
    } while (page && ids.length < p.max);
    const meta = 'format=metadata&metadataHeaders=From&metadataHeaders=Subject';
    const rows = await mapLimit(ids.slice(0, p.max), 5, (id) =>
      getJson<Message>(`${API}/messages/${id}?${meta}`, accessToken),
    );
    return rows
      .map(header)
      .sort((a, b) => b.receivedAt.getTime() - a.receivedAt.getTime());
  }

  async read(accessToken: string, id: string): Promise<MailMessage> {
    const m = await getJson<Message>(
      `${API}/messages/${encodeURIComponent(id)}?format=full`,
      accessToken,
    );
    return {
      ...header(m),
      ...readBody(
        textOf(m.payload, 'text/plain'),
        textOf(m.payload, 'text/html'),
      ),
      invite: inviteOf(m.payload),
    };
  }

  async revoke(refreshToken: string) {
    await fetch('https://oauth2.googleapis.com/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ token: refreshToken }).toString(),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => undefined);
  }
}
