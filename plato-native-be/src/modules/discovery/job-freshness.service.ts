import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Job, JobSource } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { MAX_POSTING_AGE_DAYS, postedCutoff } from './discovery-run.helpers';
import { job } from '../health/jobs';

// Has the posting been taken down? A listing page that is gone (404/410) or says
// so in words is closed; anything else (blocked, error, timeout) is "don't know"
// and the job stays. Returns null for "don't know".
const CLOSED_WORDS =
  /(no longer (available|accepting|open)|position (has been|is) (filled|closed)|job (is )?(closed|expired|no longer)|this (job|posting|position|role) (has )?(expired|closed|been (filled|removed))|not accepting (new )?applications(?! from)|vacancy (has been|is) (filled|closed)|the job you are looking for (is|has|no longer|could not|cannot|can't)|we couldn['’]?t find anything here)/i;

export function listingGone(status: number, body: string): boolean | null {
  if (status === 404 || status === 410) return true;
  if (status >= 200 && status < 300) return saysClosed(body);
  return null;
}

/** The page's own words say the job is closed. */
export const saysClosed = (words: string) => CLOSED_WORDS.test(words);

// Only places whose pages answer plain requests and tell the truth when a job
// closes. Boards that block bots (LinkedIn, Indeed, Glassdoor...) are never
// polled: a block would look like "closed".
export const CHECKABLE: JobSource[] = [
  JobSource.GREENHOUSE,
  JobSource.LEVER,
  JobSource.WORKABLE,
  JobSource.ASHBY,
  JobSource.REMOTIVE,
  JobSource.JOBICY,
  JobSource.REMOTEOK,
  JobSource.HIMALAYAS,
];
const BATCH = 100;
const RECHECK_MS = 3 * 86_400_000;
const EVERY_MS = 6 * 3_600_000;
const SEEN_RECHECK_MS = 86_400_000;
// An open-looking job this old that nobody has checked may be closed: the list says so.
const OLD_MS = 30 * 86_400_000;
// The feed's nightly closed list keeps index rows true; missed this long, they count as unchecked too.
const FEED_STALE_MS = 3 * 86_400_000;
const UA = 'Plato/1.0 (checking whether a posting is still open)';

// Providers whose listing pages answer plain requests honestly (see CHECKABLE), and their hosts.
export const PROBE_PROVIDERS = new Set([
  'greenhouse',
  'lever',
  'workable',
  'ashby',
  'smartrecruiters',
]);
const PROBE_HOSTS =
  /(^|\.)(greenhouse\.io|lever\.co|workable\.com|ashbyhq\.com|smartrecruiters\.com)$/;

export function canProbe(url: string): boolean {
  try {
    return PROBE_HOSTS.test(new URL(url).hostname);
  } catch {
    return false;
  }
}

// Greenhouse and Workable send a closed job's link to the company's jobs page (200, no "closed" words); an open
// job's link keeps its id wherever it ends up, the company's own site included (checked live, 21 Dec).
export function lostItsJob(url: string, landed: string): boolean {
  const id =
    /greenhouse\.io\/.*?(?:\/jobs\/|[?&]token=)(\d+)/.exec(url)?.[1] ??
    /workable\.com\/.*?\/j\/([A-Z0-9]+)/i.exec(url)?.[1];
  return !!id && !!landed && !landed.includes(id);
}

// One look at a listing page: true closed, false open, null don't know.

export async function probeListing(url: string): Promise<boolean | null> {
  try {
    const res = await fetch(url, {
      headers: { 'user-agent': UA },
      redirect: 'follow',
      signal: AbortSignal.timeout(8_000),
    });
    if (res.ok && lostItsJob(url, res.url)) return true;
    return listingGone(res.status, (await res.text()).slice(0, 200_000));
  } catch {
    return null;
  }
}

