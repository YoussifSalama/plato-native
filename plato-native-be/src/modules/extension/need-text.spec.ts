import { plainNeed, stopOf } from './need-text';
import { plainOf } from '../apply/applications-board.service';

// The words a seeker reads about a job that needs them (owner, 26 Dec): the same on Plato and in the extension, never
// the run's own text, and a server problem with its error code.
const RAW =
  'You told me twice to leave it empty, so I left it. SUBMIT_READY Filled 12 fields ```json {"fields":[]}```';
const REASONS = [
  'sent-with-placeholder',
  'account-signup',
  'login',
  'email-verification',
  'captcha',
  'unknown-page',
  'loop',
  'too-many-steps',
  'ai-error',
  'ai-asked',
  'blocked',
  'refused',
  'server-error',
  'page-lost',
  'out-of-tokens',
  'email-unverified',
  'login-or-captcha',
  'unanswered-fields',
  'navigation',
  'resume-choice',
  'site_access',
  'page_not_ready',
  'questions',
  'something-new',
  '',
];

describe('plainNeed', () => {
  it.each(['stop', 'site', 'captcha'] as const)(
    'a %s stop never shows the run’s own words, whatever its reason',
    (kind) => {
      for (const reason of REASONS) {
        const { text } = plainNeed({ kind, text: RAW }, { reason });
        expect(text).not.toMatch(/SUBMIT_READY|told me|```|json/);
        expect(text.length).toBeGreaterThan(30);
        expect(text).toMatch(/Plato/);
      }
    },
  );

  it('a server problem says so in plain words and carries its error code', () => {
    const r = plainNeed(
      { kind: 'stop', text: 'Plato’s server had a problem (HTTP 500)…' },
      { reason: 'server-error', code: 'PL-ABC234' },
    );
    expect(r.code).toBe('PL-ABC234');
    expect(r.text).toBe(
      'Plato’s server had a problem, so it stopped. Nothing was sent. Press Try again on Plato. Error code: PL-ABC234.',
    );
    expect(
      plainNeed(
        { kind: 'stop', text: 'x' },
        { reason: 'ai-error', code: 'PL-QQQ222' },
      ).code,
    ).toBe('PL-QQQ222');
    // a stop that is not Plato's own failure shows no code
    expect(
      plainNeed(
        { kind: 'site', text: 'x' },
        { reason: 'login', code: 'PL-ZZZ999' },
      ).code,
    ).toBeUndefined();
  });

  it('questions are named from the form; a missing file says what to do', () => {
    expect(
      plainNeed({
        kind: 'ask',
        text: RAW,
        questions: [{ id: 'r', label: 'Upload your references', type: 'text' }],
      }).text,
    ).toBe(
      'The form needs a file Plato doesn’t have for you: “Upload your references”. Add it on Plato, or skip this job.',
    );
    const two = plainNeed({
      kind: 'ask',
      text: RAW,
      questions: [
        { id: 'a', label: 'What is your notice period?', type: 'text' },
        { id: 'b', label: 'Expected salary?', type: 'text' },
      ],
    }).text;
    expect(two).toBe(
      'The form asks 2 things Plato can’t answer from your profile, like “What is your notice period?”. Answer them on Plato and Plato finishes the form.',
    );
    expect(plainNeed({ kind: 'ask', text: RAW }).text).not.toMatch(
      /SUBMIT_READY/,
    );
  });

  it('sign-ins, human checks, review and verify each get their own sentence', () => {
    expect(
      plainNeed({ kind: 'site', text: RAW }, { reason: 'login' }).text,
    ).toMatch(/^The job’s site asks you to sign in/);
    expect(plainNeed({ kind: 'captcha', text: RAW }).text).toMatch(
      /check that you’re a person/,
    );
    expect(plainNeed({ kind: 'review', text: RAW }).text).toBe(
      'The form is filled. Check Plato’s answers on Plato, then Plato sends it.',
    );
    expect(plainNeed({ kind: 'verify', text: RAW }).text).toMatch(
      /never confirmed/,
    );
    expect(
      plainNeed({
        kind: 'stop',
        text: 'This email has already been used to apply for this job.',
      }).text,
    ).toMatch(/already applied/);
  });

  it('only the stop of the run that waits now counts, not an older one', () => {
    const detail = {
      stops: [
        {
          at: '2026-12-26T10:00:00.000Z',
          reason: 'server-error',
          code: 'PL-OLD222',
        },
      ],
    };
    expect(stopOf(detail, { at: '2026-12-26T11:00:00.000Z' })).toBeNull();
    expect(stopOf(detail, { at: '2026-12-26T10:00:03.000Z' })).toMatchObject({
      code: 'PL-OLD222',
    });
    expect(stopOf(detail, {})).toMatchObject({ code: 'PL-OLD222' });
    expect(stopOf(null, {})).toBeNull();
  });

  it('the board’s need: the plain words and the code from the item’s own last stop', () => {
    const at = new Date().toISOString();
    const need = plainOf(
      { kind: 'stop', text: RAW, at },
      {
        detail: {
          stops: [
            { at, reason: 'server-error', code: 'PL-BRD345', message: RAW },
          ],
        },
      },
    );
    expect(need).toMatchObject({ kind: 'stop', code: 'PL-BRD345' });
    expect(need!.text).toMatch(/Error code: PL-BRD345\.$/);
    expect(need!.text).not.toMatch(/SUBMIT_READY/);
  });
});
