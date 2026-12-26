process.env.ANTHROPIC_API_KEY ??= 'test';
import { V3SessionService } from './v3-session.service';
import { uploadKind } from './upload-field';
import { planReplay } from './refill';
import { buildReview } from './review';

// Owner 26 Dec: the cover letter asked for as a file is Plato's PDF, uploaded like the resume, and only there.
describe('v3: which document a file field takes', () => {
  it('names the kind from the field name, English and Arabic', () => {
    expect(uploadKind('Resume/CV')).toBe('resume');
    expect(uploadKind('Resume and cover letter')).toBe('resume'); // one combined field: the resume
    expect(uploadKind('Cover Letter')).toBe('cover_letter');
    expect(uploadKind('cover_letter')).toBe('cover_letter');
    expect(uploadKind('Motivation letter (PDF)')).toBe('cover_letter');
    expect(uploadKind('خطاب التقديم')).toBe('cover_letter');
    expect(uploadKind('السيرة الذاتية')).toBe('resume');
    expect(uploadKind('Letter of recommendation')).toBe('other');
    expect(uploadKind('References')).toBe('other');
    expect(uploadKind('Portfolio')).toBe('other');
    expect(uploadKind('Transcripts')).toBe('other');
    expect(uploadKind('Upload your ID')).toBe('other');
    expect(uploadKind('Attach')).toBe('upload');
    expect(uploadKind(undefined)).toBe('unknown');
  });
});

describe('v3: the file_upload guard', () => {
  const svc = new V3SessionService(
    {} as never,
    {} as never,
    {} as never,
  ) as unknown as {
    refuse(s: object, name: string, input: object): string;
  };
  const refs = {
    ref_1: 'Resume/CV',
    ref_2: 'Cover Letter',
    ref_3: 'References',
    ref_4: 'Attach',
    ref_5: 'Portfolio',
  };
  const s = (coverLetter = true) => ({
    hosts: ['jobs.example'],
    createAccounts: true,
    refs,
    sources: { coverLetter },
    asked: [],
    placeholders: [],
  });
  const up = (ref: string, doc: string) => ({
    target: { type: 'ref', ref },
    document_ids: [doc],
  });

  it('the resume goes on the resume field (and on a bare upload button), never on a cover-letter or other field', () => {
    expect(svc.refuse(s(), 'file_upload', up('ref_1', 'resume'))).toBe('');
    expect(svc.refuse(s(), 'file_upload', up('ref_4', 'resume'))).toBe('');
    expect(svc.refuse(s(), 'file_upload', up('ref_2', 'resume'))).toMatch(
      /cover-letter field.*\["cover_letter"\]/,
    );
    expect(svc.refuse(s(), 'file_upload', up('ref_3', 'resume'))).toMatch(
      /another document/,
    );
  });

  it('the cover letter goes only on a cover-letter field', () => {
    expect(svc.refuse(s(), 'file_upload', up('ref_2', 'cover_letter'))).toBe(
      '',
    );
    expect(svc.refuse(s(), 'file_upload', up('ref_1', 'cover_letter'))).toMatch(
      /resume field/,
    );
    expect(svc.refuse(s(), 'file_upload', up('ref_3', 'cover_letter'))).toMatch(
      /another document/,
    );
    expect(svc.refuse(s(), 'file_upload', up('ref_5', 'cover_letter'))).toMatch(
      /another document/,
    );
    expect(svc.refuse(s(), 'file_upload', up('ref_9', 'cover_letter'))).toMatch(
      /read the page first/,
    ); // a ref no read named
  });

  it('cover letters off in the settings: no letter file at all', () => {
    expect(
      svc.refuse(s(false), 'file_upload', up('ref_2', 'cover_letter')),
    ).toMatch(/off in the seeker's settings/);
  });

  it('no invented documents, no paths, one document per upload', () => {
    expect(svc.refuse(s(), 'file_upload', up('ref_3', 'references'))).toMatch(
      /only the staged documents/,
    );
    expect(
      svc.refuse(s(), 'file_upload', {
        target: { type: 'ref', ref: 'ref_1' },
        paths: ['/etc/passwd'],
        document_ids: ['resume'],
      }),
    ).toMatch(/Refused/);
    expect(
      svc.refuse(s(), 'file_upload', {
        target: { type: 'ref', ref: 'ref_1' },
        document_ids: ['resume', 'cover_letter'],
      }),
    ).toMatch(/Refused/);
  });
});

describe('v3: the no-AI refill never puts the resume into a cover-letter field', () => {
  const tree = [
    'heading "Documents" [ref_1]',
    'file-input "Resume" no file [ref_2]',
    'file-input "Cover Letter" no file [ref_3]',
    'button "Next" [ref_4]',
  ].join('\n');
  const page = (label: string) => ({
    step: 'Documents',
    fills: [],
    fields: [
      { label, value: 'x.pdf', source: label === 'Resume' ? 'cv' : 'rule' },
    ],
  });
  it('a resume field is uploaded by script; a cover-letter field goes back to the model', () => {
    const r = planReplay(
      tree,
      'https://jobs.example/apply',
      [page('Resume')],
      0,
      (_l, v) => v,
    );
    expect(r).toMatchObject({ kind: 'fill', uploads: [{ ref: 'ref_2' }] });
    expect(
      planReplay(
        tree,
        'https://jobs.example/apply',
        [page('Cover Letter')],
        0,
        (_l, v) => v,
      ),
    ).toMatchObject({ kind: 'fallback' });
  });
});

describe('v3 review: the cover-letter file in the list', () => {
  const ctx = {
    cv: 'Jane Doe',
    answers: [],
    profile: [],
    job: 'Engineer at Acme',
    today: '2026-12-26',
    coverLetter: true,
    resumeUploaded: true,
  };
  const list = [
    {
      label: 'Cover letter',
      value: 'Jane_Doe_Cover_Letter.pdf',
      source: 'rule' as const,
    },
  ];
  it('verified (written by Plato) only when the upload ran', () => {
    const ok = buildReview(list, { ...ctx, coverLetterUploaded: true }, 'auto');
    expect(ok.fields[0]).toMatchObject({
      value: 'Jane_Doe_Cover_Letter.pdf',
      source: 'rule',
      status: 'ok',
    });
    const no = buildReview(list, ctx, 'auto');
    expect(no.fields[0].status).not.toBe('ok');
  });
});
