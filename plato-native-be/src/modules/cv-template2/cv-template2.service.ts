import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Agent, run } from '@openai/agents';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ResumeProfile, ResumeStrategy } from '../resume/resume.types';
import { PrismaService } from '../prisma/prisma.service';
import { metered } from '../usage/usage';
import { StorageService } from '../documents/storage.service';
import { Facts, factsOf, factsText } from './facts';
import { completeCv, Cv, cvSchema, READ_RESUME, readCv } from './read';
import {
  COMPARE,
  compareSchema,
  Post,
  postSchema,
  READ_POST,
  REVIEW,
  reviewSchema,
  WRITE,
  draftSchema,
} from './prompts';
import { Ai, buildDoc, tailor, Tailored } from './tailor';
import { preferredIn } from './check';
import { isArabic, numbersSaid } from './words';

// Owner, 2 Jan 2027: the cheapest model that does the job, not the strongest. Of the ones tried on the guide's 22 cases
// this one cost about a cent a CV and followed the prompt; gpt-4.1 cost more and never passed the checks.
const WRITER = process.env.TEMPLATE2_MODEL || 'gpt-6.1-terra';
const READER = 'gpt-4.1-mini';

async function ask<T extends z.ZodObject>(
  step: string,
  model: string,
  instructions: string,
  outputType: T,
  prompt: string,
  temperature = 0,
): Promise<z.infer<T>> {
  const agent = new Agent({
    name: `CV template2 ${step}`,
    instructions,
    model,
    outputType,
    modelSettings: model.startsWith('gpt-4')
      ? { temperature }
      : { temperature, reasoning: { effort: 'none' } }, // it takes a temperature only without reasoning
  });
  const once = async () => {
    const r = metered(`template2.${step}`, model, await run(agent, prompt));
    if (!r.finalOutput) throw new Error(`the model gave no ${step} answer`);
    return r.finalOutput as z.infer<T>;
  };
  return once().catch(once); // a dropped call or a cut answer: once more
}

const FACTS_VERSION = 2; // bump when the reading changes: saved ones are made again

type Made = Tailored & {
  post: Post | null;
  cv: UploadedCv | null; // null: the profile was the source
};
interface UploadedCv {
  id: string;
  name: string | null;
  storage_key: string;
  page_count: number | null;
}

const AI: Ai = {
  write: (p) => ask('write', WRITER, WRITE, draftSchema, p, 0.2),
  review: (p) => ask('review', WRITER, REVIEW, reviewSchema, p),
  compare: (p) => ask('compare', WRITER, COMPARE, compareSchema, p),
};

/** Resume engine 3 (RESUME_ENGINE=template2): the seeker's CV, completed by their profile, tailored to one post and checked. */
@Injectable()
export class CvTemplate2Service {
  private readonly logger = new Logger(CvTemplate2Service.name);
  // ponytail: in memory, per server process; a table when many seekers apply to one post
  private readonly posts = new Map<string, Promise<Post>>();

