import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Agent, run } from '@openai/agents';
import { z } from 'zod';
import { steady } from '../ai/steady';
import { PrismaService } from '../prisma/prisma.service';
import { SemanticService } from '../semantic/semantic.service';
import { metered } from '../usage/usage';
import { OCCUPATIONS, exactCode, groupOf, titleKey } from './occupations';
import { job, jobFailed } from '../health/jobs';

// Which occupation a job title is, for every profession and language: "سواق", "Delivery Driver (Cairo)" and "Van
// Driver" are one kind of work. The list is ESCO's (occupations.ts); a title is read once and kept (job_titles).
// The job index stores the code on each job (Job.occupation); a search reads the code of the titles it looks for.

const MODEL = process.env.OCCUPATION_MODEL || 'gpt-4.1-mini';
const TIMEOUT_MS = 45_000;
// Parts of 40 titles read side by side (each makes up to 5 calls).
const AT_ONCE = 3;

export interface Linked {
  /** The job in plain English ("driver"); empty when the title names no job. */
  plain: string;
  /** Its occupation or general group code ("8322.2", "8322"); null when the list has no such work. */
  code: string | null;
}

/** A title on its way to its occupation: its plain name and the ISCO group the model put it in. */
interface Job {
  title: string;
  name: string;
  group: string;
}

const PLAIN = `Each line is a job title from a posting or a CV, in any language (Egyptian Arabic too). Return for every line its number and:
- job: the job in plain, common English, 1-4 words, singular: what the person does. Leave out level, place, company, contract, shift, gender marks and industry slogans. Keep the speciality when it makes it another job ("Pediatric Nurse", "Tax Accountant", "Frontend Developer"). "سواق" -> "driver", "محاسب عملاء" -> "accounts receivable accountant". Write short forms out ("HR" -> "human resources", "SDR" -> "sales development representative").
- group: the 4-digit ISCO-08 unit group the job belongs to ("8322" for a driver, "2221" for a nurse, "9112" for an office cleaner).
Return "" for both when the title names no job ("Expert Opportunity", "Work from home", "Join our team").`;

const PICK = `Each block is a job, the title it was posted under, and a numbered list of occupations. Return for every block its number and the number of the occupation that is the same work under any name.
The list holds single occupations and general groups (marked "group"). Take the single occupation when it is this job. When the job is wider than the single occupations offered ("driver" next to "hearse driver", "taxi driver"), take the general group it belongs to.
A bigger or smaller role is another occupation: a waiter is not a head waiter, an HR specialist is not an HR manager.
Return 0 when none is the same work; the same industry is not the same work.`;

const plainOut = z.object({
  items: z.array(
    z.object({ n: z.number().int(), job: z.string(), group: z.string() }),
  ),
});
const pickOut = z.object({
  items: z.array(z.object({ n: z.number().int(), pick: z.number().int() })),
});

/** The occupations of linked titles, each once. */
export const codesOf = (linked: Map<string, Linked>): string[] => [
  ...new Set(
    [...linked.values()].map((l) => l.code).filter((c): c is string => !!c),
  ),
];

const chunks = <T>(all: T[], size: number): T[][] =>
  Array.from({ length: Math.ceil(all.length / size) }, (_, i) =>
    all.slice(i * size, (i + 1) * size),
  );

/** Runs `work` over the parts, a few at a time; a part that fails is logged and left for the next time. */
async function eachPart<T>(
  parts: T[],
  work: (part: T) => Promise<void>,
  failed: (e: Error) => void,
) {
  const queue = [...parts];
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, queue.length) }, async () => {
      for (let p = queue.shift(); p !== undefined; p = queue.shift())
        await work(p).catch(failed);
    }),
  );
}

