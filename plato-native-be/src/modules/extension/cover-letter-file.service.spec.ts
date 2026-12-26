/* eslint-disable */
process.env.ANTHROPIC_API_KEY ??= 'test';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { CoverLetterFileService } from './cover-letter-file.service';
import {
  letterFileName,
  letterHtml,
  signatureOf,
} from '../resume-v2/cover-letter/letter-pdf';

const p = { jobSeekerId: 'js1', deviceId: 'd1', scopes: [] } as any;
const LETTER =
  'I am applying for Engineer at Acme because…\n\nIn my recent work, I built X.\n\nI would welcome the chance to discuss it.\n\nSincerely,\nJane Doe\njane@example.com | +20 100 000 0000';

// An in-memory item row, the engine and the PDF renderer as fakes (no model call, no Chrome).
function setup(
  o: {
    coverLetter?: boolean;
    letter?: string | null;
    owner?: string;
    alt?: boolean;
  } = {},
) {
  const row: any = {
    id: 'i1',
    batch_id: 'b1',
    job_id: 'j1',
    job_seeker_id: o.owner ?? 'js1',
    cover_letter: null,
  };
  const calls = { engine: 0, pdf: 0, put: [] as string[] };
  const prisma: any = {
    applyBatchItem: {
      findFirst: async ({ where }: any) =>
        where.id === row.id && where.job_seeker_id === row.job_seeker_id
          ? row
          : null,
      update: async ({ data }: any) => Object.assign(row, data),
    },
    jobSeeker: {
      findUnique: async () => ({
        extension_settings: { coverLetter: o.coverLetter ?? true },
      }),
    },
    job: {
      findUniqueOrThrow: async () => ({
        title: 'Engineer',
        company: 'Acme',
        description: 'Build things',
      }),
    },
    applyBatch: {
      findUnique: async () => (o.alt ? { search_id: 's1' } : null),
    },
    discoveryRun: { findUnique: async () => ({ query: { cvId: 'cv9' } }) },
    searchCv: {
      findFirst: async () => ({
        id: 'cv9',
        name: 'Other.pdf',
        storage_key: 'k',
      }),
    },
  };
  // the extension token is scoped to its seeker: another seeker's item is "not found" (batch.service item())
  const batches: any = {
    assertWorking: async (pr: any, id: string) => {
      if (id !== row.id || pr.jobSeekerId !== row.job_seeker_id)
        throw new NotFoundException('Item not found');
      return row;
    },
  };
  const letters = {
    letter: async () => (
      calls.engine++,
      o.letter === undefined ? LETTER : o.letter
    ),
  };
  const store = new Map<string, Buffer>();
  const storage = {
    putBuffer: async (k: string, b: Buffer) =>
      void (calls.put.push(k), store.set(k, b)),
    getObjectBuffer: async (k: string) =>
      store.get(k) ?? Promise.reject(new Error('missing')),
  };
  const pdf = async (html: string) => (
    calls.pdf++,
    Buffer.from(`%PDF ${html.length}`)
  );
  const svc = new CoverLetterFileService(
    prisma,
    batches,
    letters as any,
    storage as any,
    pdf,
  );
  return { svc, row, calls };
}

describe('CoverLetterFileService', () => {
  it('made the first time a form asks, then kept: the second call neither writes nor renders again', async () => {
    const { svc, row, calls } = setup();
    const a = await svc.file(p, 'i1');
    expect(a).toMatchObject({
      name: 'Jane_Doe_Cover_Letter.pdf',
      mime: 'application/pdf',
    });
    expect(Buffer.from(a.data, 'base64').toString()).toMatch(/^%PDF/);
    expect(row.cover_letter).toMatchObject({
      text: LETTER,
      name: 'Jane_Doe_Cover_Letter.pdf',
      storage_key: 'cover-letters/js1/i1.pdf',
    });
    const b = await svc.file(p, 'i1');
    expect(b.data).toBe(a.data);
    expect(calls).toMatchObject({ engine: 1, pdf: 1 });
  });

  it('the prompt and the file share one letter: the text made at the start is the one the PDF holds', async () => {
    const { svc, calls } = setup();
    expect(
      await svc.text('js1', 'i1', {
        id: 'j1',
        title: 'Engineer',
        company: 'Acme',
        description: 'Build things',
      }),
    ).toBe(LETTER);
    await svc.file(p, 'i1');
    expect(calls.engine).toBe(1);
  });

  it('cover letters off in the settings: no file, no engine call', async () => {
    const { svc, calls } = setup({ coverLetter: false });
    await expect(svc.file(p, 'i1')).rejects.toBeInstanceOf(ConflictException);
    expect(calls.engine).toBe(0);
  });

  it('the engine makes none: no file (the field is left for the seeker), and it is not asked again', async () => {
    const { svc, calls } = setup({ letter: null });
    await expect(svc.file(p, 'i1')).rejects.toBeInstanceOf(NotFoundException);
    await expect(svc.file(p, 'i1')).rejects.toBeInstanceOf(NotFoundException);
    expect(calls).toMatchObject({ engine: 1, pdf: 0 });
  });

  it('a search run with its own CV: no letter file (the engine reads the main CV)', async () => {
    const { svc, calls } = setup({ alt: true });
    await expect(svc.file(p, 'i1')).rejects.toBeInstanceOf(ConflictException);
    expect(calls.engine).toBe(0);
  });

  it("another seeker's token never gets the letter", async () => {
    const { svc, calls } = setup({ owner: 'js2' });
    await expect(svc.file(p, 'i1')).rejects.toBeInstanceOf(NotFoundException);
    expect(
      await svc.text('js1', 'i1', {
        id: 'j1',
        title: 'Engineer',
        company: 'Acme',
        description: 'd',
      }),
    ).toBeNull(); // not js1's item: nothing written or kept
    expect(calls).toMatchObject({ engine: 0, pdf: 0 });
  });
});

describe('the cover-letter PDF page', () => {
  it('name and contact on top like the CV, the date, the company, the letter as real text', () => {
    const sig = signatureOf(LETTER);
    expect(sig).toEqual({
      name: 'Jane Doe',
      contact: ['jane@example.com', '+20 100 000 0000'],
    });
    const html = letterHtml({
      ...sig,
      date: '26 December 2026',
      company: 'Acme <Labs>',
      title: 'Engineer',
      text: LETTER,
    });
    expect(html).toContain('<h1>Jane Doe</h1>');
    expect(html).toContain('jane@example.com | +20 100 000 0000');
    expect(html).toContain('26 December 2026');
    expect(html).toContain('Acme &lt;Labs&gt;');
    expect(html).toContain('<p>In my recent work, I built X.</p>');
    expect(html).not.toMatch(/<img|<table/);
  });
  it('file name from the name, safe characters only', () => {
    expect(letterFileName('José  María Pérez')).toBe(
      'Jose_Maria_Perez_Cover_Letter.pdf',
    );
    expect(letterFileName(null)).toBe('Cover_Letter.pdf');
  });
});