  private readonly reading = new Map<string, Promise<Cv | null>>(); // five jobs at once read the CV once

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
  ) {}

  /** Nothing is written for a job that closed, or that is not the one it was asked for any more. */
  private async stillOpen(job: { id?: string; description: string }) {
    if (!job.id) return;
    const now = await this.prisma.job.findUnique({
      where: { id: job.id },
      select: { expired_at: true, description: true },
    });
    if (!now || now.expired_at)
      throw new ConflictException('This job is closed.');
    if (now.description !== job.description)
      throw new ConflictException('This job post has changed. Try again.');
  }

  /** The post read once, by its own text. */
  private post(
    title: string,
    company: string,
    description: string,
  ): Promise<Post> {
    const text = `TITLE: ${title}\nCOMPANY: ${company}\n\n${description.slice(0, 20_000)}`;
    const key = createHash('sha256').update(text).digest('hex');
    const have = this.posts.get(key);
    if (have) return have;
    if (this.posts.size >= 500) this.posts.delete([...this.posts.keys()][0]);
    const made = ask(
      'read_post',
      READER,
      READ_POST,
      postSchema,
      `JOB POST:\n${text}`,
    );
    this.posts.set(key, made);
    made.catch(() => this.posts.delete(key));
    return made;
  }

  /** The CV's facts: saved with the upload, for every job after the first. */
  private async readOnce(
    id: string,
    text: string,
    saved: unknown,
  ): Promise<Cv | null> {
    const hash = createHash('sha256').update(text).digest('hex');
    const have = saved as { v?: number; hash?: string; cv?: Cv | null } | null;
    if (
      have?.v === FACTS_VERSION &&
      have.hash === hash &&
      have.cv !== undefined
    )
      return have.cv;
    const { cv, log } = await readCv(text, (p) =>
      ask('read_resume', WRITER, READ_RESUME, cvSchema, p),
    );
    this.logger.log(
      `template2: CV ${cv ? 'read' : 'not read, the profile is used'} (${log.join(' | ') || 'clean'})`,
    );
    // a dropped call is tried again next time; a CV that does not read is not paid for twice
    if (cv || !log.some((l) => l.includes('AI_FAILED')))
      await this.prisma.jobSeekerDocument.updateMany({
        where: { id }, // the hash tells a CV replaced meanwhile
        data: { resume_facts: { v: FACTS_VERSION, hash, cv } },
      });
    return cv;
  }

  /** What the resume may say: the newest uploaded CV, completed by the profile; the profile alone when none reads. */
  private async source(
    seekerId: string,
    profile: ResumeProfile,
    confirmed: string[],
  ): Promise<{ facts: Facts; cv: UploadedCv | null }> {
    const doc = await this.prisma.jobSeekerDocument.findFirst({
      where: { job_seeker_id: seekerId, type: 'CV_RESUME', status: 'READY' },
      orderBy: { created_at: 'desc' },
      select: {
        id: true,
        name: true,
        storage_key: true,
        page_count: true,
        extracted_text: true,
        resume_facts: true,
      },
    });
    const text = doc?.extracted_text?.trim().slice(0, 60_000);
    if (!doc || !text) return { facts: factsOf(profile, confirmed), cv: null };
    const key = `${doc.id}:${text.length}`;
    const run =
      this.reading.get(key) ??
      this.readOnce(doc.id, text, doc.resume_facts).finally(() =>
        this.reading.delete(key),
      );
    this.reading.set(key, run);
    const cv = await run;
    return cv
      ? { facts: completeCv(cv, text, profile, confirmed), cv: doc }
      : { facts: factsOf(profile, confirmed), cv: null };
  }

  /** The uploaded file itself, for when no rewrite was better. Only a PDF: every resume we keep and send is one. */
  async originalFile(cv: UploadedCv | null): Promise<Buffer | null> {
    if (!cv) return null;
    const file = await this.storage
      .getObjectBuffer(cv.storage_key)
      .catch(() => null);
    return file?.subarray(0, 5).toString() === '%PDF-' ? file : null;
  }

  async write(
    seekerId: string,
    profile: ResumeProfile,
    strategy: ResumeStrategy,
    job: { id?: string; title: string; company: string; description: string },
    confirmed: string[] = [],
  ): Promise<Made> {
    await this.stillOpen(job);
    const { facts, cv } = await this.source(seekerId, profile, confirmed);
    const owner = { profile, strategy, now: new Date() };
    const original = (why: string): Made => {
      this.logger.warn(`template2: original (${why})`);
      const doc = buildDoc(facts, null, owner);
      return {
        kind: 'original',
        doc,
        original: doc,
        tries: 0,
        log: [why],
        post: null,
        cv,
      };
    };
    // ponytail: tells Arabic from Latin script only, the two of our countries
    if (isArabic(job.description) !== isArabic(factsText(facts)))
      return original('OTHER_LANGUAGE');
    let post: Post;
    try {
      post = await this.post(job.title, job.company, job.description);
      // the years come from the text of the post: a number only a title or a tag has is not what they ask for
      if (
        post.min_years !== null &&
        !isArabic(job.description) &&
        !numbersSaid(job.description).includes(String(post.min_years))
      )
        post = { ...post, min_years: null };
      post = { ...post, preferred: preferredIn(job.description, post, facts) };
    } catch (e) {
      return original(`AI_FAILED (${(e as Error).message})`);
    }
    const made = await tailor(facts, post, owner, AI);
    this.logger.log(
      `template2: ${made.kind} from the ${cv ? 'CV' : 'profile'} after ${made.tries} (${made.log.join(' | ') || 'clean'})`,
    );
    return { ...made, post, cv };
  }
}
