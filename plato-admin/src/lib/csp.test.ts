import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { csp } from '../../csp';

describe('Content-Security-Policy', () => {
  it('matches what Caddy sends in production', () => {
    const caddy = readFileSync(new URL('../../../deploy/Caddyfile', import.meta.url), 'utf8');
    const sent = caddy.match(/Content-Security-Policy "([^"]+)"/)?.[1];
    expect(sent).toBe(csp('https://{$API_DOMAIN}'));
  });
});
