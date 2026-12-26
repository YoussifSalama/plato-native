import {
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { searchCvOfBatch } from '../discovery/search-cv-of-batch';
import type { StorageService } from '../documents/storage.service';
import type {
  PostedJob,
  ResumeV2Service,
} from '../resume-v2/resume-v2.service';
import {
  letterDate,
  letterFileName,
  letterHtml,
  signatureOf,
} from '../resume-v2/cover-letter/letter-pdf';
import { ExtensionBatchService } from './batch.service';
import { ExtensionPrincipal } from './extension.service';
import { DOC_STORAGE } from './resume-file.service';
import { readSettings } from './settings';
import { COVER_LETTERS } from './v3/v3-session.service';

// The cover letter of one application (owner 26 Dec): the engine's letter, written once per item and kept on it, so
// the letter the prompt types into a text box and the PDF a cover-letter upload field gets are the same letter. The
// PDF is rendered only when a form asks for the letter as a file (no render, no storage for other forms).

/** An HTML page -> PDF bytes (resume-render.ts htmlPdf with the browser channel), by token: the specs never launch Chrome. */
export const LETTER_PDF = 'LETTER_PDF';
export type LetterPdf = (html: string) => Promise<Buffer>;

/** What the item keeps (apply_batch_items.cover_letter). */
export type StoredLetter = {
  text: string | null; // null: the engine made none
  why?: string; // why there is none
  name?: string; // the PDF's file name
  storage_key?: string; // the PDF, once rendered
  at: string;
};
type File = { name: string; mime: string; data: string };

@Injectable()
export class CoverLetterFileService {
  private readonly log = new Logger('CoverLetterFile');
  private readonly writing = new Map<string, Promise<StoredLetter>>(); // one engine run per item at a time

  constructor(
    private readonly prisma: PrismaService,
    private readonly batches: ExtensionBatchService,
    @Inject(COVER_LETTERS)
    private readonly letters: Pick<ResumeV2Service, 'letter'>,
    @Inject(DOC_STORAGE)
    private readonly storage: Pick<
      StorageService,
      'getObjectBuffer' | 'putBuffer'
    >,
    @Inject(LETTER_PDF) private readonly pdf: LetterPdf,
  ) {}

  /** The item's letter: the kept one, else the engine's (kept, a failure too: the engine runs once per item). */
  async text(seekerId: string, itemId: string, job: PostedJob) {
    return (await this.stored(seekerId, itemId, job)).text;
  }

  private async stored(
    seekerId: string,
    itemId: string,
    job: PostedJob,
  ): Promise<StoredLetter> {
    const row = await this.prisma.applyBatchItem.findFirst({
      where: { id: itemId, job_seeker_id: seekerId },
      select: { cover_letter: true },
    });
    if (!row)
      return {
        text: null,
        why: 'not this seeker’s application',
        at: new Date().toISOString(),
      }; // never another seeker's item
    const kept = row.cover_letter as StoredLetter | null;
    if (kept && 'text' in kept) return kept;
    const running = this.writing.get(itemId);
    if (running) return running;
    const run = (async () => {
      let out: StoredLetter;
      try {
        const text = await this.letters.letter(seekerId, job);
        out = text
          ? { text, at: new Date().toISOString() }
          : {
              text: null,
              why: 'the CV does not hold enough facts for this job to write one from',
              at: new Date().toISOString(),
            };
      } catch (e) {
        // not kept: a passing failure (the model down) gets another try next time
        this.log.warn(
          `item ${itemId}: no cover letter (${(e as Error).message})`,
        );
        return {
          text: null,
          why: 'the cover-letter engine failed',
          at: new Date().toISOString(),
        };
      }
      await this.keep(itemId, out);
      return out;
    })().finally(() => this.writing.delete(itemId));
    this.writing.set(itemId, run);
    return run;
  }

  private keep(itemId: string, letter: StoredLetter) {
    return this.prisma.applyBatchItem
      .update({ where: { id: itemId }, data: { cover_letter: letter } })
      .catch((e: Error) =>
        this.log.warn(`item ${itemId}: cover letter not kept (${e.message})`),
      );
  }

  /** The letter as a PDF for the form's cover-letter upload field (base64 in JSON, like the resume). */
  async file(p: ExtensionPrincipal, itemId: string): Promise<File> {
    const item = await this.batches.assertWorking(p, itemId);
    const seeker = await this.prisma.jobSeeker.findUnique({
      where: { id: p.jobSeekerId },
      select: { extension_settings: true },
    });
    if (!readSettings(seeker?.extension_settings).coverLetter)
      throw new ConflictException('Cover letters are off in your settings');
    // A search run with its own CV: the engine reads the main CV, so its letter could tell another story than the
    // resume that goes with it. No file; the field is left for the seeker.
    if (await searchCvOfBatch(this.prisma, p.jobSeekerId, item.batch_id))
      throw new ConflictException(
        'This search applies with its own CV; Plato writes no cover letter file for it',
      );
    const job = await this.prisma.job.findUniqueOrThrow({
      where: { id: item.job_id },
      select: { title: true, company: true, description: true },
    });
    const letter = await this.stored(p.jobSeekerId, item.id, {
      id: item.job_id,
      ...job,
    });
    if (!letter.text)
      throw new NotFoundException(
        `No cover letter for this job: ${letter.why ?? 'none was written'}`,
      );
    const sig = signatureOf(letter.text);
    const name = letter.name ?? letterFileName(sig.name);
    if (letter.storage_key) {
      const bytes = await this.storage
        .getObjectBuffer(letter.storage_key)
        .catch(() => null); // gone from storage: rendered again below
      if (bytes)
        return {
          name,
          mime: 'application/pdf',
          data: bytes.toString('base64'),
        };
    }
    const bytes = await this.pdf(
      letterHtml({
        name: sig.name,
        contact: sig.contact,
        date: letterDate(new Date()),
        company: job.company,
        title: job.title,
        text: letter.text,
      }),
    );
    const storage_key = `cover-letters/${p.jobSeekerId}/${item.id}.pdf`;
    await this.storage
      .putBuffer(storage_key, bytes, 'application/pdf')
      .then(() => this.keep(item.id, { ...letter, name, storage_key }))
      .catch((e: Error) =>
        this.log.warn(
          `item ${item.id}: cover letter PDF not stored (${e.message})`,
        ),
      ); // the upload goes on; the next request renders it again
    return { name, mime: 'application/pdf', data: bytes.toString('base64') };
  }
}
