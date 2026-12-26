// Read-only picture of what the browser extension is doing for a seeker, from the state it already
// records on the server. Used by the web app's progress sidebar and by the Plato AI assistant.
import { companyMark, jobCompany } from '../discovery/company';
import { plainNeed, stopOf } from './need-text';
import { quiet, stageOf, waitingOf } from './stage';
const GROUPS = {
  waiting: ['PENDING'],
  working: ['CLAIMED', 'PREPARING', 'FILLING', 'REVIEW', 'AWAITING_SUBMIT'],
  needsYou: ['NEEDS_USER', 'VERIFY'],
  submitted: ['SUBMITTED_CONFIRMED', 'SUBMITTED_ATTESTED'],
  failed: ['FAILED'],
  skipped: ['SKIPPED'],
} as const;
const ONLINE_MS = 90_000;
// the seeker's words for what a job waits for (need-text.ts), as on the Applications page
const plain = (i: { state: string; waiting?: unknown; detail?: unknown }) => {
  const w = waitingOf(i);
  return w ? plainNeed(w, stopOf(i.detail, w)).text : null;
};

export async function extensionProgress(
  prisma: any,
  jobSeekerId: string,
  since?: Date,
) {
  const items: any[] = await prisma.applyBatchItem.findMany({
    where: { job_seeker_id: jobSeekerId, state: { not: 'CANCELLED' } },
    orderBy: { updated_at: 'desc' },
    take: 200,
  });
  const devices: any[] = await prisma.extensionDevice.findMany({
    where: { job_seeker_id: jobSeekerId, revoked_at: null },
    select: { last_used_at: true },
  });
  const last = Math.max(
    0,
    ...devices.map((d) => d.last_used_at?.getTime() ?? 0),
  );
  const online = Date.now() - last < ONLINE_MS;
  // nothing is asked mid-batch: a job waiting for the seeker reads as working until the batch looped (stage.ts quiet)
  const stage = (i: any) => quiet(stageOf(i), i, online);
  // A run that asks something keeps its state (stage.ts): counted as needing the seeker, not as working.
  const groupOf = (i: any) => {
    const st = stage(i).stage;
    if (st === 'needs') return 'needsYou';
    if (st === 'working' && i.state === 'NEEDS_USER') return 'working'; // asked mid-batch: still in progress
    return Object.entries(GROUPS).find(([, states]) =>
      (states as readonly string[]).includes(i.state),
    )?.[0];
  };
  const counts = Object.fromEntries(
    Object.keys(GROUPS).map((k) => [
      k,
      items.filter((i) => groupOf(i) === k).length,
    ]),
  ) as Record<keyof typeof GROUPS, number>;
  const recent = items.slice(0, 20);
  const jobs: any[] = recent.length
    ? await prisma.job.findMany({
        where: { id: { in: recent.map((i) => i.job_id) } },
        select: {
          id: true,
          title: true,
          company: true,
          org_domain: true,
          org_logo: true,
          company_url: true,
          raw: true,
        },
      })
    : [];
  // ApplyBatchItem.application_id is not written by the batch flow; an application is unique per (seeker, job),
  // so the card's link comes from that pair.
  const apps: any[] = recent.length
    ? await prisma.jobApplication.findMany({
        where: {
          job_seeker_id: jobSeekerId,
          job_id: { in: recent.map((i) => i.job_id) },
        },
        select: { id: true, job_id: true },
      })
    : [];
  // "Done today" on the activity panel: only when the caller says when today began.
  const mine = { job_seeker_id: jobSeekerId };
  const today = since
    ? await Promise.all([
        prisma.jobApplication.count({
          where: { ...mine, status: 'SUBMITTED', submitted_at: { gte: since } },
        }),
        prisma.careerResume.count({
          where: { ...mine, job_id: { not: null }, created_at: { gte: since } },
        }),
        prisma.jobSeekerJobMatch.count({
          where: { ...mine, discovered_at: { gte: since } },
        }),
      ]).then(([sent, tailored, found]: number[]) => ({
        sent,
        tailored,
        found,
      }))
    : undefined;
  return {
    // "online" = a linked browser talked to the server in the last 90 s (the extension heartbeats while it works)
    online,
    linked: devices.length > 0,
    counts,
    active: counts.working + counts.needsYou,
    ...(today && { today }),
    recent: recent.map((i) => {
      const j = jobs.find((x) => x.id === i.job_id);
      const d = (i.detail?.last ?? {}) as { message?: string; reason?: string };
      return {
        id: i.id,
        application_id:
          (i.application_id as string | null) ??
          apps.find((a) => a.job_id === i.job_id)?.id ??
          null,
        title: j?.title ?? 'Job',
        company: j ? jobCompany(j) : '',
        logo: j ? companyMark(j).logo : null,
        domain: j ? companyMark(j).domain : null,
        stage: stage(i).stage,
        step: stage(i).step,
        resume_choice: (i.resume_choice as string | null) ?? null,
        state: i.state as string,
        note:
          (stage(i).stage === 'needs' ? plain(i) : null) ??
          d.message ??
          d.reason ??
          (i.state === 'VERIFY' ? i.detail?.verify_reason : null) ??
          null,
        updated_at: i.updated_at,
      };
    }),
  };
}
