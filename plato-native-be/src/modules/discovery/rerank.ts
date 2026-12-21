import { Logger } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { recordUsage } from '../usage/usage';

// Re-rank RAG: the search's best few jobs (by keywords + meaning) are read whole by a small
// model against the seeker, which orders them and says why each fits. It only orders and
// explains: it cannot add or drop a job. Plan: docs/rag/01-rerank.md.
const MODEL = 'gpt-4.1-mini';
const TOP = 40;
// 8s timed out on real runs (2026-12-04), leaving a new search's jobs unscored below older ones.
const TIMEOUT_MS = 25_000;
const logger = new Logger('Rerank');

export const rerankOn = () => process.env.RERANK !== 'off';

type Verdict = { id: string; fit: number; reason: string };

const SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['jobs'],
  properties: {
    jobs: {
      type: 'array',
      items: {
        type: 'object',
        additionalProperties: false,
        required: ['id', 'fit', 'reason'],
        properties: {
          id: { type: 'string' },
          fit: { type: 'integer' },
          reason: { type: 'string' },
        },
      },
    },
  },
};

const PROMPT = `You rank jobs for one job seeker. For EVERY job listed, give:
- fit: 0-100, how well the job suits this seeker: the role itself first, then level (years, seniority), then the skills, tools, licences and field the job asks for. The same job under another name or in another language is the same job. A different profession scores under 30 even if words overlap.
- reason: one short sentence (max 120 characters) to the seeker, in second person, naming the concrete match and the main gap if any. No praise, no filler.
Use only the facts given. Return every job id exactly once.`;

/** Orders the run's top shortlisted jobs with a small model and saves fit + reason. Never throws. */
export async function rerankRun(
  prisma: PrismaService,
  jobSeekerId: string,
  runId: string,
  seeker: string,
) {
  const key = process.env.OPENAI_API_KEY;
  if (!rerankOn() || !key) return 0;
  try {
    const top = await prisma.jobSeekerJobMatch.findMany({
      where: {
        job_seeker_id: jobSeekerId,
        discovery_run_ids: { has: runId },
        shortlisted: true,
        hidden: false,
      },
      orderBy: [
        { found_rank: 'asc' },
        { fit_score: 'desc' },
        { match_score: 'desc' },
      ],
      take: TOP,
      select: {
        id: true,
        job: {
          select: {
            title: true,
            company: true,
            location: true,
            description: true,
          },
        },
      },
    });
    if (top.length < 2) return 0;
    // Short ids in the prompt ("j1"…): the model echoes them, never our database ids.
    const jobs = top
      .map((m, i) => {
        const body = (m.job.description ?? '')
          .replace(/<[^>]+>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 600);
        return `[j${i + 1}] ${m.job.title} | ${m.job.company} | ${m.job.location ?? '-'}\n${body}`;
      })
      .join('\n\n');
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${key}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: MODEL,
        temperature: 0,
        messages: [
          { role: 'system', content: PROMPT },
          { role: 'user', content: `SEEKER: ${seeker}\n\nJOBS:\n${jobs}` },
        ],
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'rerank', strict: true, schema: SCHEMA },
        },
      }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok)
      throw new Error(`${res.status} ${(await res.text()).slice(0, 200)}`);
    const body = (await res.json()) as {
      choices: { message: { content: string } }[];
      usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        prompt_tokens_details?: { cached_tokens?: number };
      };
    };
    recordUsage({
      feature: 'discovery.rerank',
      model: MODEL,
      input_tokens: body.usage?.prompt_tokens ?? 0,
      output_tokens: body.usage?.completion_tokens ?? 0,
      cached_input_tokens: body.usage?.prompt_tokens_details?.cached_tokens,
      meta: { jobs: top.length },
    });
    const verdicts = (
      JSON.parse(body.choices[0]?.message.content ?? '{}') as {
        jobs?: Verdict[];
      }
    ).jobs;
    // Only ids we sent count; a job the model skipped keeps today's order (no fit).
    const byShort = new Map(top.map((m, i) => [`j${i + 1}`, m.id]));
    const seen = new Set<string>();
    const writes = (verdicts ?? []).flatMap((v) => {
      const id = byShort.get(v.id.replace(/[[\]]/g, ''));
      if (!id || seen.has(id)) return [];
      seen.add(id);
      return [
        prisma.jobSeekerJobMatch.update({
          where: { id },
          data: {
            ai_fit: Math.max(0, Math.min(100, Math.round(v.fit))),
            ai_reason: v.reason.trim().slice(0, 200) || null,
          },
        }),
      ];
    });
    // An older run's fit on these jobs would sort them above this run's: this run starts clean.
    await prisma.jobSeekerJobMatch.updateMany({
      where: { job_seeker_id: jobSeekerId, discovery_run_ids: { has: runId } },
      data: { ai_fit: null, ai_reason: null },
    });
    await Promise.all(writes);
    logger.log(`run ${runId}: re-ranked ${writes.length} of ${top.length}`);
    return writes.length;
  } catch (e) {
    logger.warn(`run ${runId}: re-rank skipped (${(e as Error).message})`);
    return 0;
  }
}