@Injectable()
export class JobFreshnessService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(JobFreshnessService.name);
  private timers: NodeJS.Timeout[] = [];

  constructor(private readonly prisma: PrismaService) {}

  onModuleInit() {
    if (process.env.FRESHNESS_CHECK === 'off') return;
    // Soon after boot, then a batch every few hours.
    const run = job('freshness', EVERY_MS, () => this.checkBatch());
    const first = setTimeout(run, 2 * 60_000);
    const loop = setInterval(run, EVERY_MS);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  onModuleDestroy() {
    this.timers.forEach(clearTimeout);
  }

  /**
   * Which of these jobs are old and unchecked ("Posted 40 days ago, may be closed"). Not the ones Plato can look at
   * itself (checkSeen does), nor index rows while the feed's closed list keeps arriving.
   */
  async mayBeClosed(
    jobs: Pick<
      Job,
      'id' | 'url' | 'apply_url' | 'posted_at' | 'expired_at' | 'feed'
    >[],
    now = new Date(),
  ): Promise<Set<string>> {
    const old = jobs.filter(
      (j) =>
        !j.expired_at &&
        j.posted_at &&
        +now - +j.posted_at >= OLD_MS &&
        !canProbe(j.apply_url || j.url),
    );
    const feeds = [...new Set(old.flatMap((j) => (j.feed ? [j.feed] : [])))];
    const fresh = feeds.length
      ? await this.prisma.ingestRun.findMany({
          where: {
            kind: 'EXPIRED',
            status: 'DONE',
            feed: { in: feeds },
            started_at: { gte: new Date(+now - FEED_STALE_MS) },
          },
          select: { feed: true },
        })
      : [];
    const kept = new Set(fresh.map((r) => r.feed));
    return new Set(
      old.filter((j) => !j.feed || !kept.has(j.feed)).map((j) => j.id),
    );
  }

  /**
   * The jobs on the page a seeker is looking at: which are closed now. Free (one plain request a job), only their own
   * matches on sites that answer honestly, and at most once a day per job, whoever looks. A site that blocks or times
   * out says nothing, so the job stays as it was.
   */
  async checkSeen(jobSeekerId: string, ids: string[], now = new Date()) {
    const mine = await this.prisma.jobSeekerJobMatch.findMany({
      where: { job_seeker_id: jobSeekerId, job_id: { in: ids } },
      select: { job_id: true },
    });
    const jobs = await this.prisma.job.findMany({
      where: { id: { in: mine.map((m) => m.job_id) } },
      select: {
        id: true,
        url: true,
        apply_url: true,
        expired_at: true,
        checked_at: true,
      },
    });
    const closed = jobs.filter((j) => j.expired_at).map((j) => j.id);
    const due = jobs.filter(
      (j) =>
        !j.expired_at &&
        canProbe(j.apply_url || j.url) &&
        !(j.checked_at && +now - +j.checked_at < SEEN_RECHECK_MS),
    );
    await Promise.all(
      due.map(async (j) => {
        const gone = await probeListing(j.apply_url || j.url);
        await this.prisma.job.update({
          where: { id: j.id },
          data: { checked_at: now, ...(gone && { expired_at: now }) },
        });
        if (gone) closed.push(j.id);
      }),
    );
    return { closed };
  }

  async checkBatch(limit = BATCH) {
    const jobs = await this.prisma.job.findMany({
      where: {
        source: { in: CHECKABLE },
        updated_at: { gte: postedCutoff(MAX_POSTING_AGE_DAYS) },
        // Mongo: `null` alone misses fields never written, so each also asks isSet: false.
        AND: [
          // Never a job-index row: the ingest closes those from the feed's expired list, and their pages are
          // not ours to poll.
          { OR: [{ feed: null }, { feed: { isSet: false } }] },
          { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] },
          {
            OR: [
              { checked_at: null },
              { checked_at: { isSet: false } },
              { checked_at: { lt: new Date(Date.now() - RECHECK_MS) } },
            ],
          },
        ],
      },
      orderBy: { checked_at: 'asc' },
      take: limit,
      select: { id: true, url: true, apply_url: true },
    });
    let closed = 0;
    for (let i = 0; i < jobs.length; i += 5) {
      await Promise.all(
        jobs.slice(i, i + 5).map(async (job) => {
          const gone = await probeListing(job.apply_url || job.url);
          if (gone) closed++;
          await this.prisma.job.update({
            where: { id: job.id },
            data: {
              checked_at: new Date(),
              ...(gone && { expired_at: new Date() }),
            },
          });
        }),
      );
    }
    if (jobs.length)
      this.logger.log(`Freshness: checked ${jobs.length}, closed ${closed}`);
    return { checked: jobs.length, closed };
  }
}
