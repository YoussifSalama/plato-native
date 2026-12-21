import { Injectable, NotFoundException } from '@nestjs/common';
import {
  companyMark,
  jobCompany,
  normalizeCompany,
} from '../discovery/company';
import { DiscoveryService } from '../discovery/discovery.service';
import { ApplicationsBoardService } from '../apply/applications-board.service';
import { extensionProgress } from '../extension/progress';
import type { Waiting } from '../extension/stage';
import { JobListService } from '../job-list/job-list.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  applicationStats,
  firstName,
  recentActivity,
  recentEvents,
  weeklyGoal,
  WEEK_DAYS,
  type AppRow,
} from './home.rules';

// The fields a row needs for the employer's name and logo (companyMark reads raw for LinkedIn logos).
const JOB_CARD = {
  id: true,
  title: true,
  company: true,
  company_url: true,
  org_logo: true,
  org_domain: true,
  raw: true,
} as const;
type CardJob = {
  id: string;
  title: string;
  company: string;
  company_url: string | null;
  org_logo: string | null;
  org_domain: string | null;
  raw: unknown;
};
const card = (j: CardJob) => {
  const mark = companyMark(j);
  const name = jobCompany(j);
  return {
    id: j.id,
    title: j.title,
    company: normalizeCompany(name).name || name,
    company_logo: mark.logo,
    company_domain: mark.domain,
  };
};
const WORKING = [
  'CLAIMED',
  'PREPARING',
  'FILLING',
  'REVIEW',
  'AWAITING_SUBMIT',
];

// What the card says for each kind of step (stage.ts Waiting).
const REASON: Record<Waiting['kind'], string> = {
  ask: 'questions',
  captcha: 'human_check',
  verify: 'verify_submission',
  review: 'ready',
  site: 'other',
  stop: 'other',
};

/**
 * Home (design board 2a) in one read: greeting, the week's numbers with named periods, the weekly goal, what Plato
 * is applying to now, top matches, the applications funnel and latest events, roles at followed companies, and what
 * waits on the seeker. Everything comes from data the app already keeps: no AI call, no paid source.
 */
