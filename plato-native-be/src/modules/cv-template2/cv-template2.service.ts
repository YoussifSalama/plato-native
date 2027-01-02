import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Agent, run } from '@openai/agents';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ResumeProfile, ResumeStrategy } from '../resume/resume.types';
import { PrismaService } from '../prisma/prisma.service';
import { metered } from '../usage/usage';
import { factsOf, factsText } from './facts';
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
import { isArabic } from './words';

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

const AI: Ai = {
  write: (p) => ask('write', WRITER, WRITE, draftSchema, p, 0.2),
  review: (p) => ask('review', WRITER, REVIEW, reviewSchema, p),
  compare: (p) => ask('compare', WRITER, COMPARE, compareSchema, p),
};

/** Resume engine 3 (RESUME_ENGINE=template2): the seeker's Plato profile, tailored to one post and checked. */
@Injectable()
export class CvTemplate2Service {
  private readonly logger = new Logger(CvTemplate2Service.name);
  // ponytail: in memory, per server process; a table when many seekers apply to one post
  private readonly posts = new Map<string, Promise<Post>>();

  constructor(private readonly prisma: PrismaService) {}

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

  async write(
    profile: ResumeProfile,
    strategy: ResumeStrategy,
    job: { id?: string; title: string; company: string; description: string },
    confirmed: string[] = [],
  ): Promise<Tailored & { post: Post | null }> {
    await this.stillOpen(job);
    const facts = factsOf(profile, confirmed);
    const owner = { profile, strategy, now: new Date() };
    const original = (why: string): Tailored & { post: Post | null } => {
      this.logger.warn(`template2: original (${why})`);
      const doc = buildDoc(facts, null, owner);
      return {
        kind: 'original',
        doc,
        original: doc,
        tries: 0,
        log: [why],
        post: null,
      };
    };
    // ponytail: tells Arabic from Latin script only, the two of our countries
    if (isArabic(job.description) !== isArabic(factsText(facts)))
      return original('OTHER_LANGUAGE');
    let post: Post;
    try {
      post = await this.post(job.title, job.company, job.description);
    } catch (e) {
      return original(`AI_FAILED (${(e as Error).message})`);
    }
    const made = await tailor(facts, post, owner, AI);
    this.logger.log(
      `template2: ${made.kind} after ${made.tries} (${made.log.join(' | ') || 'clean'})`,
    );
    return { ...made, post };
  }
}
