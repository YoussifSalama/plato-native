/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-member-access */
import { companyMark, companyTile, jobCompany } from '../discovery/company';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
  Optional,
} from '@nestjs/common';
import { FieldShotsService, shotKeysOf } from './field-shots.service';
import {
  AnswerCheckService,
  type CheckItem,
  type Verdict,
} from './answer-check.service';
import { checkLocal } from './answer-rules';
import { randomUUID } from 'crypto';
import { applicationNotification } from '../notifications/notification-factory';
import { NoticesService } from '../notifications/notices.service';
import { NotificationsBus } from '../notifications/notifications.bus';
import { ApplyEventsBus, ApplyStep } from '../apply/apply-events.bus';
import { NOTIFY_APPLICATION_STATUSES } from '../notifications/notification-factory';
import { PrismaService } from '../prisma/prisma.service';
import {
  canMove,
  ItemState,
  LEASE_MS,
  PRE_ARMED,
  TERMINAL,
} from './batch-state';
import { hitOrThrow } from './extension-auth.guard';
import {
  PROBE_PROVIDERS,
  probeListing,
  saysClosed,
} from '../discovery/job-freshness.service';
import { roleKey } from '../apply/eligibility';
import { ExtensionPrincipal } from './extension.service';
import {
  extensionProvider,
  policyFor,
  ProviderPolicy,
} from './provider-policy';
import type { StoredReview } from './v3/v3-contract';
import { applyTokens, requireApplyTokens } from './apply-tokens';
import { readSettings } from './settings';
import { currentRound, holds } from './round';
import { plainNeed, stopOf } from './need-text';
import {
  asked,
  type Waiting,
  waitingOf,
  type WebAnswer,
  webAnswer,
  stageOf,
} from './stage';
import { job, jobFailed } from '../health/jobs';
import {
  give,
  groupQuestions,
  questionKey,
  type Where,
} from './round-questions';

const OBJECT_ID = /^[0-9a-f]{24}$/;
// A browser that is only slow to renew settles its own job first.
const RECOVER_GRACE_MS = 2 * 60_000;
const whereOf = (j: {
  country_codes?: string[] | null;
  salary_currency?: string | null;
}): Where => ({
  country: [...(j.country_codes ?? [])].sort().join('/') || null,
  currency: j.salary_currency ?? null,
});
/** The web's answers are there and no run has used them yet (a start or a new claim keeps them). */
const unused = (i: { web_answer?: unknown }) =>
  !!(i.web_answer as { answers?: unknown[] } | null)?.answers?.length;
const wOf = asked;
/** What a job waits for when nothing was written on it: the last stop its run reported. */
const stopped = (i: { detail?: unknown }): Waiting => {
  const last = (
    i.detail as { stops?: { message?: string; reason?: string }[] } | null
  )?.stops?.at(-1);
  return {
    kind: /captcha|human/i.test(last?.reason ?? '') ? 'captcha' : 'stop',
    text: last?.message || 'Plato stopped on this job before it was sent.',
  };
};
const MAX_BATCH = 50;
// A job that already has an application in one of these may be tried again.
const RETRYABLE = ['FAILED', 'SKIPPED', 'EXPIRED'];
// ...and with the seeker's explicit "apply again" (owner, 2026-11-18): also one marked as sent. A job Plato is
// working on right now (EXTENSION_ACTIVE / a live item) is never doubled.
const retryable = (reapply?: boolean | null) =>
  reapply ? [...RETRYABLE, 'SUBMITTED'] : RETRYABLE;
const LIVE: ItemState[] = [...PRE_ARMED, 'AWAITING_SUBMIT', 'VERIFY'];
const SESSION_OVER: string[] = [
  'SUBMITTED_CONFIRMED',
  'SUBMITTED_ATTESTED',
  'SKIPPED',
  'CANCELLED',
];

type Detail = Record<string, any>;
const det = (d: unknown): Detail => (d as Detail | null) ?? {};
export interface TransitionInput {
  attempt_id: string;
  seq: number;
  to: ItemState;
  detail?: {
    failure_kind?: string;
    message?: string;
    marker?: string;
    reason?: string;
  };
}

// Every transition is kept (newest last) so the seeker can see each step the
// extension took; `last` stays the latest one for everything that reads it.
export const HISTORY_CAP = 50;
export interface HistoryEntry {
  at: string;
  from: string;
  to: string;
  message?: string;
  reason?: string;
  marker?: string;
  failure_kind?: string;
}
export const withHistory = (
  prev: Detail,
  entry: HistoryEntry,
): HistoryEntry[] => {
  const past = Array.isArray(prev.history)
    ? (prev.history as HistoryEntry[])
    : [];
  return [...past, entry].slice(-HISTORY_CAP);
};

const now = () => new Date();
const inMs = (ms: number) => new Date(Date.now() + ms);

@Injectable()
export class ExtensionBatchService implements OnModuleInit, OnModuleDestroy {
  private sweep?: NodeJS.Timeout;

  onModuleInit() {
    this.sweep = setInterval(
      job('extension-sweep', 60_000, () =>
        this.recoverAll().catch((e: Error) => {
          jobFailed(e);
          this.logger.warn(`sweep failed: ${e.message}`);
        }),
      ),
      60_000,
    );
    this.sweep.unref();
  }

  onModuleDestroy() {
    clearInterval(this.sweep);
  }

  private readonly logger = new Logger('ExtensionBatch');
  // ponytail: policy lookup is a field so tests can enable a fixture
  // provider; production always uses the real gate (provider-policy.ts).
  policy: (provider: string) => ProviderPolicy = policyFor;
  // Set by the v3 engine (v3-session.service.ts): the open placeholders of an item's live session; undefined = not in memory.
  v3Lock?: (itemId: string) => string[] | undefined;
  /** The item's saved v3 conversation (apply_sessions), once the item is over. */
  async dropSession(itemId: string) {
    await this.dropShots(itemId);
    await this.prisma.applySession.deleteMany({ where: { item_id: itemId } });
  }

  /** The job is over: the pictures of its fields go (its questions' and every one its run asked for). */
  private async dropShots(itemId: string) {
    if (!this.shots) return;
    try {
      const [row, item] = await Promise.all([
        this.prisma.applySession.findUnique({
          where: { item_id: itemId },
          select: { job_seeker_id: true, data: true },
        }),
        this.prisma.applyBatchItem.findUnique({
          where: { id: itemId },
          select: { job_seeker_id: true, waiting: true },
        }),
      ]);
      const seeker = row?.job_seeker_id ?? item?.job_seeker_id;
      const keys = shotKeysOf(item?.waiting, {
        shotKeys: (row?.data as { shotKeys?: unknown } | null)?.shotKeys,
      });
      if (seeker && keys.length) await this.shots.drop(seeker, keys);
    } catch (e) {
      this.logger.warn(
        `item ${itemId}: pictures not deleted (${(e as Error).message})`,
      );
    }
  }

  constructor(
    private readonly prisma: PrismaService,
    private readonly notifications: NotificationsBus,
    private readonly events: ApplyEventsBus,
    @Optional() private readonly shots?: FieldShotsService,
    @Optional() private readonly checker?: AnswerCheckService,
    @Optional() private readonly notices?: NoticesService,
  ) {}

  /** The seeker's queue changed: the web pages and the extension panel read again now (ApplyEventsBus.queueChanged). */
  changed(jobSeekerId: string, itemId?: string | null, state?: string | null) {
    this.events.queueChanged?.(jobSeekerId, itemId, state);
  }

  // ---- web (cookie): create a batch ---------------------------------

