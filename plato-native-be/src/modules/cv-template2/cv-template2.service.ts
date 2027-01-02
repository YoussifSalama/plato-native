import {
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Agent, run } from '@openai/agents';
import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { ResumeProfile, ResumeStrategy } from '../resume/resume.types';
import { metered } from '../usage/usage';
import { factsOf } from './facts';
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
import { Ai, tailor, Tailored } from './tailor';

// The guide asks for the strongest model on the writing and the judging; reading a post is easy work.
const WRITER = process.env.TEMPLATE2_MODEL || 'gpt-4.1';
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
    modelSettings: { temperature },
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
    job: { title: string; company: string; description: string },
    confirmed: string[] = [],
  ): Promise<Tailored & { post: Post }> {
    try {
      const post = await this.post(job.title, job.company, job.description);
      const made = await tailor(
        factsOf(profile, confirmed),
        post,
        { profile, strategy, now: new Date() },
        AI,
      );
      this.logger.log(
        `template2: ${made.kind} after ${made.tries} (${made.log.join(' | ') || 'clean'})`,
      );
      return { ...made, post };
    } catch (e) {
      throw new ServiceUnavailableException(
        `The CV could not be written: ${(e as Error).message}`,
      );
    }
  }
}
