import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { jobCompany } from '../discovery/company';
import { zoneOf } from '../email/interview-time';
import { asked, webAnswer } from '../extension/stage';
import { NoticesService } from '../notifications/notices.service';
import { job, jobFailed } from '../health/jobs';
import { PrismaService } from '../prisma/prisma.service';
import {
  DAY,
  interviewDue,
  pick,
  refOf,
  timeWords,
  type Waiting,
  words,
} from './reminder-rules';

const EVERY_MS = 10 * 60_000;
// Daily reminders go out in the day of Egypt, Saudi Arabia and the Emirates (9:00 to 20:00 or so), in UTC hours.
const FROM_HOUR = 7;
const TO_HOUR = 17;
const MAX = 5000;

const JOB = {
  select: {
    title: true,
    company: true,
    company_url: true,
    org_domain: true,
    country_codes: true,
  },
} as const;
type JobName = { title: string; company: string };
const nameOf = (j: JobName) => `${j.title} at ${jobCompany(j)}`;

// Reminds a seeker of what they left waiting, in the bell and by email: an interview coming up (the day before and
// within the hour), and once a day at most one of the others (reminder-rules.ts KINDS).
@Injectable()
export class RemindersService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger('Reminders');
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private readonly prisma: PrismaService,
    private readonly notices: NoticesService,
  ) {}

  onModuleInit() {
    // Never from a developer's machine by accident: it could mail real people.
    if (process.env.NODE_ENV !== 'production' && process.env.REMINDERS !== 'on')
      return;
    this.timer = setInterval(
      job('reminders', EVERY_MS, () => this.run()),
      EVERY_MS,
    );
    this.timer.unref();
  }

  onModuleDestroy() {
    clearInterval(this.timer);
  }

  async run(now = new Date()) {
    if (this.running) return;
    this.running = true;
    try {
      await this.interviews(now);
      const hour = now.getUTCHours();
      if (hour >= FROM_HOUR && hour < TO_HOUR) await this.daily(now);
    } catch (e) {
      jobFailed(e);
      this.logger.warn(`failed: ${(e as Error).message}`);
    } finally {
      this.running = false;
    }
  }

  async interviews(now: Date) {
    const rows = await this.prisma.jobApplication.findMany({
      where: {
        interview_at: { gt: now, lte: new Date(now.getTime() + DAY) },
        outcome: 'INTERVIEW',
      },
      include: { job: JOB },
    });
    for (const a of rows) {
      const at = a.interview_at!;
      const due = interviewDue(at, now);
      if (!due) continue;
      const when = timeWords(at, zoneOf(a.job.country_codes));
      const title =
        due === 'soon' ? 'Your interview starts soon' : 'Interview coming up';
      await this.notices.tell(a.job_seeker_id, {
        // the time is in the key: an interview that moved is reminded about again
        key: `interview-${due}:${a.id}-${at.getTime()}`,
        kind: 'reminder',
        status: 'INTERVIEW',
        tone: 'info',
        title,
        body: `${nameOf(a.job)}, ${when}.`,
        href: `/applications/${a.id}`,
        mail: {
          subject: `${title}: ${nameOf(a.job)}`,
          lines: [
            `${nameOf(a.job)}.`,
            `When: ${when}.`,
            ...(a.interview_url ? [`Where: ${a.interview_url}`] : []),
            'Check the time in the employer’s own email too.',
          ],
          button: 'Open the application',
          href: `/applications/${a.id}`,
          category: 'reminders',
        },
      });
    }
  }

  async daily(now: Date) {
    const bySeeker = await this.waiting(now);
    if (!bySeeker.size) return;
    const today = now.toISOString().slice(0, 10);
    const told = await this.prisma.seekerNotice.findMany({
      where: {
        job_seeker_id: { in: [...bySeeker.keys()] },
        kind: 'reminder',
        created_at: { gte: new Date(now.getTime() - 60 * DAY) },
      },
      select: { job_seeker_id: true, key: true, refs: true, created_at: true },
    });
    for (const [id, waiting] of bySeeker) {
      const mine = told.filter((t) => t.job_seeker_id === id);
      const key = `reminder:${today}`;
      if (mine.some((t) => t.key === key)) continue;
      const r = pick(waiting, mine, now);
      if (!r) continue;
      const w = words(r.kind, r.due);
      await this.notices.tell(id, {
        key,
        kind: 'reminder',
        status: r.kind.toUpperCase(),
        tone: r.kind === 'needs' ? 'warning' : 'info',
        title: w.title,
        body: w.body,
        href: w.href,
        refs: r.due.map(refOf),
        mail: {
          subject: w.title,
          lines: [w.body],
          button: w.button,
          href: w.href,
          category: 'reminders',
        },
      });
    }
  }

  /** Everything left waiting, per seeker. Bounded in time: what is older than a month is not worth a nudge. */
  private async waiting(now: Date) {
    const ago = (days: number) => new Date(now.getTime() - days * DAY);
    const out = new Map<string, Waiting[]>();
    const add = (seeker: string, w: Waiting) =>
      out.set(seeker, [...(out.get(seeker) ?? []), w]);

    const [items, met, fresh, saved, quiet] = await Promise.all([
      this.prisma.applyBatchItem.findMany({
        where: {
          state: {
            notIn: [
              'SUBMITTED_CONFIRMED',
              'SUBMITTED_ATTESTED',
              'FAILED',
              'SKIPPED',
              'CANCELLED',
            ],
          },
          updated_at: { lt: ago(1), gt: ago(30) },
        },
        orderBy: { updated_at: 'desc' },
        take: MAX,
      }),
      this.prisma.jobApplication.findMany({
        where: {
          interview_at: { lt: ago(1), gt: ago(14) },
          outcome: 'INTERVIEW',
        },
        include: { job: JOB },
        take: MAX,
      }),
      this.prisma.jobSeeker.findMany({
        where: {
          user: { created_at: { lt: ago(1), gt: ago(14) } },
        },
        select: { id: true, preferences: { select: { source: true } } },
        take: MAX,
      }),
      this.prisma.jobSeekerJobMatch.findMany({
        where: {
          saved: true,
          hidden: false,
          saved_at: { lt: ago(3), gt: ago(30) },
          job: { OR: [{ expired_at: null }, { expired_at: { isSet: false } }] },
        },
        include: { job: JOB },
        orderBy: { saved_at: 'desc' },
        take: MAX,
      }),
      this.prisma.jobApplication.findMany({
        where: {
          status: 'SUBMITTED',
          submitted_at: { lt: ago(10), gt: ago(25) },
          OR: [{ outcome: null }, { outcome: { isSet: false } }],
        },
        include: { job: JOB },
        orderBy: { submitted_at: 'desc' },
        take: MAX,
      }),
    ]);

    const stuck = items.filter(
      (i) => i.state === 'VERIFY' || (asked(i)?.looped && !webAnswer(i)),
    );
    const [jobs, applied, replied] = await Promise.all([
      this.prisma.job.findMany({
        where: { id: { in: stuck.map((i) => i.job_id) } },
        select: { id: true, ...JOB.select },
      }),
      this.prisma.jobApplication.findMany({
        where: {
          job_id: { in: saved.map((s) => s.job_id) },
          job_seeker_id: { in: saved.map((s) => s.job_seeker_id) },
        },
        select: { job_id: true, job_seeker_id: true },
      }),
      this.prisma.applicationEmail.findMany({
        where: {
          application_id: { in: quiet.map((a) => a.id) },
          kind: { not: 'received' },
        },
        select: { application_id: true },
      }),
    ]);
    const jobOf = new Map(jobs.map((j) => [j.id, j]));
    for (const i of stuck) {
      const job = jobOf.get(i.job_id);
      if (job)
        add(i.job_seeker_id, { kind: 'needs', ref: i.id, what: nameOf(job) });
    }
    for (const a of met)
      add(a.job_seeker_id, { kind: 'outcome', ref: a.id, what: nameOf(a.job) });
    for (const s of fresh)
      if (s.preferences?.source !== 'USER_CONFIRMED')
        add(s.id, { kind: 'setup', ref: 'onboarding', what: '' });
    const pair = (x: { job_id: string; job_seeker_id: string }) =>
      `${x.job_seeker_id}:${x.job_id}`;
    const done = new Set(applied.map(pair));
    for (const s of saved)
      if (!done.has(pair(s)))
        add(s.job_seeker_id, {
          kind: 'saved',
          ref: s.job_id,
          what: nameOf(s.job),
        });
    const heard = new Set(replied.map((r) => r.application_id));
    for (const a of quiet)
      if (!heard.has(a.id))
        add(a.job_seeker_id, { kind: 'quiet', ref: a.id, what: nameOf(a.job) });
    return out;
  }
}
