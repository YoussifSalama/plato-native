import { Injectable } from '@nestjs/common';
import type { ApplyBatch, ApplyBatchItem } from '@prisma/client';
import { companyMark, companyTile, jobCompany } from '../discovery/company';
import { approvedJobs, currentRound, holds } from '../extension/round';
import {
  quiet,
  type Stage,
  stageOf,
  type Waiting,
  waitingOf,
  webAnswer,
} from '../extension/stage';
import { plainNeed, stopOf } from '../extension/need-text';
import { PrismaService } from '../prisma/prisma.service';

// What the Applications page (board 4a) and "Plato at work" (board 3b) show. A job sent to the extension has no
// application row until a browser takes it, so both are read together here and the pages never have to merge them.
export const GROUPS = [
  'progress',
  'needs',
  'sent',
  'failed',
  'skipped',
] as const;
export type Group = (typeof GROUPS)[number];
const PROBLEMS = ['FAILED', 'EXPIRED'] as const;
const OPEN = [
  'QUEUED',
  'IN_PROGRESS',
  'NEEDS_INPUT',
  'NEEDS_USER_VERIFICATION',
  'EXTENSION_ACTIVE',
] as const;
const DONE_ITEMS = [
  'SUBMITTED_CONFIRMED',
  'SUBMITTED_ATTESTED',
  'FAILED',
  'SKIPPED',
  'CANCELLED',
] as const;
const ONLINE_MS = 90_000; // as extension/progress.ts
// The words on a job that did not go (the same as the web's FAILURE_KIND), so every page names it the same way.
const OUTCOME: Record<string, string> = {
  human_check: 'Human check on the site',
  unknown_fact: 'Needs a fact about you',
  invalid_answer: 'An answer was rejected',
  ineligible: 'Not a fit',
  duplicate: 'Same role already handled',
  closed: 'Posting closed',
  site_error: 'The site had a problem',
  unsupported: 'Site not supported',
  dry_run: 'Dry run',
  no_resume: 'No CV on file',
  blocked_by_site: "The site doesn't allow this",
  not_submitted: "You didn't submit it",
};
const CODE = /\bPL-[A-HJ-NP-Z2-9]{6}\b/;

type AppLite = {
  id: string;
  job_id: string;
  status: string;
  engine: string | null;
  needs_input: unknown;
  verify_attempt: string | null;
  failure_kind: string | null;
  error: string | null;
  submitted_at: Date | null;
  created_at: Date;
  updated_at: Date;
};
const APP = {
  id: true,
  job_id: true,
  status: true,
  engine: true,
  needs_input: true,
  verify_attempt: true,
  failure_kind: true,
  error: true,
  submitted_at: true,
  created_at: true,
  updated_at: true,
} as const;
const JOB = {
  id: true,
  title: true,
  company: true,
  location: true,
  url: true,
  apply_url: true,
  org_domain: true,
  org_logo: true,
  company_url: true,
  raw: true,
} as const;

type Entry = {
  job_id: string;
  app?: AppLite;
  item?: ApplyBatchItem;
  stage: Stage;
  percent: number;
  step: string;
  need: (Waiting & { review?: unknown; code?: string }) | null;
  at: Date;
};