  // `resumes`: the seeker already chose per job on the web's review screen (their own
  // CV, or the resume Plato made and they approved), so the extension won't ask again.
  async createBatch(
    jobSeekerId: string,
    jobIds: string[],
    searchId?: string,
    resumes?: Record<string, 'profile' | 'tailored'>,
    reapply?: boolean,
    hold?: boolean,
    covered?: boolean, // the seeker saw the warning: start only the jobs their tokens cover
  ) {
    const ids = [...new Set(jobIds)];
    if (
      !ids.length ||
      ids.length > MAX_BATCH ||
      ids.some((i) => !OBJECT_ID.test(i))
    )
      throw new BadRequestException(`Send 1 to ${MAX_BATCH} valid job ids`);
    await requireApplyTokens(jobSeekerId);
    const jobs = await this.prisma.job.findMany({
      where: { id: { in: ids } },
      select: {
        id: true,
        source: true,
        apply_url: true,
        url: true,
        title: true,
        company: true,
        org_domain: true,
        company_url: true,
        feed: true,
        expired_at: true,
      },
    });
    const apps = await this.prisma.jobApplication.findMany({
      where: { job_seeker_id: jobSeekerId, job_id: { in: ids } },
      select: { job_id: true, status: true },
    });
    const liveItems = await this.prisma.applyBatchItem.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        job_id: { in: ids },
        state: { in: ['PENDING', ...LIVE] },
      },
      select: { job_id: true },
    });
    // A merged copy of a job already sent (docs/rag/02-dedupe.md) counts as sent: never a second application.
    const copies =
      (await this.prisma.jobSeekerJobMatch?.findMany?.({
        where: {
          job_seeker_id: jobSeekerId,
          job_id: { in: ids },
          duplicate_of: { not: null },
        },
        select: { job_id: true, duplicate_of: true },
      })) ?? [];
    const sentKeepers = new Set(
      (copies.length
        ? await this.prisma.jobApplication.findMany({
            where: {
              job_seeker_id: jobSeekerId,
              job_id: { in: copies.map((c) => c.duplicate_of!) },
              status: 'SUBMITTED',
            },
            select: { job_id: true },
          })
        : []
      ).map((a) => a.job_id),
    );
    const sentCopy = new Set(
      copies
        .filter((c) => sentKeepers.has(c.duplicate_of!))
        .map((c) => c.job_id),
    );
    const accepted: { job_id: string; provider: string; reapply?: boolean }[] =
      [];
    const rejected: { job_id: string; reason: string }[] = [];
    for (const id of ids) {
      const job = jobs.find((j) => j.id === id);
      const app = apps.find((a) => a.job_id === id);
      const source = job && extensionProvider(job);
      if (!job) rejected.push({ job_id: id, reason: 'unknown_job' });
      // Closed since it was listed (the ingest's expired list, or an earlier look).
      else if (job.expired_at) rejected.push({ job_id: id, reason: 'closed' });
      else if (sentCopy.has(id) && !reapply)
        rejected.push({ job_id: id, reason: 'applied' });
      else if (!source) rejected.push({ job_id: id, reason: 'no_provider' });
      else if (this.policy(source) !== 'FILL_ONLY')
        rejected.push({ job_id: id, reason: 'provider_blocked' });
      else if (
        (app && !retryable(reapply).includes(app.status)) ||
        liveItems.some((i) => i.job_id === id)
      )
        // 'applied': marked as sent, the seeker may ask again with reapply; 'duplicate': Plato is on it now
        rejected.push({
          job_id: id,
          reason:
            app?.status === 'SUBMITTED' &&
            !liveItems.some((i) => i.job_id === id)
              ? 'applied'
              : 'duplicate',
        });
      else
        accepted.push({
          job_id: id,
          provider: source,
          ...(app?.status === 'SUBMITTED' && { reapply: true }),
        });
    }
    // Queued from the web means "waiting for the extension": a batch request spends the tag for every job in it,
    // accepted or refused. Clearing only the accepted ones left a refused one (a second, racing request: React's
    // dev double effect, a double click) showing "Queued on Plato" with nothing queued.
    await this.prisma.jobSeekerJobMatch?.updateMany({
      where: { job_seeker_id: jobSeekerId, job_id: { in: ids } },
      data: { extension_queued: false },
    });
    // A posting taken down ("Sorry, we couldn't find anything here") never reaches the queue: look once, close it in
    // the index so no search shows it again, and tell the caller (owner, 30 Nov). Only pages that answer honestly.
    const closed = await Promise.all(
      accepted.map(async (a) => {
        if (!PROBE_PROVIDERS.has(a.provider)) return false;
        const job = jobs.find((j) => j.id === a.job_id)!;
        if (!(await probeListing(job.apply_url || job.url))) return false;
        await this.prisma.job.update({
          where: { id: a.job_id },
          data: { expired_at: new Date(), checked_at: new Date() },
        });
        rejected.push({ job_id: a.job_id, reason: 'closed' });
        return true;
      }),
    );
    accepted.splice(
      0,
      accepted.length,
      ...accepted.filter((_, i) => !closed[i]),
    );
    await this.fitTokens(jobSeekerId, accepted, rejected, covered);
    // Why picked jobs were left out, for support ("8 picked, 4 applied").
    if (rejected.length)
      this.logger.log(
        `seeker ${jobSeekerId}: ${accepted.length} queued, left out ${rejected.map((r) => `${r.job_id}=${r.reason}`).join(' ')}`,
      );
    if (!accepted.length) return { batch_id: null, items: [], rejected };
    // Name the batch after the search it came from (only the seeker's own search).
    const run =
      searchId && OBJECT_ID.test(searchId)
        ? await this.prisma.discoveryRun?.findFirst({
            where: { id: searchId, job_seeker_id: jobSeekerId },
            select: { id: true, query: true },
          })
        : null;
    const q = (run?.query ?? {}) as {
      requestedTitles?: string[];
      titles?: string[];
    };
    // Which CV each job goes with: the one picked for it, else the seeker's standing choice. Kept on the item from the
    // start, so a tailored CV can be made before the job's turn (resume-ahead.service.ts).
    const seeker = await this.prisma.jobSeeker?.findUnique({
      where: { id: jobSeekerId },
      select: { extension_settings: true },
    });
    const prefs = seeker ? readSettings(seeker.extension_settings) : null;
    const choiceOf = (jobId: string) => resumes?.[jobId] ?? prefs?.resumeMode;
    const tailored = accepted.some((a) => choiceOf(a.job_id) === 'tailored');
    const batch = await this.prisma.applyBatch.create({
      data: {
        job_seeker_id: jobSeekerId,
        ...(tailored && (hold ?? prefs?.resumeReview) && { hold: true }),
        ...(run && {
          search_id: run.id,
          label: q.requestedTitles?.[0] ?? q.titles?.[0] ?? null,
        }),
      },
    });
    const items: any[] = [];
    for (const a of accepted)
      items.push(
        await this.prisma.applyBatchItem.create({
          data: {
            batch_id: batch.id,
            job_seeker_id: jobSeekerId,
            ...a,
            ...(choiceOf(a.job_id) && { resume_choice: choiceOf(a.job_id) }),
            ...(choiceOf(a.job_id) === 'tailored' && {
              resume_state: 'waiting',
            }),
          },
        }),
      );
    this.changed(jobSeekerId, null, 'PENDING');
    // With the job, like the list: the panel's round summary read "? Job" for every job it started.
    return {
      batch_id: batch.id,
      items: items.map((i) => {
        const j = jobs.find((x) => x.id === i.job_id);
        return {
          ...dto(i),
          job: j && { title: j.title, company: jobCompany(j) },
        };
      }),
      rejected,
    };
  }

  /**
   * The balance does not cover every job picked (owner, 24 Dec): nothing is queued until the seeker was told and said
   * yes (`covered`); then only the first jobs it covers start. Jobs already in line count: they spend it first.
   */
  private async fitTokens(
    jobSeekerId: string,
    accepted: { job_id: string }[],
    rejected: { job_id: string; reason: string }[],
    covered?: boolean,
  ) {
    const t = accepted.length ? await applyTokens(jobSeekerId) : null;
    if (!t) return;
    const open = await this.prisma.applyBatchItem.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        state: { in: ['PENDING', ...LIVE] },
      },
    });
    const inLine = open.filter((i) =>
      ['ready', 'tailoring', 'working'].includes(stageOf(i).stage),
    ).length;
    const covers = Math.max(0, Math.floor(t.balance / t.each) - inLine);
    if (accepted.length <= covers) return;
    if (!covered)
      throw new ConflictException({
        code: 'tokens_cover_part',
        message: `Your Plato tokens cover about ${covers} of these ${accepted.length} jobs. Nothing was started.`,
        jobs: accepted.length,
        covers,
        inLine,
        needed: Math.ceil(t.each * (accepted.length + inLine)),
        balance: Math.floor(t.balance),
      });
    for (const a of accepted.splice(covers))
      rejected.push({ job_id: a.job_id, reason: 'tokens' });
  }

  // ---- token API ------------------------------------------------------

  /** Items that still need attention. Sweeps expired leases first. */
  async list(p: ExtensionPrincipal) {
    await this.recover(p.jobSeekerId);
    const rows = await this.prisma.applyBatchItem.findMany({
      where: { job_seeker_id: p.jobSeekerId, state: { notIn: TERMINAL } },
      orderBy: { created_at: 'asc' },
      take: 100,
    });
    const jobs = await this.prisma.job.findMany({
      where: { id: { in: [...new Set(rows.map((r) => r.job_id))] } },
      select: {
        id: true,
        title: true,
        company: true,
        org_domain: true,
        company_url: true,
        org_logo: true,
        raw: true,
        url: true,
        apply_url: true,
        country_codes: true,
        salary_currency: true,
      },
    });
    // Which batch (and search) each job came from, so old and new runs are never mixed up on screen.
    const batches: any[] =
      (await this.prisma.applyBatch.findMany?.({
        where: { id: { in: [...new Set(rows.map((r) => r.batch_id))] } },
        select: { id: true, created_at: true, label: true, hold: true },
      })) ?? [];
    const held = await holds(this.prisma, p.jobSeekerId, rows, batches);
    return rows.map((r) => {
      const j = jobs.find((x) => x.id === r.job_id);
      const bt = batches.find((x) => x.id === r.batch_id);
      return {
        ...dto(r),
        // Not its turn yet: its CV is being made, or the seeker wants to see it first. Claiming it is refused.
        held: held.get(r.id) ?? null,
        // The seeker answered on the web: the panel carries the run on with these.
        web_answer: webAnswer(r),
        // Its questions answered on the web so far, one at a time: the panel does not ask them again.
        given: wOf(r)?.given ?? null,
        // Back in the queue while it waits for the seeker (Needs you on Plato): no browser starts it until they answer.
        waits: r.state === 'PENDING' && !!wOf(r)?.looped && !webAnswer(r),
        // false = another linked browser is working on it right now (holds a live lease): never take
        // it over from here. No lease (VERIFY, or the sweep released it) = any linked browser may settle it.
        mine:
          !r.device_id ||
          r.device_id === p.deviceId ||
          !r.lease_expires_at ||
          r.lease_expires_at < now(),
        batch: bt
          ? { label: bt.label ?? null, created_at: bt.created_at }
          : null,
        job: j
          ? {
              title: j.title,
              company: jobCompany(j),
              ...companyTile(j),
              url: j.url,
              apply_url: j.apply_url,
              where: whereOf(j),
            }
          : null,
      };
    });
  }

  /**
   * Where Plato stopped and asked the seeker, kept on the item (newest 20) without changing its
   * state: the run carries on when the seeker answers. Read back by stopReport().
   */
  async recordStop(
    p: ExtensionPrincipal,
    itemId: string,
    stop: {
      reason: string;
      message: string;
      code?: string;
      detail?: string;
      states?: string[];
    },
  ) {
    const item = await this.item(p, itemId);
    const prev = (item.detail ?? {}) as Detail & { stops?: unknown[] };
    const stops = [
      ...(prev.stops ?? []),
      { at: new Date().toISOString(), ...stop },
    ].slice(-20);
    await this.prisma.applyBatchItem.update({
      where: { id: item.id },
      data: { detail: { ...prev, stops } as object },
    });
    // The questions themselves (v3-session.service.ts) say more than the panel's one line: never written over.
    if (!wOf(item))
      await this.setWaiting(item.id, {
        kind: /captcha|human/i.test(stop.reason) ? 'captcha' : 'stop',
        text: stop.message || 'One step on the site needs you.',
      });
  }

  /** What the run is asking the seeker now; null = it carried on. */
  async setWaiting(itemId: string, w: Omit<Waiting, 'at'> | null) {
    // A start (panel reloaded, job claimed again) does not drop answers given on the web that no run has used:
    // the panel hands them to the run and says so (usedWebAnswer).
    if (
      !w &&
      unused(
        (await this.prisma.applyBatchItem
          .findUnique({ where: { id: itemId }, select: { web_answer: true } })
          .catch(() => null)) ?? {},
      )
    )
      return;
    await this.prisma.applyBatchItem
      .update({
        where: { id: itemId },
        data: w
          ? { waiting: { ...w, at: new Date().toISOString() } as object }
          : { waiting: null, web_answer: null },
      })
      .catch((e: Error) =>
        this.logger.warn(`item ${itemId}: waiting not saved (${e.message})`),
      );
  }

  // ---- web (cookie): the round on screen ---------------------------------

  /** "Let me check the rest" / "Keep sending": jobs not started yet wait for the OK on their CV, or stop waiting. */
  async setHold(jobSeekerId: string, hold: boolean) {
    const { batches } = await currentRound(this.prisma, jobSeekerId);
    await this.prisma.applyBatch.updateMany({
      where: { id: { in: batches.map((b) => b.id) } },
      data: { hold },
    });
    this.changed(jobSeekerId);
    return { hold };
  }

  /** "Use my original resume" for one job that has not started (or back to the tailored one). */
  async chooseResume(
    jobSeekerId: string,
    itemId: string,
    choice: 'profile' | 'tailored',
  ) {
    const r = OBJECT_ID.test(itemId)
      ? await this.prisma.applyBatchItem.updateMany({
          where: { id: itemId, job_seeker_id: jobSeekerId, state: 'PENDING' },
          data: { resume_choice: choice },
        })
      : { count: 0 };
    if (r.count !== 1)
      throw new ConflictException('This application already started');
    this.changed(jobSeekerId, itemId);
    return { resume_choice: choice };
  }

  /** The seeker's answers given on the web, for the browser that holds the job to carry on with. */
  async answerFromWeb(
    jobSeekerId: string,
    itemId: string,
    given: { id: string; value: string }[],
  ) {
    const item = OBJECT_ID.test(itemId)
      ? await this.prisma.applyBatchItem.findFirst({
          where: { id: itemId, job_seeker_id: jobSeekerId },
        })
      : null;
    if (!item) throw new NotFoundException('Item not found');
    const w = wOf(item);
    if (w?.kind !== 'ask' || (TERMINAL as string[]).includes(item.state))
      throw new ConflictException(
        'This application is not waiting for answers',
      );
    const answers = (w.questions ?? []).flatMap((q) => {
      const value = given.find((g) => g.id === q.id)?.value.trim();
      return value ? [{ id: q.id, label: q.label, value }] : [];
    });
    const missing = (w.questions ?? []).filter(
      (q) => q.required !== false && !answers.some((a) => a.id === q.id),
    );
    if (missing.length || !answers.length)
      throw new BadRequestException(
        `Still unanswered: ${missing.map((q) => q.label).join('; ')}`,
      );
    // the free checks, then one AI check for this form's answers (as answerGroups)
    const qOf = (id: string) => w.questions!.find((q) => q.id === id)!;
    const bad = answers.flatMap((a) => {
      const c = checkLocal(qOf(a.id), a.value);
      return c.ok ? ((a.value = c.value), []) : [`“${a.label}”: ${c.error}`];
    });
    if (bad.length) throw new BadRequestException(bad.join(' '));
    const rounds = (id: string) => w.checks?.[id]?.rounds ?? 0;
    const job = await this.prisma.job.findUnique({
      where: { id: item.job_id },
      select: { title: true, company: true, org_domain: true, raw: true },
    });
    const list: CheckItem[] = answers
      .filter((a) => rounds(a.id) < 2)
      .map((a) => {
        const q = qOf(a.id);
        return {
          id: a.id,
          question: q.label,
          why: q.why,
          place: q.place,
          type: q.type,
          options: q.options,
          input: q.input,
          min: q.min,
          max: q.max,
          maxLength: q.maxLength,
          job: job ? `${job.title} at ${jobCompany(job)}` : undefined,
          answer: a.value,
        };
      });
    const verdicts =
      list.length && this.checker
        ? await this.checker.check(list, { jobSeekerId })
        : new Map<string, Verdict>();
    const checks = { ...(w.checks ?? {}) };
    const wrong: string[] = [];
    for (const a of answers) {
      const v = verdicts.get(a.id);
      if (v?.verdict === 'wrong') {
        checks[a.id] = {
          rounds: rounds(a.id) + 1,
          answer: a.value,
          reason: v.reason,
          ...(v.suggestion && { suggestion: v.suggestion }),
        };
        wrong.push(
          `“${a.label}”: ${v.reason}${v.suggestion ? ` Suggestion: ${v.suggestion}` : ''}`,
        );
        continue;
      }
      if (v?.verdict === 'fixed') {
        const c = checkLocal(qOf(a.id), v.value);
        if (c.ok) a.value = c.value;
      }
      delete checks[a.id];
    }
    if (wrong.length) {
      await this.prisma.applyBatchItem.update({
        where: { id: item.id },
        data: { waiting: { ...w, checks } },
      });
      this.changed(jobSeekerId, item.id, item.state);
      throw new BadRequestException(
        `Your answer didn't fit. ${wrong.join(' ')}`,
      );
    }
    await this.prisma.applyBatchItem.update({
      where: { id: item.id },
      data: {
        web_answer: { answers, at: new Date().toISOString() },
        ...(w.checks && { waiting: { ...w, checks } }),
      },
    });
    // answered: the pictures of those fields are not needed any more
    await this.shots?.drop(
      jobSeekerId,
      (w.questions ?? [])
        .filter((q) => answers.some((a) => a.id === q.id))
        .map((q) => q.shot),
    );
    this.changed(jobSeekerId, item.id, item.state);
    return answers;
  }

  /**
   * "Try again", "I did it, continue" or "Send it" on the web, for a job that stopped for anything but a question or
   * VERIFY: the browser that holds it goes on. `submit` only for a form the seeker checked (kind review).
   */
  async continueFromWeb(jobSeekerId: string, itemId: string, submit = false) {
    const item = OBJECT_ID.test(itemId)
      ? await this.prisma.applyBatchItem.findFirst({
          where: { id: itemId, job_seeker_id: jobSeekerId },
        })
      : null;
    if (!item) throw new NotFoundException('Item not found');
    const w = (TERMINAL as string[]).includes(item.state)
      ? null
      : waitingOf(item);
    if (
      !w ||
      ['ask', 'verify'].includes(w.kind) ||
      submit !== (w.kind === 'review')
    )
      throw new ConflictException('This application is not waiting for that');
    const answer: WebAnswer = {
      answers: [],
      go: true,
      ...(submit && { submit }),
      at: new Date().toISOString(),
    };
    await this.prisma.applyBatchItem.update({
      where: { id: item.id },
      data: { web_answer: answer as object },
    });
    this.changed(jobSeekerId, item.id, item.state);
    return { saved: true };
  }

  // ---- the finished batch: its questions grouped, answered once for every form that asked ----

  /**
   * The extension's batch looped every job (owner, 23 Dec: nothing is asked before that): the jobs waiting for the
   * seeker may now be asked on the platform. A job stopped before it wrote what it waits for gets its last words.
   */
  async markLooped(p: ExtensionPrincipal, itemIds: string[]) {
    const items = await this.prisma.applyBatchItem.findMany({
      where: {
        id: { in: itemIds.filter((id) => OBJECT_ID.test(id)) },
        job_seeker_id: p.jobSeekerId,
        state: { notIn: TERMINAL },
      },
    });
    let n = 0;
    for (const i of items) {
      // the panel says it waits: one that never wrote why gets its last stop's words, never an empty card
      const w = waitingOf(i) ?? stopped(i);
      if (w.kind === 'verify' || w.looped) continue;
      await this.prisma.applyBatchItem.update({
        where: { id: i.id },
        data: { waiting: { ...w, looped: true } },
      });
      n++;
    }
    if (n) {
      this.changed(p.jobSeekerId);
      await this.tellWaiting(p.jobSeekerId, n);
    }
    return { looped: n };
  }

  /** The batch is through and some jobs need the seeker, who has often left by now: once, in the bell and by email. */
  private async tellWaiting(jobSeekerId: string, n: number) {
    if (!this.notices) return;
    const { items } = await currentRound(this.prisma, jobSeekerId);
    const sent = items.filter((i) => i.state.startsWith('SUBMITTED')).length;
    const title =
      n === 1 ? '1 application needs you' : `${n} applications need you`;
    const done = sent ? `Plato sent ${sent}. ` : '';
    await this.notices.tell(jobSeekerId, {
      key: `waiting:${Date.now()}`,
      kind: 'application',
      status: 'NEEDS_YOU',
      tone: 'warning',
      title,
      body: `${done}Do your part and Plato carries on with ${n === 1 ? 'it' : 'them'}.`,
      href: '/applications?tab=needs',
      mail: {
        subject: title,
        lines: [
          `${done}${n === 1 ? 'One job is' : `${n} jobs are`} waiting for something only you can answer or do.`,
          'It usually takes a minute or two, and Plato carries on from there.',
        ],
        button: 'See what Plato needs',
        href: '/applications?tab=needs',
      },
    });
  }

  /** The round's open items that wait for the seeker, once the extension said its batch looped them. */
  private async looped(jobSeekerId: string) {
    const { items } = await currentRound(this.prisma, jobSeekerId);
    const open = items.filter((i) => !(TERMINAL as string[]).includes(i.state));
    const waiting = open.filter((i) => wOf(i)?.looped && !webAnswer(i));
    return { items, waiting };
  }

  /**
   * Applications: "Your batch finished: 7 sent, 3 waiting": the questions of the round, once each (paged), and
   * the jobs that need the seeker on the job site itself (an account, a sign-in, a human check).
   */
  /**
   * `item`: only the questions that job's form asked (Applications, one job at a time); the answer still goes by key to
   * every form that asked it. `jobs`: every job with questions left, and how many, to pick one from.
   */
  async roundQuestions(
    jobSeekerId: string,
    skip: number,
    take: number,
    item?: string,
  ) {
    const { items, waiting } = await this.looped(jobSeekerId);
    const where = await this.wheres(waiting);
    const all = groupQuestions(waiting, (i) => where.get(i.job_id) ?? null);
    const groups = item
      ? all.filter((g) => g.asked.some((a) => a.item.id === item))
      : all;
    const asking = waiting.filter((i) =>
      all.some((g) => g.asked.some((a) => a.item.id === i.id)),
    );
    const site = waiting.filter((i) => wOf(i)!.kind !== 'ask');
    const page = groups.slice(skip, skip + take);
    const shown = [
      ...new Set([
        ...page.flatMap((g) => g.asked.map((a) => a.item.job_id)),
        ...asking.map((i) => i.job_id),
        ...site.slice(0, take).map((i) => i.job_id),
      ]),
    ];
    const jobs = shown.length
      ? await this.prisma.job.findMany({
          where: { id: { in: shown } },
          select: {
            id: true,
            title: true,
            company: true,
            org_domain: true,
            org_logo: true,
            company_url: true,
            raw: true,
            url: true,
            apply_url: true,
          },
        })
      : [];
    const job = (i: { id: string; job_id: string }) => {
      const j = jobs.find((x) => x.id === i.job_id);
      const mark = j ? companyMark(j) : null;
      return {
        item_id: i.id,
        title: j?.title ?? 'Job',
        company: j ? jobCompany(j) : '',
        logo: mark?.logo ?? null,
        domain: mark?.domain ?? null,
        url: j?.url ?? j?.apply_url ?? null,
      };
    };
    return {
      finished: waiting.length > 0,
      counts: {
        total: items.length,
        sent: items.filter((i) => i.state.startsWith('SUBMITTED')).length,
        waiting: waiting.length,
      },
      questions: {
        items: page.map((g) => {
          const q: Partial<typeof g.question> = { ...g.question };
          delete q.id; // one form's id; the answer goes by key to every form
          // the last answer did not fit (the AI check): why, and what to write instead; `last` = past the 2 rounds,
          // the next answer that passes the free checks is taken as typed
          const c = wOf(g.asked[0].item)?.checks?.[g.asked[0].id];
          return {
            key: g.key,
            ...q,
            ...(c?.reason && {
              alert: {
                reason: c.reason,
                suggestion: c.suggestion,
                answer: c.answer,
                last: c.rounds >= 2,
              },
            }),
            asked_by: g.asked.map((a) => job(a.item)),
          };
        }),
        total: groups.length,
      },
      jobs: asking.map((i) => ({
        ...job(i),
        questions: all.filter((g) => g.asked.some((a) => a.item.id === i.id))
          .length,
      })),
      site: {
        items: site.slice(0, take).map((i) => ({
          ...job(i),
          kind: wOf(i)!.kind,
          text: plainNeed(wOf(i)!, stopOf(i.detail, wOf(i))).text,
        })),
        total: site.length,
      },
    };
  }

  /**
   * One answer to a question of the round, for every form that asked it. A form with all its answers carries on:
   * on the web its answers go to the browser (web_answer); from the panel (`carry` false) the panel goes on itself.
   */
  async answerGroup(
    jobSeekerId: string,
    key: string,
    value: string,
    carry: boolean,
  ) {
    const { items } = await currentRound(this.prisma, jobSeekerId);
    const where = await this.wheres(items);
    const at = new Date().toISOString();
    let label = '';
    let solo = false;
    const done: string[] = [];
    const answered: (string | undefined)[] = [];
    for (const i of items) {
      const w = wOf(i);
      if (
        (TERMINAL as string[]).includes(i.state) ||
        w?.kind !== 'ask' ||
        webAnswer(i)
      )
        continue;
      const r = give(w, key, value.trim(), where.get(i.job_id), i.id);
      if (!r) continue;
      answered.push(r.shot);
      if (!label) solo = r.solo;
      label ||= r.label; // remembered under the first form's words
      await this.prisma.applyBatchItem.update({
        where: { id: i.id },
        data: {
          waiting: { ...w, given: r.given },
          ...(r.answers && carry && { web_answer: { answers: r.answers, at } }),
        },
      });
      if (r.answers) done.push(i.id);
    }
    if (!label)
      throw new NotFoundException('No form is waiting for this answer');
    await this.shots?.drop(jobSeekerId, answered);
    this.changed(jobSeekerId);
    return { label, done, ...(solo && { solo }) };
  }

  /**
   * Every answer of the finished batch at once (owner 26 Dec): the free checks first (a bad one stops the whole submit,
   * no model call, nothing saved), then ONE AI check for all of them (answer-check.service.ts). A passed or fixed
   * answer goes to its forms (the fixed value, per form); a wrong one stays asked with the reason and a suggestion.
   * After 2 AI rounds on a question, an answer that passes the free checks is taken as typed.
   */
  async answerGroups(
    jobSeekerId: string,
    answers: { key: string; value: string }[],
    carry: boolean,
  ) {
    const { items } = await currentRound(this.prisma, jobSeekerId);
    const where = await this.wheres(items);
    const open = items.filter(
      (i) =>
        !(TERMINAL as string[]).includes(i.state) &&
        wOf(i)?.kind === 'ask' &&
        !webAnswer(i),
    );
    type Q = NonNullable<Waiting['questions']>[number];
    const hits = answers.map((a) => ({
      ...a,
      at: open.flatMap((i) => {
        const q = wOf(i)!.questions?.find(
          (x) => questionKey(x, where.get(i.job_id), i.id) === a.key,
        );
        return q ? [{ item: i, q }] : [];
      }),
    }));
    // the free checks: the same rules the question card ran
    const bad = hits.flatMap((h) => {
      const q = h.at[0]?.q;
      if (!q)
        return [
          { key: h.key, error: 'No form is waiting for this answer any more.' },
        ];
      const c = checkLocal(q, h.value);
      return c.ok ? [] : [{ key: h.key, error: c.error }];
    });
    if (bad.length) return { checked: false as const, invalid: bad };

    const jobs = await this.prisma.job.findMany({
      where: { id: { in: [...new Set(open.map((i) => i.job_id))] } },
      select: {
        id: true,
        title: true,
        company: true,
        org_domain: true,
        raw: true,
      },
    });
    const jobOf = (jobId: string) => {
      const j = jobs.find((x) => x.id === jobId);
      return j
        ? `${j.title}${jobCompany(j) ? ` at ${jobCompany(j)}` : ''}`
        : undefined;
    };
    const typed = (h: (typeof hits)[number], q: Q) => {
      const c = checkLocal(q, h.value);
      return c.ok ? c.value : h.value.trim();
    };
    const rounds = (i: (typeof open)[number], q: Q) =>
      wOf(i)!.checks?.[q.id]?.rounds ?? 0;
    const list: CheckItem[] = hits.flatMap((h) =>
      h.at
        .filter(({ item, q }) => rounds(item, q) < 2) // past 2 rounds: taken as typed
        .map(({ item, q }) => ({
          id: `${item.id}:${q.id}`,
          question: q.label,
          why: q.why,
          place: q.place,
          type: q.type,
          options: q.options,
          input: q.input,
          min: q.min,
          max: q.max,
          maxLength: q.maxLength,
          job: jobOf(item.job_id),
          answer: typed(h, q),
        })),
    );
    const verdicts: Map<string, Verdict> =
      list.length && this.checker
        ? await this.checker.check(list, { jobSeekerId })
        : new Map();

    // what each form ends up with, written once per form
    const state = new Map<string, Waiting>();
    const now = new Date().toISOString();
    const results: {
      key: string;
      verdict: 'ok' | 'fixed' | 'wrong';
      label: string;
      value: string;
      solo: boolean;
      fixed: { item_id: string; job?: string; value: string }[];
      reason?: string;
      suggestion?: string;
      done: string[];
    }[] = [];
    const dropped: (string | undefined)[] = [];
    for (const h of hits) {
      const r: (typeof results)[number] = {
        key: h.key,
        verdict: 'ok',
        label: h.at[0].q.label,
        value: h.value.trim(),
        solo: !!h.at[0].q.solo,
        fixed: [],
        done: [],
      };
      for (const { item, q } of h.at) {
        const w = state.get(item.id) ?? { ...wOf(item)! };
        const asTyped = typed(h, q);
        const v = verdicts.get(`${item.id}:${q.id}`) ?? {
          verdict: 'ok' as const,
        };
        const checks = { ...(w.checks ?? {}) };
        if (v.verdict === 'wrong') {
          checks[q.id] = {
            rounds: rounds(item, q) + 1,
            answer: asTyped,
            reason: v.reason,
            ...(v.suggestion && { suggestion: v.suggestion }),
          };
          state.set(item.id, { ...w, checks });
          if (r.verdict !== 'fixed')
            Object.assign(r, {
              verdict: 'wrong',
              reason: v.reason,
              suggestion: v.suggestion,
            });
          continue;
        }
        // a fixed value must still fit the field; else the seeker's own (it passed the free checks)
        const fixed =
          v.verdict === 'fixed' && checkLocal(q, v.value).ok
            ? checkLocal(q, v.value)
            : null;
        const value = fixed?.ok ? fixed.value : asTyped;
        if (fixed?.ok && value !== asTyped) {
          r.fixed.push({ item_id: item.id, job: jobOf(item.job_id), value });
          if (r.verdict === 'ok') r.verdict = 'fixed';
        }
        delete checks[q.id];
        const g = give(w, h.key, value, where.get(item.job_id), item.id)!;
        const next: Waiting & { web?: object } = {
          ...w,
          given: g.given,
          checks,
        };
        if (g.answers && carry) next.web = { answers: g.answers, at: now };
        if (g.answers) r.done.push(item.id);
        dropped.push(g.shot);
        state.set(item.id, next);
      }
      results.push(r);
    }
    for (const [id, w] of state) {
      const { web, ...waiting } = w as Waiting & { web?: object };
      await this.prisma.applyBatchItem.update({
        where: { id },
        data: { waiting, ...(web && { web_answer: web }) },
      });
    }
    await this.shots?.drop(jobSeekerId, dropped);
    this.changed(jobSeekerId);
    return { checked: true as const, results };
  }

  /**
   * "Skip these jobs" on the web: cancelled here, on the server, so no browser can claim, arm or send them (the
   * panel that holds one loses its lease and closes the tab). One already armed for Submit cannot be taken back
   * from here: the browser that holds it lets it go (web_answer.skip).
   */
  async skipGroup(jobSeekerId: string, key: string) {
    const { waiting } = await this.looped(jobSeekerId);
    const where = await this.wheres(waiting);
    const hits = waiting.filter((i) =>
      wOf(i)!.questions?.some(
        (q) => questionKey(q, where.get(i.job_id), i.id) === key,
      ),
    );
    if (!hits.length)
      throw new NotFoundException('No form is waiting for this answer');
    const at = new Date().toISOString();
    for (const i of hits)
      await this.release(jobSeekerId, i.id).catch(() =>
        this.prisma.applyBatchItem.update({
          where: { id: i.id },
          data: { web_answer: { answers: [], skip: true, at } },
        }),
      );
    this.changed(jobSeekerId);
    return { skipped: hits.length };
  }

  /** The panel handed the web's answers to the run: they are used, and what they answered is no longer asked. */
  async usedWebAnswer(p: ExtensionPrincipal, itemId: string, at: string) {
    const item = await this.item(p, itemId);
    const wa = webAnswer(item);
    if (wa?.at !== at) return { used: false };
    const w = wOf(item);
    await this.prisma.applyBatchItem.update({
      where: { id: item.id },
      data: {
        web_answer: null,
        // a question the run asked after these answers stays asked
        ...(!(w?.at && w.at > at) && { waiting: null }),
      },
    });
    this.changed(p.jobSeekerId, item.id, item.state);
    return { used: true };
  }

  async itemState(p: ExtensionPrincipal, itemId: string) {
    return { state: (await this.item(p, itemId)).state };
  }

  /** Where each job is and what it pays in, for the questions whose answer depends on it. */
  private async wheres(items: { job_id: string }[]) {
    const jobs = items.length
      ? await this.prisma.job.findMany({
          where: { id: { in: [...new Set(items.map((i) => i.job_id))] } },
          select: { id: true, country_codes: true, salary_currency: true },
        })
      : [];
    return new Map(jobs.map((j) => [j.id, whereOf(j)]));
  }

  /** "Was it sent?", answered on the web for an application the site never confirmed. */
  async settleFromWeb(jobSeekerId: string, itemId: string, sent: boolean) {
    const p: ExtensionPrincipal = { jobSeekerId, deviceId: 'web', scopes: [] };
    const item = await this.item(p, itemId);
    if (item.state !== 'VERIFY' || !item.attempt_id)
      throw new ConflictException('This application is not waiting for that');
    return this.transition(p, itemId, {
      attempt_id: item.attempt_id,
      seq: item.seq + 1,
      to: sent ? 'SUBMITTED_ATTESTED' : 'FAILED',
      detail: sent
        ? {}
        : {
            failure_kind: 'not_submitted',
            message: 'You checked the site: it was not sent.',
          },
    });
  }

  /**
   * The site says this application was already sent: did Plato send one before? The same posting, or the same role
   * at the same company found on another board. Only applications Plato knows were sent count.
   */
  async priorApplication(p: ExtensionPrincipal, itemId: string) {
    const item = await this.item(p, itemId);
    const job = await this.prisma.job.findUnique({
      where: { id: item.job_id },
      select: { company: true, title: true },
    });
    const sent = await this.prisma.jobApplication.findMany({
      where: { job_seeker_id: p.jobSeekerId, status: 'SUBMITTED' },
      select: {
        job_id: true,
        submitted_at: true,
        updated_at: true,
        job: { select: { company: true, title: true } },
      },
      orderBy: { updated_at: 'desc' },
      take: 500,
    });
    const key = job ? roleKey(job.company, job.title) : null;
    const hit =
      sent.find((a) => a.job_id === item.job_id) ??
      (key
        ? sent.find((a) => roleKey(a.job.company, a.job.title) === key)
        : undefined);
    return hit
      ? {
          applied: true,
          at: (hit.submitted_at ?? hit.updated_at).toISOString(),
          same_posting: hit.job_id === item.job_id,
        }
      : { applied: false };
  }

  /** Every stop for this seeker, grouped by site and reason, most frequent first. */
  async stopReport(jobSeekerId: string) {
    const items = await this.prisma.applyBatchItem.findMany({
      where: { job_seeker_id: jobSeekerId },
      select: { id: true, provider: true, detail: true, job_id: true },
      orderBy: { updated_at: 'desc' },
      take: 500,
    });
    const groups = new Map<
      string,
      {
        site: string;
        reason: string;
        count: number;
        examples: {
          item_id: string;
          job_id: string;
          message: string;
          at: string;
        }[];
      }
    >();
    for (const i of items)
      for (const st of (
        i.detail as {
          stops?: { at: string; reason: string; message: string }[];
        } | null
      )?.stops ?? []) {
        const site = i.provider ?? 'unknown';
        const key = `${site}|${st.reason}`;
        const g = groups.get(key) ?? {
          site,
          reason: st.reason,
          count: 0,
          examples: [],
        };
        g.count++;
        if (g.examples.length < 5)
          g.examples.push({
            item_id: i.id,
            job_id: i.job_id,
            message: st.message,
            at: st.at,
          });
        groups.set(key, g);
      }
    return [...groups.values()].sort((a, b) => b.count - a.count);
  }

  private async item(p: ExtensionPrincipal, id: string) {
    if (!OBJECT_ID.test(id)) throw new NotFoundException('Item not found');
    const row = await this.prisma.applyBatchItem.findFirst({
      where: { id, job_seeker_id: p.jobSeekerId },
    });
    if (!row) throw new NotFoundException('Item not found');
    return row;
  }

  /**
   * One winner per item and per job:
   *  1. atomically claim the item (PENDING -> CLAIMED, new attempt, lease);
   *  2. take the duplicate lock: the job's JobApplication row becomes
   *     EXTENSION_ACTIVE. If someone else holds the job, undo step 1.
   */
  async claim(p: ExtensionPrincipal, itemId: string) {
    await this.recover(p.jobSeekerId);
    const item = await this.item(p, itemId);
    if (item.state !== 'PENDING')
      throw new ConflictException(`Item is ${item.state}`);
    if (!item.provider || this.policy(item.provider) !== 'FILL_ONLY')
      throw new ForbiddenException('This provider is blocked');
    // A round on hold, or a CV still being made: the server says no too, whatever the browser's build knows.
    const batch = await this.prisma.applyBatch.findFirst({
      where: { id: item.batch_id },
    });
    const held = batch
      ? (await holds(this.prisma, p.jobSeekerId, [item], [batch])).get(item.id)
      : undefined;
    if (held)
      throw new ConflictException(
        held === 'review'
          ? 'Waiting for the OK on its CV'
          : 'Its CV is still being made',
      );

    const app = await this.prisma.jobApplication.findUnique({
      where: {
        job_seeker_id_job_id: {
          job_seeker_id: p.jobSeekerId,
          job_id: item.job_id,
        },
      },
      select: { id: true, status: true, engine: true },
    });
    if (app && !retryable(item.reapply).includes(app.status))
      throw new ConflictException('This job already has an application');

    // Written with the claim, so a crash right after still knows how to undo.
    const lock = {
      created: !app,
      prior_status: app?.status ?? null,
      prior_engine: app?.engine ?? null,
    };
    const attempt_id = randomUUID();
    const claimed = await this.prisma.applyBatchItem.updateMany({
      where: { id: item.id, state: 'PENDING' },
      data: {
        state: 'CLAIMED',
        attempt_id,
        seq: 0,
        device_id: p.deviceId,
        lease_expires_at: inMs(LEASE_MS),
        detail: { lock },
        // what an earlier try stopped for; answers given on the web that no run used yet stay for the next one
        ...(!unused(item) && {
          waiting: null,
          web_answer: null,
        }),
      },
    });
    if (claimed.count !== 1)
      throw new ConflictException('Item was just claimed');

    if (!(await this.takeLock(p.jobSeekerId, item.job_id, app))) {
      await this.prisma.applyBatchItem.updateMany({
        where: { id: item.id, attempt_id },
        data: {
          state: 'SKIPPED',
          lease_expires_at: null,
          detail: { reason: 'duplicate' },
        },
      });
      this.changed(p.jobSeekerId, item.id, 'SKIPPED');
      throw new ConflictException('This job already has an application');
    }
    // The open Applications page moves the row to "In your browser" now, not on its next poll.
    await this.announce(item, 'CLAIMED', {});
    return dto(await this.item(p, itemId));
  }

  private async takeLock(
    jobSeekerId: string,
    jobId: string,
    app: { id: string; status: string } | null,
  ) {
    if (!app) {
      try {
        await this.prisma.jobApplication.create({
          data: {
            job_seeker_id: jobSeekerId,
            job_id: jobId,
            status: 'EXTENSION_ACTIVE',
            engine: 'EXTENSION',
            verify_attempt: null,
          },
        });
        return true;
      } catch (e: any) {
        if (e?.code === 'P2002') return false; // someone else created it first
        throw e;
      }
    }
    const r = await this.prisma.jobApplication.updateMany({
      where: { id: app.id, status: app.status as any },
      data: {
        status: 'EXTENSION_ACTIVE',
        engine: 'EXTENSION',
        failure_kind: null,
        error: null,
        next_attempt_at: null,
        needs_input: null,
        verify_attempt: null,
      },
    });
    return r.count === 1;
  }

  async heartbeat(p: ExtensionPrincipal, itemId: string, attemptId: string) {
    await hitOrThrow(`hb:${itemId}`, 6, 60_000); // TooManyRequests: the controller adds Retry-After
    const item = await this.item(p, itemId);
    const r = await this.prisma.applyBatchItem.updateMany({
      where: {
        id: item.id,
        attempt_id: attemptId,
        device_id: p.deviceId,
        state: { in: [...PRE_ARMED, 'AWAITING_SUBMIT'] },
      },
      data: { lease_expires_at: inMs(LEASE_MS) },
    });
    if (r.count !== 1) throw new ConflictException('Not the active attempt');
    return { ok: true, lease_ms: LEASE_MS };
  }

  /** Idempotent by (attempt_id, seq). Replays return the stored result. */
  async transition(p: ExtensionPrincipal, itemId: string, t: TransitionInput) {
    await this.recover(p.jobSeekerId);
    const item = await this.item(p, itemId);
    const state = item.state;
    if (item.attempt_id !== t.attempt_id)
      throw new ConflictException('Stale attempt');

    // Replay of the transition we already applied: same answer, and make sure
    // the application row caught up (a crash may have skipped it).
    const last = (item.detail as Detail | null)?.last;
    if (t.seq <= item.seq) {
      if (t.seq === item.seq && last?.to === t.to && state === t.to) {
        await this.mirror(item, t.to, t.to);
        return dto(item);
      }
      throw new ConflictException('Out of order');
    }
    if (t.seq !== item.seq + 1) throw new ConflictException('Out of order');
    if (!canMove(state, t.to))
      throw new ConflictException(`Cannot move ${state} -> ${t.to}`);
    // Pre-armed work belongs to the claiming device; once armed, any paired
    // device of the seeker may settle it (the panel may be a new window).
    if (PRE_ARMED.includes(state) && item.device_id !== p.deviceId)
      throw new ConflictException('Claimed by another device');
    const d = t.detail ?? {};
    if (t.to === 'SUBMITTED_CONFIRMED' && !d.marker)
      throw new BadRequestException(
        'Machine confirmation needs the evidence it saw (marker)',
      );
    if (t.to === 'VERIFY' && !d.reason)
      throw new BadRequestException('VERIFY needs a reason');
    // Never armed over a placeholder (owner 2026-12-23): the v3 session's own record of form fields that still hold one.
    // Fails closed: a v3 item (it has a review) with neither a live session nor a saved one is not armed.
    if (t.to === 'AWAITING_SUBMIT') {
      const open =
        this.v3Lock?.(item.id) ??
        (
          await this.prisma.applySession.findUnique({
            where: { item_id: item.id },
            select: { placeholders: true },
          })
        )?.placeholders ??
        ((item.detail as { review?: unknown } | null)?.review
          ? ['(no saved session)']
          : []);
      if (open.length)
        throw new ConflictException(
          `placeholder_on_form: ${open.slice(0, 5).join(', ')}`,
        );
    }

    const prev = (item.detail ?? {}) as Detail;
    // Back from VERIFY to Submit: only "Check the page" finding the form still filled and unsent, and only once,
    // so an application that may have gone can never be sent over and over.
    const recheck = state === 'VERIFY' && t.to === 'AWAITING_SUBMIT';
    if (recheck && d.reason !== 'recheck_page')
      throw new BadRequestException(
        'Only Check the page may take it back to Submit',
      );
    if (
      state === 'AWAITING_SUBMIT' &&
      t.to === 'CANCELLED' &&
      d.reason !== 'stopped_before_submit'
    )
      throw new BadRequestException(
        'Armed: only Stop before Submit was pressed may cancel it',
      );
    if (recheck && prev.rechecked)
      throw new ConflictException('Already checked once: settle it by hand');
    const at = new Date().toISOString();
    const next: Detail = {
      ...prev,
      last: { seq: t.seq, to: t.to, at, ...d },
      history: withHistory(prev, {
        at,
        from: state,
        to: t.to,
        ...(d.message && { message: d.message }),
        ...(d.reason && { reason: d.reason }),
        ...(d.marker && { marker: d.marker }),
        ...(d.failure_kind && { failure_kind: d.failure_kind }),
      }),
      ...(t.to === 'AWAITING_SUBMIT' && {
        armed: true,
        armed_at: new Date().toISOString(),
      }),
      ...(recheck && { rechecked: true }),
    };
    const done = (TERMINAL as string[]).includes(t.to);
    const r = await this.prisma.applyBatchItem.updateMany({
      where: {
        id: item.id,
        attempt_id: t.attempt_id,
        state: state as any,
        seq: item.seq,
      },
      data: {
        state: t.to as any,
        seq: t.seq,
        detail: next,
        lease_expires_at: done || t.to === 'VERIFY' ? null : inMs(LEASE_MS),
        // Back at work on the form: nothing is asked any more.
        ...((t.to === 'PREPARING' || t.to === 'FILLING') && {
          waiting: null,
        }),
        // 'web' (settleFromWeb) is not a linked browser: the row keeps the one that worked on it.
        ...(item.device_id !== p.deviceId &&
          p.deviceId !== 'web' &&
          !PRE_ARMED.includes(state) && { device_id: p.deviceId }),
      },
    });
    if (r.count !== 1) throw new ConflictException('Item changed; reload it');
    if (SESSION_OVER.includes(t.to)) await this.dropSession(item.id); // the v3 conversation is not needed any more
    const updated = await this.item(p, itemId);
    await this.mirror(updated, t.to, state);
    // One seeker's browser found the posting closed: closed for everyone, but only on the page's own words, never on a
    // bare "closed". Listed again by a source, it opens again.
    if (
      t.to === 'SKIPPED' &&
      d.reason === 'closed' &&
      saysClosed(d.message ?? '')
    )
      await this.prisma.job.update({
        where: { id: item.job_id },
        data: { expired_at: new Date(), checked_at: new Date() },
      });
    return dto(updated);
  }

  /** Candidate data only while this device holds a live attempt. */
  async assertWorking(p: ExtensionPrincipal, itemId: string) {
    const item = await this.item(p, itemId);
    const st = item.state;
    if (
      !(PRE_ARMED.includes(st) || st === 'AWAITING_SUBMIT') ||
      item.device_id !== p.deviceId
    )
      throw new ConflictException('Not the active attempt');
    return item;
  }

  /** The latest review before Submit (v3 SUBMIT_READY), kept on the item; copied to the application on a confirmed submit. */
  async saveReview(itemId: string, review: StoredReview) {
    const item = await this.prisma.applyBatchItem.findUnique({
      where: { id: itemId },
      select: { detail: true },
    });
    await this.prisma.applyBatchItem.update({
      where: { id: itemId },
      data: { detail: { ...det(item?.detail), review } as object },
    });
  }

  // ---- web (cookie): release before anything could have been sent --------

  async release(jobSeekerId: string, itemId: string) {
    if (!OBJECT_ID.test(itemId)) throw new NotFoundException('Item not found');
    const item = await this.prisma.applyBatchItem.findFirst({
      where: { id: itemId, job_seeker_id: jobSeekerId },
    });
    if (!item) throw new NotFoundException('Item not found');
    const st = item.state;
    if (st === 'PENDING' || PRE_ARMED.includes(st)) {
      const r = await this.prisma.applyBatchItem.updateMany({
        // a job never claimed has no attempt_id field at all, and `attempt_id: null` never matches a missing field on Mongo
        where: {
          id: item.id,
          state: st as any,
          ...(item.attempt_id ? { attempt_id: item.attempt_id } : {}),
        },
        data: { state: 'CANCELLED', lease_expires_at: null },
      });
      if (r.count !== 1) throw new ConflictException('Item changed; try again');
      if (st !== 'PENDING') await this.releaseLock(item);
      await this.dropSession(item.id); // CANCELLED here skips transition(): its saved v3 conversation goes too
      this.changed(jobSeekerId, item.id, 'CANCELLED');
      return { released: true };
    }
    throw new ConflictException(
      st === 'AWAITING_SUBMIT' || st === 'VERIFY'
        ? 'This may already be submitted: settle it in the extension'
        : `Item is ${st}`,
    );
  }

  /** Drop every job still waiting (nothing was opened or sent for them). Started jobs are untouched. */
  async clearPending(jobSeekerId: string) {
    const r = await this.prisma.applyBatchItem.updateMany({
      where: { job_seeker_id: jobSeekerId, state: 'PENDING' },
      data: { state: 'CANCELLED', lease_expires_at: null },
    });
    if (r.count) this.changed(jobSeekerId, null, 'CANCELLED');
    return { cleared: r.count };
  }

  // ---- recovery ---------------------------------------------------------

  /** A browser that was closed never calls again, and the seeker has to hear that an application may have gone out. */
  async recoverAll() {
    const stuck = await this.prisma.applyBatchItem.findMany({
      where: {
        state: { in: [...PRE_ARMED, 'AWAITING_SUBMIT'] },
        lease_expires_at: { lt: new Date(Date.now() - RECOVER_GRACE_MS) },
      },
      select: { job_seeker_id: true },
      distinct: ['job_seeker_id'],
      take: 200,
    });
    for (const s of stuck) await this.recover(s.job_seeker_id);
  }

  /**
   * Sweep (on list/claim/transition, and every minute through recoverAll):
   *  - lease lost BEFORE the page was armed: nothing could be sent -> release
   *    the item and the duplicate lock;
   *  - lease lost AFTER arming: the outcome is unknown -> VERIFY, lock kept.
   * Never resubmits anything.
   */
  async recover(jobSeekerId: string) {
    // A job held by a browser that was unlinked (or whose link expired) can never be finished by it:
    // treat it like a lost lease, so the browser linked now can take it over instead of fighting it.
    const devices: {
      id: string;
      revoked_at: Date | null;
      expires_at: Date;
      idle_expires_at: Date;
    }[] =
      (await this.prisma.extensionDevice?.findMany({
        where: { job_seeker_id: jobSeekerId },
        select: {
          id: true,
          revoked_at: true,
          expires_at: true,
          idle_expires_at: true,
        },
      })) ?? [];
    const deadIds = devices
      .filter(
        (d) =>
          d.revoked_at || d.expires_at < now() || d.idle_expires_at < now(),
      )
      .map((d) => d.id);
    const expired = await this.prisma.applyBatchItem.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        state: { in: [...PRE_ARMED, 'AWAITING_SUBMIT'] },
        OR: [
          { lease_expires_at: { lt: now() } },
          ...(deadIds.length ? [{ device_id: { in: deadIds } }] : []),
        ],
      },
    });
    for (const item of expired) {
      const st = item.state;
      if (st === 'AWAITING_SUBMIT') {
        const prevDetail = (item.detail ?? {}) as Detail;
        const detail: Detail = {
          ...prevDetail,
          verify_reason: 'lease_expired_after_ready',
          history: withHistory(prevDetail, {
            at: now().toISOString(),
            from: st,
            to: 'VERIFY',
            reason: 'lease_expired_after_ready',
          }),
        };
        const r = await this.prisma.applyBatchItem.updateMany({
          where: {
            id: item.id,
            state: 'AWAITING_SUBMIT',
            device_id: item.device_id,
          },
          data: { state: 'VERIFY', lease_expires_at: null, detail },
        });
        // The seeker has to hear about it even though nobody called us.
        if (r.count === 1) await this.mirror({ ...item, detail }, 'VERIFY');
        continue;
      }
      const r = await this.prisma.applyBatchItem.updateMany({
        where: {
          id: item.id,
          state: st as any,
          device_id: item.device_id,
          attempt_id: item.attempt_id,
        },
        data: {
          state: 'PENDING',
          attempt_id: null,
          device_id: null,
          seq: 0,
          lease_expires_at: null,
        },
      });
      if (r.count === 1) {
        await this.releaseLock(item);
        this.changed(jobSeekerId, item.id, 'PENDING');
      }
    }
  }

  /**
   * Tell the seeker an application needs them (once per attempt). The
   * conditional update is the dedupe: retries, replays and reconciliation all
   * come through here again but only the first one flips verify_attempt.
   */
  private async markVerify(item: {
    job_seeker_id: string;
    job_id: string;
    attempt_id?: string | null;
  }) {
    if (!item.attempt_id) return;
    const r = await this.prisma.jobApplication.updateMany({
      where: {
        job_seeker_id: item.job_seeker_id,
        job_id: item.job_id,
        engine: 'EXTENSION',
        status: 'EXTENSION_ACTIVE',
        // never told (missing or null) or another attempt. On Mongo `null`/`not` do not match a MISSING field
        OR: [
          { verify_attempt: { isSet: false } },
          { verify_attempt: null },
          { verify_attempt: { not: item.attempt_id } },
        ],
      },
      data: {
        verify_attempt: item.attempt_id,
        needs_input: {
          reason: 'verify_submission',
          questions: [],
          message:
            'Plato cannot tell whether this was sent. Check the site or your email before applying again.',
        },
      },
    });
    if (r.count !== 1) return; // already told for this attempt
    const app = await this.prisma.jobApplication.findUnique({
      where: {
        job_seeker_id_job_id: {
          job_seeker_id: item.job_seeker_id,
          job_id: item.job_id,
        },
      },
      include: { job: { select: { title: true, company: true } } },
    });
    if (app)
      this.notifications.publish(
        item.job_seeker_id,
        applicationNotification(app),
      );
  }

  // ---- application row (the duplicate lock) -------------------------------

  private async releaseLock(item: {
    job_seeker_id: string;
    job_id: string;
    detail: unknown;
  }) {
    const lock = det(item.detail).lock as
      | {
          created: boolean;
          prior_status: string | null;
          prior_engine: string | null;
        }
      | undefined;
    const where = {
      job_seeker_id: item.job_seeker_id,
      job_id: item.job_id,
      engine: 'EXTENSION' as const,
      status: 'EXTENSION_ACTIVE' as const,
    };
    if (!lock || lock.created) {
      await this.prisma.jobApplication.deleteMany({ where });
      return;
    }
    await this.prisma.jobApplication.updateMany({
      where,
      data: {
        status: (lock.prior_status ?? 'FAILED') as any,
        engine: (lock.prior_engine ?? null) as any,
      },
    });
  }

  // Reflect a settled item on its application row. Idempotent.
  // `from`: the item's state before this transition (a replay passes `to`: no second bell).
  private async mirror(
    item: { job_seeker_id: string; job_id: string; detail: unknown },
    to: ItemState,
    from?: ItemState,
  ) {
    const last = (det(item.detail).last ?? {}) as Detail;
    const where = {
      job_seeker_id: item.job_seeker_id,
      job_id: item.job_id,
      engine: 'EXTENSION' as const,
      status: 'EXTENSION_ACTIVE' as const,
    };
    if (to === 'SUBMITTED_CONFIRMED' || to === 'SUBMITTED_ATTESTED') {
      // Merge into what the application already holds. A screenshotKey without
      // proofCapturedAt is an older attempt's (worker failure shot), not proof
      // of this submit: dropped, the extension uploads its own right after.
      const prior = (
        await this.prisma.jobApplication.findFirst({
          where,
          select: { evidence: true },
        })
      )?.evidence as Detail | null | undefined;
      const { screenshotKey, ...kept } = prior ?? {};
      delete kept.review; // an earlier attempt's list never shows against this one; this item's own goes back below
      await this.prisma.jobApplication.updateMany({
        where,
        data: {
          status: 'SUBMITTED',
          notified_at: new Date(),
          submitted_at: new Date(),
          needs_input: null,
          // Machine evidence and the person's word stay distinguishable.
          evidence: {
            ...kept,
            ...(screenshotKey && kept.proofCapturedAt && { screenshotKey }),
            source: 'extension',
            confirmed_by:
              to === 'SUBMITTED_CONFIRMED' ? 'page_marker' : 'user_attestation',
            marker: last.marker ?? null,
            at: new Date().toISOString(),
            // what was typed into the form, with its checked sources, and who let it go
            ...(det(item.detail).review && { review: det(item.detail).review }),
          },
        },
      });
    } else if (to === 'FAILED')
      await this.prisma.jobApplication.updateMany({
        where,
        data: {
          status: 'FAILED',
          notified_at: new Date(),
          failure_kind: String(last.failure_kind ?? 'site_error'),
          error: last.message ? String(last.message) : null,
          needs_input: null,
          verify_attempt: null,
        },
      });
    else if (to === 'SKIPPED')
      await this.prisma.jobApplication.updateMany({
        where,
        data: {
          status: 'SKIPPED',
          error: last.message ? String(last.message) : null,
          needs_input: null,
          verify_attempt: null,
        },
      });
    else if (to === 'VERIFY') await this.markVerify(item);
    else if (to === 'CANCELLED') await this.releaseLock(item);
    await this.announce(item, to, last, from);
  }

  // Tell the open web app right away: the Applications pages update live (same stream as
  // the server worker), and a sent or failed application rings the bell. VERIFY already
  // notified in markVerify. Best effort: a missed event only means the page catches up on refetch.
  private async announce(
    item: { job_seeker_id: string; job_id: string; id?: string },
    to: ItemState,
    last: Detail,
    from?: ItemState,
  ) {
    const app = await this.prisma.jobApplication
      .findUnique({
        where: {
          job_seeker_id_job_id: {
            job_seeker_id: item.job_seeker_id,
            job_id: item.job_id,
          },
        },
        include: { job: { select: { title: true, company: true } } },
      })
      .catch(() => null);
    // No application row (a cancelled job whose lock row was just removed, or one never claimed): still say so.
    if (!app) return this.changed(item.job_seeker_id, item.id ?? null, to);
    const step: ApplyStep =
      to === 'SUBMITTED_CONFIRMED' || to === 'SUBMITTED_ATTESTED'
        ? 'submitted'
        : to === 'FAILED'
          ? 'failed'
          : to === 'SKIPPED' || to === 'CANCELLED'
            ? 'skipped'
            : to === 'VERIFY'
              ? 'human_check'
              : 'filling';
    const live = app.status === 'EXTENSION_ACTIVE' && step === 'filling';
    this.events.publish(item.job_seeker_id, {
      applicationId: app.id,
      jobId: app.job_id,
      // IN_PROGRESS keeps the row in place; anything else makes the page refetch.
      status: live ? 'IN_PROGRESS' : app.status,
      step,
      message: last.message
        ? String(last.message)
        : `Extension: ${to.toLowerCase().replace(/_/g, ' ')}`,
      attempt: 0,
      at: new Date().toISOString(),
    });
    // No bell for a replay, for VERIFY (markVerify told them), or when the seeker settles a
    // VERIFY themselves ("it was sent" / "it was not"): they just answered it.
    if (
      from !== to &&
      from !== 'VERIFY' &&
      step !== 'human_check' &&
      NOTIFY_APPLICATION_STATUSES.includes(app.status)
    )
      this.notifications.publish(
        item.job_seeker_id,
        applicationNotification(app),
      );
  }
}

const dto = (i: any) => ({
  id: i.id,
  batch_id: i.batch_id,
  job_id: i.job_id,
  provider: i.provider,
  state: i.state,
  attempt_id: i.attempt_id,
  seq: i.seq,
  lease_expires_at: i.lease_expires_at,
  detail: i.detail?.last ?? null,
  resume_choice: i.resume_choice ?? i.detail?.resume_choice ?? null, // which resume this application uploads (asked once; older rows kept it in detail)
  verify_reason:
    i.detail?.verify_reason ??
    (i.state === 'VERIFY' ? (i.detail?.last?.reason ?? null) : null),
});
