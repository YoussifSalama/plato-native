import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  PayloadTooLargeException,
} from '@nestjs/common';
import { randomBytes } from 'crypto';
import type { Response } from 'express';
import { z } from 'zod';
import type { StorageService } from '../documents/storage.service';
import { decodeProofImage } from './proof.service';
import { DOC_STORAGE } from './resume-file.service';

// The picture of one form field in its place on the form (owner 26 Dec: "in questions like this I prefer an explanation
// or a screenshot to show me the field"). The extension takes it with the debugger when the run records a question or a
// placeholder for the field. It can hold the seeker's own data: stored privately under the seeker's own folder, served
// only to that seeker (the key is looked up under their id, never anyone else's), and deleted once the question is
// answered or the job ends.

export const SHOT_MAX_BYTES = 400 * 1024; // a ~800 px JPEG at quality 60 is ~30-80 KB
export const shotKey = () => randomBytes(12).toString('hex');
const KEY = /^[a-f0-9]{24}$/;
const SEEKER = /^[a-f0-9]{24}$/;

export const shotSchema = z.object({
  key: z.string().regex(KEY),
  image: z
    .string()
    .min(16)
    .max(Math.ceil((SHOT_MAX_BYTES * 4) / 3) + 64),
});

const path = (jobSeekerId: string, key: string) => {
  if (!SEEKER.test(jobSeekerId) || !KEY.test(key))
    throw new NotFoundException('No picture');
  return `field-shots/${jobSeekerId}/${key}.jpg`;
};

@Injectable()
export class FieldShotsService {
  private readonly log = new Logger('FieldShots');
  constructor(
    @Inject(DOC_STORAGE)
    private readonly storage: Pick<
      StorageService,
      'putBuffer' | 'getObjectBuffer' | 'delete'
    >,
  ) {}

  /** A JPEG (or PNG) of at most 400 KB, under the seeker's own folder. */
  async save(jobSeekerId: string, key: string, image: string) {
    const { bytes, mime } = decodeProofImage(image);
    if (bytes.length > SHOT_MAX_BYTES)
      throw new PayloadTooLargeException('The picture is larger than 400 KB');
    await this.storage.putBuffer(path(jobSeekerId, key), bytes, mime);
    return { ok: true };
  }

  /** The seeker's own picture; a key of another seeker's is simply not found under this one's folder. */
  async get(jobSeekerId: string, key: string): Promise<Buffer> {
    const at = path(jobSeekerId, key);
    try {
      return await this.storage.getObjectBuffer(at);
    } catch {
      throw new NotFoundException('No picture');
    }
  }

  /** Deletes the pictures given (answered questions, an ended job). Never throws: a picture left over is no failure. */
  async drop(jobSeekerId: string, keys: (string | undefined | null)[]) {
    for (const key of new Set(
      keys.filter((k): k is string => !!k && KEY.test(k)),
    ))
      await this.storage
        .delete(path(jobSeekerId, key))
        .catch((e: Error) =>
          this.log.warn(`picture ${key} not deleted (${e.message})`),
        );
  }
}

/** Every picture key a stored item's questions (`shot`) and its saved session (`shotKeys`) point to. */
export function shotKeysOf(...sources: unknown[]): string[] {
  const keys: string[] = [];
  const walk = (v: unknown, depth: number) => {
    if (!v || typeof v !== 'object' || depth > 6) return;
    if (Array.isArray(v)) return v.forEach((x) => walk(x, depth + 1));
    for (const [k, x] of Object.entries(v as Record<string, unknown>))
      if (k === 'shot' && typeof x === 'string' && KEY.test(x)) keys.push(x);
      else if (k === 'shotKeys' && Array.isArray(x))
        keys.push(
          ...x.filter((y): y is string => typeof y === 'string' && KEY.test(y)),
        );
      else walk(x, depth + 1);
  };
  sources.forEach((s) => walk(s, 0));
  return [...new Set(keys)];
}

export const assertShot = (body: unknown) => {
  const p = shotSchema.safeParse(body);
  if (!p.success) throw new BadRequestException('Invalid picture');
  return p.data;
};

/** A field picture to its owner: JPEG or PNG by its bytes, private, not kept by shared caches. */
export function sendShot(res: Response, img: Buffer) {
  res
    .setHeader(
      'Content-Type',
      img[0] === 0xff && img[1] === 0xd8 ? 'image/jpeg' : 'image/png',
    )
    .setHeader('Cache-Control', 'private, max-age=600')
    .setHeader('X-Content-Type-Options', 'nosniff')
    .send(img);
}