// The rows the server-side worker owns, in the same words.
function fromApp(app: AppLite): Entry {
  const base = { job_id: app.job_id, app, at: app.updated_at };
  const asks = app.needs_input as {
    reason?: string;
    message?: string;
    questions?: Waiting['questions'];
  } | null;
  if (app.status === 'SUBMITTED')
    return {
      ...base,
      stage: 'sent',
      percent: 100,
      step: 'Sent',
      need: null,
      at: app.submitted_at ?? app.updated_at,
    };
  if (
    app.status === 'SKIPPED' ||
    (PROBLEMS as readonly string[]).includes(app.status)
  )
    return {
      ...base,
      stage: app.status === 'SKIPPED' ? 'skipped' : 'failed',
      percent: 0,
      step: app.status === 'SKIPPED' ? 'Skipped' : "Didn't go through",
      need: null,
    };
  const need: Waiting | null =
    app.status === 'NEEDS_USER_VERIFICATION'
      ? {
          kind: 'captcha',
          text: "The site wants to check that you're a person.",
        }
      : app.status === 'NEEDS_INPUT'
        ? asks?.questions?.length
          ? {
              kind: 'ask',
              ...plainNeed({
                kind: 'ask',
                text: '',
                questions: asks.questions,
              }),
              questions: asks.questions,
            }
          : {
              kind: 'stop',
              text:
                asks?.message ?? 'The form asks something Plato cannot answer.',
            }
        : app.status === 'EXTENSION_ACTIVE' && app.verify_attempt
          ? plainOf(waitingOf({ state: 'VERIFY' }))
          : null;
  if (need)
    return { ...base, stage: 'needs', percent: 80, step: 'Needs you', need };
  return app.status === 'QUEUED'
    ? { ...base, stage: 'ready', percent: 15, step: 'Next in line', need: null }
    : {
        ...base,
        stage: 'working',
        percent: 80,
        step: 'Filling the form',
        need: null,
      };
}

/** What the job waits for with the seeker's words in place of the run's own (need-text.ts), the same on every page. */
export function plainOf<W extends Waiting>(
  w: W | null,
  item?: { detail?: unknown },
): (W & { code?: string }) | null {
  if (!w) return null;
  return { ...w, ...plainNeed(w, item ? stopOf(item.detail, w) : null) };
}

// "Plato at work" reads top down: what needs the seeker, what is happening now, what is next, what is done.
const RANK: Record<Stage, number> = {
  needs: 0,
  working: 1,
  ready: 2,
  tailoring: 3,
  sent: 4,
  failed: 5,
  skipped: 6,
  cancelled: 7,
};

const grouped = (item?: ApplyBatchItem | null) => {
  const w = item ? waitingOf(item) : null;
  return w?.kind === 'ask' && !!w.looped && !webAnswer(item!);
};

const openAsks = (item: ApplyBatchItem) => {
  const w = waitingOf(item);
  const given = new Set((w?.given ?? []).map((g) => g.id));
  return (w?.questions ?? []).filter((q) => !given.has(q.id)).length;
};

