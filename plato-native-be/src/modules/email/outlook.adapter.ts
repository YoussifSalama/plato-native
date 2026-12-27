import { Injectable } from '@nestjs/common';
import type { MailAdapter, MailHeader, MailMessage } from './email.types';
import { getJson, postToken, readBody } from './mail-http';
import { tokenKey } from './token-crypto';

const API = 'https://graph.microsoft.com/v1.0/me';
const LOGIN = 'https://login.microsoftonline.com/common/oauth2/v2.0';
const SCOPES = 'offline_access User.Read Mail.Read';
const SCOPE = /\bMail\.Read\b/i;
// The id stays the same when the seeker moves the email to another folder.
const HEADERS = { Prefer: 'IdType="ImmutableId"' };

type Message = {
  id: string;
  subject?: string | null;
  receivedDateTime: string;
  from?: { emailAddress?: { name?: string; address?: string } } | null;
  body?: { contentType: string; content: string };
};

const client = () => ({
  client_id: process.env.MICROSOFT_OAUTH_CLIENT_ID ?? '',
  client_secret: process.env.MICROSOFT_OAUTH_CLIENT_SECRET ?? '',
});

const header = (m: Message): MailHeader => ({
  id: m.id,
  fromName: m.from?.emailAddress?.name?.trim() || null,
  fromAddress: (m.from?.emailAddress?.address ?? '').toLowerCase(),
  subject: m.subject ?? '',
  receivedAt: new Date(m.receivedDateTime),
});

@Injectable()
export class OutlookAdapter implements MailAdapter {
  readonly provider = 'outlook' as const;

  ready() {
    const c = client();
    return !!(c.client_id && c.client_secret && tokenKey());
  }

  authUrl(p: { state: string; challenge: string; redirectUri: string }) {
    return `${LOGIN}/authorize?${new URLSearchParams({
      client_id: client().client_id,
      redirect_uri: p.redirectUri,
      response_type: 'code',
      response_mode: 'query',
      scope: SCOPES,
      prompt: 'select_account',
      state: p.state,
      code_challenge: p.challenge,
      code_challenge_method: 'S256',
    }).toString()}`;
  }

  exchange(p: { code: string; verifier: string; redirectUri: string }) {
    return postToken(
      `${LOGIN}/token`,
      {
        ...client(),
        grant_type: 'authorization_code',
        scope: SCOPES,
        code: p.code,
        code_verifier: p.verifier,
        redirect_uri: p.redirectUri,
      },
      SCOPE,
    );
  }

  refresh(refreshToken: string) {
    return postToken(
      `${LOGIN}/token`,
      {
        ...client(),
        grant_type: 'refresh_token',
        scope: SCOPES,
        refresh_token: refreshToken,
      },
      SCOPE,
    );
  }

  async address(accessToken: string) {
    const me = await getJson<{
      mail?: string | null;
      userPrincipalName: string;
    }>(`${API}?$select=mail,userPrincipalName`, accessToken);
    return (me.mail || me.userPrincipalName).toLowerCase();
  }

  async headers(accessToken: string, p: { after: Date; max: number }) {
    const q = new URLSearchParams({
      $filter: `receivedDateTime ge ${p.after.toISOString()} and isDraft eq false`,
      $select: 'id,subject,from,receivedDateTime',
      $orderby: 'receivedDateTime desc',
      $top: String(Math.min(100, p.max)),
    });
    const out: Message[] = [];
    let url: string | undefined = `${API}/messages?${q.toString()}`;
    // The token only ever goes to Graph, whatever the next link says.
    while (
      url?.startsWith('https://graph.microsoft.com/') &&
      out.length < p.max
    ) {
      const r: { value: Message[]; '@odata.nextLink'?: string } = await getJson(
        url,
        accessToken,
        HEADERS,
      );
      out.push(...r.value);
      url = r['@odata.nextLink'];
    }
    return out.slice(0, p.max).map(header);
  }

  async read(accessToken: string, id: string): Promise<MailMessage> {
    const m = await getJson<Message>(
      `${API}/messages/${encodeURIComponent(id)}?$select=id,subject,from,receivedDateTime,body`,
      accessToken,
      HEADERS,
    );
    const html = m.body?.contentType?.toLowerCase() === 'html';
    const content = m.body?.content ?? '';
    return {
      ...header(m),
      ...readBody(html ? '' : content, html ? content : ''),
    };
  }

  // Microsoft has no endpoint that ends one app's access: forgetting the token is all there is.
  async revoke() {}
}