@Injectable()
export class OccupationService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OccupationService.name);
  private timers: NodeJS.Timeout[] = [];
  private filling = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly semantic: SemanticService,
  ) {}

  onModuleInit() {
    if (process.env.OCCUPATION_BACKFILL === 'off') return;
    // New jobs of the night, and every job stored before this existed: soon after boot, then every 10 minutes.
    const run = job('occupations', 10 * 60_000, () => this.backfill());
    const first = setTimeout(run, 45_000);
    const loop = setInterval(run, 10 * 60_000);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    this.timers.forEach(clearTimeout);
  }

  /**
   * The occupation of each title, by the title as given. A title that could not be read now (the model or the
   * vector store is down) is missing from the map, and is tried again the next time it is asked for.
   */
  async of(titles: string[]): Promise<Map<string, Linked>> {
    return this.link(titles, true);
  }

  /** The codes of the titles already read (or named in the list itself): no model call, for live counts. */
  async knownCodes(titles: string[]): Promise<string[]> {
    return codesOf(await this.link(titles, false));
  }

  private async link(titles: string[], readNew: boolean) {
    const byKey = new Map<string, Linked>();
    const keys = [...new Set(titles.map(titleKey).filter(Boolean))];
    for (const part of chunks(keys, 1000))
      for (const r of await this.prisma.jobTitle.findMany({
        where: { key: { in: part } },
        select: { key: true, plain: true, code: true },
      }))
        byKey.set(r.key, { plain: r.plain, code: r.code });
    const unread = keys.filter((k) => !byKey.has(k));
    if (readNew && unread.length)
      for (const [k, v] of await this.read(unread)) byKey.set(k, v);
    if (!readNew)
      for (const k of unread) {
        const code = exactCode(k);
        if (code) byKey.set(k, { plain: k, code });
      }
    const out = new Map<string, Linked>();
    for (const t of titles) {
      const hit = byKey.get(titleKey(t));
      if (hit) out.set(t, hit);
    }
    return out;
  }

  /** Reads titles never seen before. Each answer is kept as it comes, so a restart loses only the calls in flight. */
  private async read(keys: string[]): Promise<Map<string, Linked>> {
    const failed = (e: Error) => {
      jobFailed(e);
      this.logger.warn(`titles not read: ${e.message}`);
    };
    const out = new Map<string, Linked>();
    const keep = async (found: [string, Linked][]) => {
      await Promise.all(
        found.map(([key, v]) => {
          out.set(key, v);
          return this.prisma.jobTitle.upsert({
            where: { key },
            create: { key, ...v },
            update: v,
          });
        }),
      );
    };
    // A title that is an occupation's own name needs no model.
    const named: [string, Linked][] = [];
    const ask: string[] = [];
    for (const k of keys) {
      const code = exactCode(k);
      if (code) named.push([k, { plain: k, code }]);
      else ask.push(k);
    }
    for (const part of chunks(named, 100)) await keep(part);
    await eachPart(
      chunks(ask, 40),
      async (part) => {
        const { items } = await this.model(
          PLAIN,
          part.map((t, i) => `${i + 1}. ${t}`).join('\n'),
          plainOut,
          'occupation.plain',
        );
        const jobs: Job[] = [];
        const none: [string, Linked][] = [];
        for (const x of items) {
          const title = part[x.n - 1];
          if (!title) continue;
          const name = titleKey(x.job);
          if (name) jobs.push({ title, name, group: x.group.trim() });
          else none.push([title, { plain: '', code: null }]);
        }
        await keep(none);
        const near = await this.semantic.nearestOccupations(jobs, 12);
        const listed = jobs.map((job, i) => ({ ...job, list: near[i] }));
        await Promise.all(
          chunks(listed, 10).map(async (ten) => keep(await this.pick(ten))),
        );
      },
      failed,
    );
    return out;
  }

  /**
   * The occupation of each job, out of the ones nearest to its plain name, the ones of the group the model named,
   * and the groups of all of them. The posted title is in view: "Product Security Engineer" is no security guard.
   */
  private async pick(
    jobs: (Job & { list: string[] })[],
  ): Promise<[string, Linked][]> {
    const lists = jobs.map(({ list, group }) =>
      [...new Set([...list, group, ...list.map(groupOf)])].filter((c) =>
        OCCUPATIONS.has(c),
      ),
    );
    const { items } = await this.model(
      PICK,
      jobs
        .map(
          (job, i) =>
            `#${i + 1} ${job.name} (posted as: ${job.title})\n${lists[i]
              .map((c, j) => {
                const o = OCCUPATIONS.get(c)!;
                return `${j + 1}. ${o.en}${o.group ? ' [group]' : ''}`;
              })
              .join('\n')}`,
        )
        .join('\n\n'),
      pickOut,
      'occupation.pick',
    );
    return items.flatMap((x): [string, Linked][] => {
      const job = jobs[x.n - 1];
      if (!job) return [];
      // None of the single occupations is this job: the general group it was put in still holds it.
      const group = OCCUPATIONS.has(job.group) ? job.group : null;
      const code = lists[x.n - 1][x.pick - 1] ?? group;
      return [[job.title, { plain: job.name, code }]];
    });
  }

  private async model<T extends z.ZodObject>(
    instructions: string,
    input: string,
    outputType: T,
    feature: string,
  ): Promise<z.infer<T>> {
    const agent = new Agent({
      name: 'Job title reader',
      instructions,
      model: MODEL,
      ...steady(MODEL),
      outputType,
    });
    const r = await run(agent, input, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    metered(feature, MODEL, r);
    if (!r.finalOutput) throw new Error('no answer');
    return r.finalOutput as z.infer<T>;
  }

  /**
   * Gives every open job of the index its occupation, up to OCCUPATION_BATCH (default 4000) jobs per tick. '' = the
   * title names no job in the list, so it is not asked again. Never throws.
   */
  async backfill(): Promise<number> {
    // Matches kept before `found_rank` existed: without a value the list would sort them above every new one.
    await this.prisma
      .$runCommandRaw({
        update: 'job_seeker_job_matches',
        updates: [
          {
            q: { found_rank: null },
            u: { $set: { found_rank: 0 } },
            multi: true,
          },
        ],
      })
      .catch((e) => this.logger.warn(`found_rank not filled: ${String(e)}`));
    if (this.filling || !this.semantic.enabled) return 0;
    this.filling = true;
    let done = 0;
    try {
      const jobs = await this.prisma.job.findMany({
        where: {
          feed: { in: ['ATS', 'JB'] },
          AND: [
            { OR: [{ occupation: null }, { occupation: { isSet: false } }] },
            { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] },
          ],
        },
        select: { id: true, title: true },
        orderBy: { created_at: 'desc' },
        take: Number(process.env.OCCUPATION_BATCH) || 4000,
      });
      const linked = await this.of(jobs.map((j) => j.title));
      const ids = new Map<string, string[]>();
      for (const j of jobs) {
        const hit = linked.get(j.title);
        if (!hit) continue;
        const code = hit.code ?? '';
        ids.set(code, [...(ids.get(code) ?? []), j.id]);
      }
      for (const [occupation, list] of ids)
        for (const part of chunks(list, 1000)) {
          // Written raw: a job's updated_at says when a source last listed it, and this is not that.
          await this.prisma.$runCommandRaw({
            update: 'jobs',
            updates: [
              {
                q: { _id: { $in: part.map((id) => ({ $oid: id })) } },
                u: { $set: { occupation } },
                multi: true,
              },
            ],
          });
          done += part.length;
        }
      if (done) this.logger.log(`occupations: ${done} job(s) linked`);
    } catch (e) {
      jobFailed(e);
      this.logger.warn(`occupations not linked: ${(e as Error).message}`);
    } finally {
      this.filling = false;
    }
    return done;
  }
}