@Injectable()
export class ApplicationsBoardService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The first page of every group in one read, how many tailored CVs wait for the seeker's OK, and the counts. The
   * Applications page and the extension panel both read this (owner, 26 Dec: the same jobs, counts and words on both).
   * `each`: the needs group lists every job with its own questions (the panel has no question box on top); the counts
   * are the same either way: every job that needs the seeker, plus one for the CVs to check.
   */
  async board(jobSeekerId: string, take: number, each = false) {
    const open = await this.open(jobSeekerId);
    const [progress, needs, sent, failed, skipped] = await Promise.all(
      GROUPS.map((g) =>
        this.list(jobSeekerId, g, 0, take, open, g === 'needs' && each),
      ),
    );
    const waiting = open.entries.filter((e) => e.stage === 'needs').length;
    return {
      progress,
      needs,
      sent,
      failed,
      skipped,
      cvs_to_check: open.toCheck,
      counts: {
        progress: progress.total,
        needs: waiting + (open.toCheck ? 1 : 0),
        sent: sent.total,
        failed: failed.total,
        skipped: skipped.total,
      },
    };
  }

  async list(
    jobSeekerId: string,
    group: Group,
    skip: number,
    take: number,
    known?: Awaited<ReturnType<ApplicationsBoardService['open']>>,
    each = false, // every job with its own questions (the activity panel, which has no question box on top)
  ) {
    const open = known ?? (await this.open(jobSeekerId));
    if (group === 'progress' || group === 'needs') {
      // A finished batch's questions are asked once on top of the page (round/questions), not again per job.
      const all = open.entries.filter(
        (e) =>
          (e.stage === 'needs') === (group === 'needs') &&
          !(e.stage === 'needs' && !each && grouped(e.item)),
      );
      return {
        items: await this.hydrate(jobSeekerId, all.slice(skip, skip + take)),
        total: all.length,
      };
    }
    if (group === 'skipped') {
      const all = await this.skipped(jobSeekerId, open.jobs);
      return {
        items: await this.hydrate(jobSeekerId, all.slice(skip, skip + take)),
        total: all.length,
      };
    }
    // Settled applications: any number of them, so the database pages them. A job Plato is on again is not settled.
    const where = {
      job_seeker_id: jobSeekerId,
      status: group === 'sent' ? ('SUBMITTED' as const) : { in: [...PROBLEMS] },
      ...(open.jobs.length && { job_id: { notIn: open.jobs } }),
    };
    const [rows, total] = await Promise.all([
      this.prisma.jobApplication.findMany({
        where,
        orderBy:
          group === 'sent'
            ? [{ submitted_at: 'desc' }, { id: 'desc' }]
            : [{ updated_at: 'desc' }, { id: 'desc' }],
        skip,
        take,
        select: APP,
      }),
      this.prisma.jobApplication.count({ where }),
    ]);
    return { items: await this.hydrate(jobSeekerId, rows.map(fromApp)), total };
  }

  /**
   * Jobs let go before anything was sent, as the extension's end list calls them. "Skip" cancels the item and drops its
   * application row, so those are read from the items (the latest per job); the rest are applications marked SKIPPED
   * (closed, already applied). A job with any other application is shown by that one.
   */
  // ponytail: read whole and paged in memory (two collections, one row per job); a union in the database if it grows.
  private async skipped(jobSeekerId: string, openJobs: string[]) {
    const [items, apps] = await Promise.all([
      this.prisma.applyBatchItem.findMany({
        where: {
          job_seeker_id: jobSeekerId,
          state: 'CANCELLED',
          job_id: { notIn: openJobs },
        },
      }),
      this.prisma.jobApplication.findMany({
        where: { job_seeker_id: jobSeekerId, job_id: { notIn: openJobs } },
        select: APP,
      }),
    ]);
    const byJob = new Map<string, Entry>();
    for (const item of items) {
      const had = byJob.get(item.job_id);
      if (!had || had.at < item.updated_at)
        byJob.set(item.job_id, {
          job_id: item.job_id,
          item,
          stage: 'skipped',
          percent: 0,
          step: 'Skipped',
          need: null,
          at: item.updated_at,
        });
    }
    for (const app of apps)
      if (app.status === 'SKIPPED') byJob.set(app.job_id, fromApp(app));
      else byJob.delete(app.job_id);
    return [...byJob.values()].sort((a, b) => +b.at - +a.at);
  }

  /** One application as the same row every list shows; null = not this seeker's. */
  async row(jobSeekerId: string, applicationId: string) {
    const app = await this.prisma.jobApplication.findFirst({
      where: { id: applicationId, job_seeker_id: jobSeekerId },
      select: APP,
    });
    if (!app) return null;
    const item = await this.prisma.applyBatchItem.findFirst({
      where: {
        job_seeker_id: jobSeekerId,
        job_id: app.job_id,
        state: { notIn: [...DONE_ITEMS] },
      },
      orderBy: { created_at: 'desc' },
    });
    if (!item) return (await this.hydrate(jobSeekerId, [fromApp(app)]))[0];
    const batches = await this.prisma.applyBatch.findMany({
      where: { id: item.batch_id },
    });
    const held = await holds(this.prisma, jobSeekerId, [item], batches);
    return (
      await this.hydrate(jobSeekerId, [
        { ...this.fromItem(item, held.get(item.id)), app },
      ])
    )[0];
  }

  /**
   * The round on screen: its counts, its tailored CVs, and one page of its jobs. `only` keeps the ones Plato made a CV
   * for (also when the seeker then chose their own); `job` asks for the page that job is on.
   */
  async live(
    jobSeekerId: string,
    skip: number,
    take: number,
    only?: 'cvs',
    job?: string,
  ) {
    const { batches, items, running } = await currentRound(
      this.prisma,
      jobSeekerId,
    );
    const held = await holds(this.prisma, jobSeekerId, items, batches);
    const online = await this.online(jobSeekerId);
    const entries = items.map((i) => this.fromItem(i, held.get(i.id), online));
    const counts: Record<string, number> = {};
    for (const e of entries) counts[e.stage] = (counts[e.stage] ?? 0) + 1;
    const tailored = items.filter((i) => i.resume_choice === 'tailored');
    const made = items.filter((i) => i.resume_state);
    const ok = await approvedJobs(
      this.prisma,
      jobSeekerId,
      made.map((i) => i.job_id),
    );
    const shown = only ? entries.filter((e) => e.item!.resume_state) : entries;
    if (!only) shown.sort((a, b) => RANK[a.stage] - RANK[b.stage]);
    const at = job ? shown.findIndex((e) => e.job_id === job) : -1;
    const from = at >= 0 ? Math.floor(at / take) * take : skip;
    const linked = await this.prisma.extensionDevice.count({
      where: { job_seeker_id: jobSeekerId, revoked_at: null },
    });
    return {
      running,
      started_at: batches.at(-1)?.created_at ?? null,
      label: batches.length === 1 ? (batches[0].label ?? null) : null,
      hold: batches.some((b: ApplyBatch) => b.hold),
      online,
      linked: linked > 0,
      counts: {
        total: items.length,
        sent: counts.sent ?? 0,
        working: counts.working ?? 0,
        needs: counts.needs ?? 0,
        ready: counts.ready ?? 0,
        tailoring: counts.tailoring ?? 0,
        failed: (counts.failed ?? 0) + (counts.skipped ?? 0),
      },
      cvs: {
        total: tailored.length,
        // a failed build goes with the profile's CV: it is not waited for
        ready: tailored.filter(
          (i) => i.resume_state !== 'waiting' && i.resume_state !== 'tailoring',
        ).length,
        to_check: [...held.values()].filter((h) => h === 'review').length,
        // answered on "Check each CV": approved, their own CV chosen, or already gone
        settled: made.filter(
          (i) =>
            i.state !== 'PENDING' ||
            i.resume_choice !== 'tailored' ||
            ok.has(i.job_id),
        ).length,
        made: made.length,
      },
      skip: from,
      items: await this.hydrate(jobSeekerId, shown.slice(from, from + take)),
      total: shown.length,
    };
  }

  /** A linked browser talked to the server lately: it is working, so a question waits for its batch to loop. */
  private async online(jobSeekerId: string) {
    const devices = await this.prisma.extensionDevice.findMany({
      where: { job_seeker_id: jobSeekerId, revoked_at: null },
      select: { last_used_at: true },
    });
    const seen = Math.max(
      0,
      ...devices.map((d) => d.last_used_at?.getTime() ?? 0),
    );
    return Date.now() - seen < ONLINE_MS;
  }

  private fromItem(
    item: ApplyBatchItem,
    held?: 'tailoring' | 'review',
    online = false,
  ): Entry {
    const s = quiet(stageOf(item, held ?? null), item, online);
    const need = s.stage === 'needs' ? plainOf(waitingOf(item), item) : null;
    // "Check the answers, then Plato sends it": what it filled, so they can be checked here
    const review = (item.detail as { review?: unknown } | null)?.review;
    return {
      job_id: item.job_id,
      item,
      ...s,
      need: need?.kind === 'review' && review ? { ...need, review } : need,
      at: item.updated_at,
    };
  }

  // Everything not settled yet: the extension's open jobs, then the applications no open job covers.
  // ponytail: read whole and paged in memory; a seeker has tens of open jobs, never thousands.
  private async open(jobSeekerId: string) {
    const items = await this.prisma.applyBatchItem.findMany({
      where: { job_seeker_id: jobSeekerId, state: { notIn: [...DONE_ITEMS] } },
      orderBy: { created_at: 'asc' },
      take: 500,
    });
    const jobs = [...new Set(items.map((i) => i.job_id))];
    const [batches, apps] = await Promise.all([
      this.prisma.applyBatch.findMany({
        where: { id: { in: [...new Set(items.map((i) => i.batch_id))] } },
      }),
      this.prisma.jobApplication.findMany({
        where: {
          job_seeker_id: jobSeekerId,
          status: { in: [...OPEN] },
          ...(jobs.length && { job_id: { notIn: jobs } }),
        },
        orderBy: { created_at: 'asc' },
        take: 500,
        select: APP,
      }),
    ]);
    const held = await holds(this.prisma, jobSeekerId, items, batches);
    const online = await this.online(jobSeekerId);
    const entries = [
      ...items.map((i) => this.fromItem(i, held.get(i.id), online)),
      ...apps.map(fromApp),
    ].sort((a, b) => b.percent - a.percent); // the furthest along first; equal ones keep their place in line
    return {
      entries,
      jobs,
      toCheck: [...held.values()].filter((h) => h === 'review').length,
    };
  }

  private async hydrate(jobSeekerId: string, entries: Entry[]) {
    if (!entries.length) return [];
    const ids = [...new Set(entries.map((e) => e.job_id))];
    const mine = { job_seeker_id: jobSeekerId, job_id: { in: ids } };
    const [jobs, apps, cvs, sentFiles] = await Promise.all([
      this.prisma.job.findMany({ where: { id: { in: ids } }, select: JOB }),
      this.prisma.jobApplication.findMany({
        where: mine,
        select: { ...APP, resume_key: true },
      }),
      this.prisma.careerResume.findMany({
        where: mine,
        orderBy: { created_at: 'desc' },
        select: { id: true, job_id: true, approved: true, created_at: true },
      }),
      this.prisma.applyBatchItem.findMany({
        where: mine,
        orderBy: { created_at: 'desc' },
        select: { job_id: true, resume_sent: true },
      }),
    ]);
    return entries.map((e) => {
      const job = jobs.find((j) => j.id === e.job_id);
      const app = apps.find((a) => a.job_id === e.job_id);
      const made = cvs.filter((c) => c.job_id === e.job_id);
      const cv = made.find((c) => c.approved) ?? made[0];
      const file = (e.item?.resume_sent ??
        sentFiles.find((s) => s.job_id === e.job_id && s.resume_sent)
          ?.resume_sent) as { kind?: string } | null | undefined;
      const mark = job ? companyMark(job) : null;
      const over = e.stage === 'failed' || e.stage === 'skipped';
      const error = over
        ? (app?.error ??
          (e.item?.state === 'CANCELLED'
            ? 'Skipped before Submit. Nothing was sent.'
            : null))
        : null;
      return {
        key: e.item?.id ?? app?.id ?? e.job_id,
        item_id: e.item?.id ?? null,
        application_id: app?.id ?? null,
        job_id: e.job_id,
        title: job?.title ?? 'Job',
        company: job ? jobCompany(job) : '',
        location: job?.location ?? null,
        logo: mark?.logo ?? null,
        icon: job ? companyTile(job).icon : null, // the website's icon, for the extension panel's tile
        domain: mark?.domain ?? null,
        url: job?.url ?? job?.apply_url ?? null,
        stage: e.stage,
        percent: e.percent,
        step: e.step,
        need: e.need,
        // The answers were given here; the browser has not carried on yet.
        answered: !!e.item && !!webAnswer(e.item),
        // its questions are in the finished batch's box (answered once for every form): how many are left, else 0
        round_questions:
          e.stage === 'needs' && grouped(e.item) ? openAsks(e.item!) : 0,
        // The tailored CV made for this job, to look at; whether a file already went up, and which kind.
        resume: cv ? { id: cv.id, approved: cv.approved } : null,
        resume_choice: e.item?.resume_choice ?? null,
        cv_sent:
          file?.kind === 'profile_fallback'
            ? 'profile'
            : file || app?.resume_key
              ? 'tailored'
              : null,
        failure_kind: app?.failure_kind ?? null,
        error,
        // the chip every page shows: the step, or for a job that did not go, what kind of problem it was
        label: over
          ? ((app?.failure_kind && OUTCOME[app.failure_kind]) ?? e.step)
          : e.step,
        // the error code of a server problem, shown with it everywhere (the seeker sends it to us)
        code:
          e.need?.code ?? (over ? (CODE.exec(error ?? '')?.[0] ?? null) : null),
        engine: app?.engine ?? (e.item ? 'EXTENSION' : null),
        created_at: e.item?.created_at ?? app?.created_at ?? null,
        at: e.at,
      };
    });
  }
}
