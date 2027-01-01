import { APP_PATH } from './orchestrator.tools';

it('open_path allows only app pages', () => {
  const id = 'a'.repeat(24);
  for (const ok of [
    '/',
    '/jobs',
    `/jobs/${id}`,
    '/profile',
    '/following',
    '/tokens',
    '/plans',
    '/profile?tab=answers',
    '/profile/cv',
    '/profile/settings?connect=chrome',
    '/profile/answers/work-rights',
    '/applications?tab=needs',
    '/jobs?company=PwC',
    `/jobs/review?ids=${id},${id}`,
  ])
    expect(APP_PATH.test(ok)).toBe(true);
  for (const bad of [
    'https://evil.com',
    '//evil.com',
    '/jobs/../x',
    '/api/auth/logout',
    '/jobs/abc',
    '/login',
    '/following/x',
    '/profile?tab=<script>',
    '/profile/answers/x',
    '/profile/nope',
    '/extension',
    '/jobs?company=a b',
    // Career is closed
    '/career',
    '/career/skills',
    `/career/interviews/${id}`,
    '/career?prompt=Score%20my%20resume',
  ])
    expect(APP_PATH.test(bad)).toBe(false);
});