@Injectable()
export class HomeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly discovery: DiscoveryService,
    private readonly jobList: JobListService,
    private readonly boards: ApplicationsBoardService,
  ) {}

  private async seeker(userId: string) {
    const s = await this.prisma.jobSeeker.findUnique({
      where: { user_id: userId },
      select: {
        id: true,
        location: true,
        weekly_goal: true,
        user: { select: { full_name: true } },
      },
    });
    if (!s) throw new NotFoundException('Job seeker profile not found');
    return s;
  }

  async overview(userId: string, now = Date.now()) {
    const seeker = await this.seeker(userId);
    const id = seeker.id;
    // Same list the Jobs page opens on: only jobs that take applicants from the seeker's country.
    const country =
      (seeker.location as { country?: string } | null)?.country || undefined;

    const [apps, newMatches, top, following, live, waiting] = await Promise.all(
      [
        this.prisma.jobApplication.findMany({
          where: { job_seeker_id: id },
          select: {
            id: true,
            job_id: true,
            status: true,
            outcome: true,
            outcome_at: true,
            submitted_at: true,
            created_at: true,
            updated_at: true,
            needs_input: true,
          },
        }) as Promise<AppRow[]>,
        // The Jobs badge's "N new" (discovery-stats newThisWeek): the list's own jobs found in the last 7 days.
        this.discovery.newMatchCount(id, now),
        this.discovery.getMatches(id, {
          take: 3,
          filters: { tab: 'discover', sort: 'best', acceptsCountry: country },
        }),
        this.jobList.followedCompanyJobs(id, 3),
        extensionProgress(this.prisma, id),
        // Exactly the Applications page's "Needs you", so the two never disagree.
        this.boards.list(id, 'needs', 0, 3),
      ],
    );

    const stats = applicationStats(apps, now);
    const events = recentEvents(apps, 3);
    const activity = recentActivity(apps, now);
    const current = live.recent.find((r) => WORKING.includes(r.state)) as
      { company: string; title: string } | undefined;
    // Only the rows shown get their job read.
    const shownJobIds = [...new Set(events.map((e) => e.app.job_id))];
    const jobs = shownJobIds.length
      ? await this.prisma.job.findMany({
          where: { id: { in: shownJobIds } },
          select: JOB_CARD,
        })
      : [];
    const jobOf = (jobId: string) => {
      const j = jobs.find((x) => x.id === jobId);
      return j
        ? card(j)
        : {
            id: jobId,
            title: 'Job',
            company: 'A company',
            company_logo: null,
            company_domain: null,
          };
    };
    const goal = weeklyGoal(seeker.weekly_goal);

    return {
      first_name: firstName(seeker.user.full_name),
      stats: {
        // Every number says its period (SPEC D5).
        new_matches: { value: newMatches, days: WEEK_DAYS },
        sent: { value: stats.sentThisWeek, days: WEEK_DAYS },
        interviews: { value: stats.funnel.interview, days: stats.funnel.days },
      },
      goal: { target: goal, done: stats.sentThisWeek, days: WEEK_DAYS },
      activity: {
        since: activity.since,
        sent: activity.sent,
        applying_now: current
          ? { company: current.company, title: current.title }
          : null,
        working: live.counts.working,
        in_line: live.counts.waiting,
      },
      live: {
        linked: live.linked,
        online: live.online,
        working: live.counts.working,
        waiting: live.counts.waiting,
      },
      waiting: {
        total: waiting.total,
        items: waiting.items.map((w) => ({
          application_id: w.application_id,
          reason: REASON[w.need?.kind ?? 'stop'],
          message: w.need?.text ?? null,
          questions: (w.need?.questions ?? []).slice(0, 3).map((q) => q.label),
          question_count: w.need?.questions?.length ?? 0,
          at: w.at,
          job: {
            id: w.job_id,
            title: w.title,
            company: w.company,
            company_logo: w.logo,
            company_domain: w.domain,
          },
        })),
      },
      matches: {
        total: top.total,
        items: top.items.map((m) => ({
          id: m.id,
          job_id: m.job_id,
          match_percent: m.match_percent,
          match_label: m.match_label,
          match_score: m.match_score,
          ai_reason: m.ai_reason ?? null,
          // The absolute fit score's reasons, once the matching work ships them.
          match_reasons:
            (m as { match_reasons?: string[] }).match_reasons ?? null,
          reasons: m.reasons,
          saved: m.saved,
          job: {
            id: m.job.id,
            title: m.job.title,
            company: m.job.company,
            company_logo: m.job.company_logo,
            company_domain: m.job.company_domain,
            location: m.job.location,
            remote_type: m.job.remote_type,
            work_arrangement: m.job.work_arrangement ?? null,
            posted_at: m.job.posted_at,
            eligibility: m.job.eligibility,
          },
        })),
      },
      applications: {
        total: stats.total,
        funnel: stats.funnel,
        recent: events.map((e) => ({
          application_id: e.app.id,
          kind: e.kind,
          at: e.at,
          job: jobOf(e.app.job_id),
        })),
      },
      following: {
        companies: following.companies,
        total: following.total,
        items: following.items.map((j) => ({
          job_id: j.job_id,
          title: j.job.title,
          company: j.job.company,
          company_logo: j.job.company_logo,
          company_domain: j.job.company_domain,
          location: j.job.location,
          remote_type: j.job.remote_type,
          work_arrangement: j.job.work_arrangement ?? null,
          posted_at: j.job.posted_at ?? j.discovered_at,
          // Not ranked by a search of theirs: no % to show.
          match_percent: j.match_score === null ? null : j.match_percent,
        })),
      },
      // The sidebar's counts, by the same rules (Jobs "N new", Applications amber badge).
      badges: { new_matches: newMatches, needs_you: waiting.total },
    };
  }

  async setGoal(userId: string, target: number) {
    const { id } = await this.seeker(userId);
    const saved = await this.prisma.jobSeeker.update({
      where: { id },
      data: { weekly_goal: target },
      select: { weekly_goal: true },
    });
    return { target: weeklyGoal(saved.weekly_goal) };
  }
}
