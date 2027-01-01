import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { createHash } from 'crypto';
import { Pool } from 'pg';
import { PrismaService } from '../prisma/prisma.service';
import { occupationNames } from '../occupation/occupations';
import { EMBED_DIMS, embed, toPgVector } from './embeddings';
import { job, jobFailed } from '../health/jobs';

/** What a job is embedded from: what it is, who hires, and the start of the posting. */
export function jobText(j: {
  title: string;
  company: string;
  description?: string | null;
}) {
  const body = (j.description ?? '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 1500);
  return `${j.title} at ${j.company}. ${body}`;
}

const hash = (t: string) => createHash('sha1').update(t).digest('hex');

/** One entry of the seeker's question bank, as the vectors keep it. */
export interface BankEntry {
  key: string;
  question: string;
  value: string;
  job?: string;
}
/** What a bank entry is embedded from: the question and its answer together, so either finds it. */
export const bankText = (e: Pick<BankEntry, 'question' | 'value'>) =>
  `Question: ${e.question.trim()}\nAnswer: ${e.value.trim()}`;

// A cosine below this is "a different job": the seeker's search never shortlists it.
// text-embedding-3-small puts unrelated roles around 0.15–0.25 and related ones above 0.35.
export const minSimilarity = () => Number(process.env.SEMANTIC_MIN_SIM ?? 0.25);

/**
 * Meaning-based search over jobs and a seeker's saved answers (embeddings in Postgres
 * with pgvector). Off when VECTOR_DB_URL is unset: every caller then keeps its old,
 * keyword-only behaviour, so nothing depends on this being up.
 * ponytail: pgvector with an HNSW index; move the job vectors to Qdrant when the index
 * outgrows one Postgres (millions of jobs).
 */
@Injectable()
export class SemanticService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(SemanticService.name);
  private pool: Pool | null = null;
  private ready = false;
  private timers: NodeJS.Timeout[] = [];
  // Seeker and query texts embedded recently (same text, same vector): saves a call per ranking.
  private readonly textCache = new Map<string, number[]>();

  constructor(private readonly prisma: PrismaService) {}

  get enabled() {
    return this.ready;
  }

  /** One trivial query, for the admin panel's System health page. */
  async ping() {
    await this.pool!.query('SELECT 1');
  }

  async onModuleInit() {
    const url = process.env.VECTOR_DB_URL;
    if (!url) {
      this.logger.log(
        'VECTOR_DB_URL not set: semantic search off (keyword matching only)',
      );
      return;
    }
    this.pool = new Pool({ connectionString: url, max: 5 });
    try {
      await this.pool.query(`
        CREATE EXTENSION IF NOT EXISTS vector;
        CREATE TABLE IF NOT EXISTS job_vectors (
          job_id     text PRIMARY KEY,
          text_hash  text NOT NULL,
          embedding  vector(${EMBED_DIMS}) NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now()
        );
        CREATE INDEX IF NOT EXISTS job_vectors_hnsw ON job_vectors USING hnsw (embedding vector_cosine_ops);
        CREATE TABLE IF NOT EXISTS answer_vectors (
          seeker_id  text NOT NULL,
          key        text NOT NULL,
          question   text NOT NULL,
          value      text NOT NULL,
          embedding  vector(${EMBED_DIMS}) NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (seeker_id, key)
        );
        CREATE INDEX IF NOT EXISTS answer_vectors_hnsw ON answer_vectors USING hnsw (embedding vector_cosine_ops);
        CREATE TABLE IF NOT EXISTS bank_vectors (
          seeker_id  text NOT NULL,
          key        text NOT NULL,
          text_hash  text NOT NULL,
          question   text NOT NULL,
          value      text NOT NULL,
          job        text NOT NULL DEFAULT '',
          embedding  vector(${EMBED_DIMS}) NOT NULL,
          updated_at timestamptz NOT NULL DEFAULT now(),
          PRIMARY KEY (seeker_id, key)
        );
        CREATE INDEX IF NOT EXISTS bank_vectors_seeker ON bank_vectors (seeker_id);
        CREATE TABLE IF NOT EXISTS occupation_names (
          name      text NOT NULL,
          code      text NOT NULL,
          embedding vector(${EMBED_DIMS}) NOT NULL,
          PRIMARY KEY (name, code)
        );
      `);
      this.ready = true;
      this.logger.log('semantic search on (pgvector)');
    } catch (e) {
      this.logger.error(`semantic search off: ${(e as Error).message}`);
      await this.pool.end().catch(() => undefined);
      this.pool = null;
      return;
    }
    if (process.env.SEMANTIC_BACKFILL === 'off') return;
    // Jobs found before this existed, and any a run could not embed: a batch soon after boot, then every 10 minutes.
    const run = job('embeddings', 10 * 60_000, () => this.backfill());
    const first = setTimeout(run, 30_000);
    const loop = setInterval(run, 10 * 60_000);
    first.unref();
    loop.unref();
    this.timers.push(first, loop);
  }

  async onModuleDestroy() {
    this.timers.forEach(clearTimeout);
    await this.pool?.end().catch(() => undefined);
  }

  /** One text's vector, cached in memory by its content. */
  async vectorOf(text: string): Promise<number[] | null> {
    if (!this.ready) return null;
    const k = hash(text);
    const hit = this.textCache.get(k);
    if (hit) return hit;
    const [v] = await embed([text], 'semantic.query');
    if (this.textCache.size > 2000) this.textCache.clear();
    this.textCache.set(k, v);
    return v;
  }

  /** Embeds the jobs that have no vector yet (or whose text changed). Never throws. */
  async ensureJobs(
    jobs: {
      id: string;
      title: string;
      company: string;
      description?: string | null;
    }[],
  ) {
    if (!this.ready || !jobs.length) return 0;
    try {
      const texts = new Map(jobs.map((j) => [j.id, jobText(j)]));
      const { rows } = await this.pool!.query<{
        job_id: string;
        text_hash: string;
      }>('SELECT job_id, text_hash FROM job_vectors WHERE job_id = ANY($1)', [
        [...texts.keys()],
      ]);
      const have = new Map(rows.map((r) => [r.job_id, r.text_hash]));
      const todo = [...texts].filter(([id, t]) => have.get(id) !== hash(t));
      for (let i = 0; i < todo.length; i += 96) {
        const part = todo.slice(i, i + 96);
        const vectors = await embed(
          part.map(([, t]) => t),
          'semantic.jobs',
        );
        await this.pool!.query(
          `INSERT INTO job_vectors (job_id, text_hash, embedding)
           SELECT * FROM unnest($1::text[], $2::text[], $3::vector[])
           ON CONFLICT (job_id) DO UPDATE SET text_hash = EXCLUDED.text_hash, embedding = EXCLUDED.embedding, updated_at = now()`,
          [
            part.map(([id]) => id),
            part.map(([, t]) => hash(t)),
            vectors.map(toPgVector),
          ],
        );
      }
      return todo.length;
    } catch (e) {
      jobFailed(e);
      this.logger.warn(`jobs not embedded: ${(e as Error).message}`);
      return 0;
    }
  }

  /** Cosine similarity (−1…1) of each job to a text; jobs with no vector are left out. Never throws. */
  async similarity(
    text: string,
    jobIds: string[],
  ): Promise<Map<string, number>> {
    const out = new Map<string, number>();
    if (!this.ready || !jobIds.length) return out;
    try {
      const v = await this.vectorOf(text);
      if (!v) return out;
      const { rows } = await this.pool!.query<{ job_id: string; sim: number }>(
        'SELECT job_id, 1 - (embedding <=> $1::vector) AS sim FROM job_vectors WHERE job_id = ANY($2)',
        [toPgVector(v), jobIds],
      );
      for (const r of rows) out.set(r.job_id, Number(r.sim));
    } catch (e) {
      this.logger.warn(`similarity failed: ${(e as Error).message}`);
    }
    return out;
  }

  /** Every pair of these jobs at or above `min` cosine (a small group: one company's jobs in one run). Never throws. */
  async pairs(jobIds: string[], min: number) {
    if (!this.ready || jobIds.length < 2)
      return [] as { a: string; b: string }[];
    try {
      const { rows } = await this.pool!.query<{ a: string; b: string }>(
        `SELECT x.job_id AS a, y.job_id AS b FROM job_vectors x
         JOIN job_vectors y ON x.job_id < y.job_id
         WHERE x.job_id = ANY($1) AND y.job_id = ANY($1)
           AND 1 - (x.embedding <=> y.embedding) >= $2`,
        [jobIds, min],
      );
      return rows;
    } catch (e) {
      this.logger.warn(`pairs failed: ${(e as Error).message}`);
      return [];
    }
  }

  /** The jobs closest in meaning to a text, best first, above `min`. Never throws. */
  async nearestJobs(text: string, limit: number, min = minSimilarity()) {
    if (!this.ready) return [] as { id: string; sim: number }[];
    try {
      const v = await this.vectorOf(text);
      if (!v) return [];
      const { rows } = await this.pool!.query<{ job_id: string; sim: number }>(
        `SELECT job_id, 1 - (embedding <=> $1::vector) AS sim FROM job_vectors
         ORDER BY embedding <=> $1::vector LIMIT $2`,
        [toPgVector(v), limit],
      );
      return rows
        .map((r) => ({ id: r.job_id, sim: Number(r.sim) }))
        .filter((r) => r.sim >= min);
    } catch (e) {
      this.logger.warn(`nearest jobs failed: ${(e as Error).message}`);
      return [];
    }
  }

  private namesReady: Promise<void> | null = null;

  /** Embeds the occupation names that have no vector yet: all of them once, nothing after that. */
  private ensureOccupationNames() {
    const work = async () => {
      const { rows } = await this.pool!.query<{ name: string; code: string }>(
        'SELECT name, code FROM occupation_names',
      );
      const have = new Set(rows.map((r) => `${r.code}|${r.name}`));
      const todo = occupationNames().filter(
        (n) => !have.has(`${n.code}|${n.name}`),
      );
      for (let i = 0; i < todo.length; i += 96) {
        const part = todo.slice(i, i + 96);
        const vectors = await embed(
          part.map((n) => n.name),
          'semantic.occupations',
        );
        await this.pool!.query(
          `INSERT INTO occupation_names (name, code, embedding)
           SELECT * FROM unnest($1::text[], $2::text[], $3::vector[]) ON CONFLICT DO NOTHING`,
          [
            part.map((n) => n.name),
            part.map((n) => n.code),
            vectors.map(toPgVector),
          ],
        );
      }
    };
    this.namesReady ??= work().catch((e: Error) => {
      this.namesReady = null; // tried again on the next call
      throw e;
    });
    return this.namesReady;
  }

  /**
   * For each job name, the codes of the `k` occupations closest in meaning, best first, then the closest 4 of the
   * group given with it. Throws when it cannot tell.
   */
  async nearestOccupations(
    jobs: { name: string; group: string }[],
    k: number,
  ): Promise<string[][]> {
    if (!this.ready) throw new Error('the vector store is off');
    await this.ensureOccupationNames();
    const vectors = await embed(
      jobs.map((j) => j.name),
      'semantic.occupations',
    );
    // Every name is compared (36 thousand, no index): exact, and fast enough for a title read once.
    return Promise.all(
      vectors.map(async (v, i) => {
        const { rows } = await this.pool!.query<{ code: string }>(
          `WITH d AS (SELECT code, min(embedding <=> $1::vector) AS far FROM occupation_names GROUP BY code)
           (SELECT code FROM d ORDER BY far LIMIT $2)
           UNION ALL (SELECT code FROM d WHERE left(code, 4) = $3 ORDER BY far LIMIT 4)`,
          [toPgVector(v), k, jobs[i].group],
        );
        return [...new Set(rows.map((r) => r.code))];
      }),
    );
  }

  /** Keeps a seeker's answered questions as vectors, so a form's new wording finds the old answer. */
  async rememberAnswers(
    seekerId: string,
    answers: { question: string; value: string }[],
  ) {
    const clean = answers.filter((a) => a.question.trim() && a.value.trim());
    if (!this.ready || !clean.length) return;
    try {
      const vectors = await embed(
        clean.map((a) => a.question),
        'semantic.answers',
      );
      await this.pool!.query(
        `INSERT INTO answer_vectors (seeker_id, key, question, value, embedding)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::vector[])
         ON CONFLICT (seeker_id, key) DO UPDATE SET question = EXCLUDED.question, value = EXCLUDED.value, embedding = EXCLUDED.embedding, updated_at = now()`,
        [
          seekerId,
          clean.map((a) => hash(a.question.trim().toLowerCase())),
          clean.map((a) => a.question.trim().slice(0, 300)),
          clean.map((a) => a.value.trim().slice(0, 1000)),
          vectors.map(toPgVector),
        ],
      );
    } catch (e) {
      this.logger.warn(`answers not embedded: ${(e as Error).message}`);
    }
  }

  /** The seeker's past answers closest to a question, best first. Never throws. */
  async similarAnswers(seekerId: string, question: string, k = 3, min = 0.5) {
    if (!this.ready)
      return [] as { question: string; value: string; sim: number }[];
    try {
      const v = await this.vectorOf(question);
      if (!v) return [];
      const { rows } = await this.pool!.query<{
        question: string;
        value: string;
        sim: number;
      }>(
        `SELECT question, value, 1 - (embedding <=> $2::vector) AS sim FROM answer_vectors
         WHERE seeker_id = $1 ORDER BY embedding <=> $2::vector LIMIT $3`,
        [seekerId, toPgVector(v), k],
      );
      return rows
        .map((r) => ({ ...r, sim: Number(r.sim) }))
        .filter((r) => r.sim >= min);
    } catch (e) {
      this.logger.warn(`similar answers failed: ${(e as Error).message}`);
      return [];
    }
  }

  /**
   * The seeker's question bank as vectors (question and answer together), for search_saved_answers. Only entries that
   * are new or changed are embedded (text hash), so calling it with the whole bank costs nothing when nothing changed.
   * Never throws; the embedding call is recorded as usage like every other.
   */
  /** Account delete / reset: the seeker's question-bank vectors go with the bank rows. Throws so the delete stops. */
  async forgetBank(seekerId: string) {
    if (!this.ready) return 0;
    const r = await this.pool!.query(
      'DELETE FROM bank_vectors WHERE seeker_id = $1',
      [seekerId],
    );
    return r.rowCount ?? 0;
  }

  async rememberBank(seekerId: string, entries: BankEntry[]) {
    const clean = entries.filter(
      (e) => e.key && e.question.trim() && e.value.trim(),
    );
    if (!this.ready || !clean.length) return 0;
    try {
      const text = (e: BankEntry) => bankText(e);
      const { rows } = await this.pool!.query<{
        key: string;
        text_hash: string;
      }>(
        'SELECT key, text_hash FROM bank_vectors WHERE seeker_id = $1 AND key = ANY($2)',
        [seekerId, clean.map((e) => e.key)],
      );
      const have = new Map(rows.map((r) => [r.key, r.text_hash]));
      const todo = clean.filter((e) => have.get(e.key) !== hash(text(e)));
      if (!todo.length) return 0;
      const vectors = await embed(todo.map(text), 'semantic.bank');
      await this.pool!.query(
        `INSERT INTO bank_vectors (seeker_id, key, text_hash, question, value, job, embedding)
         SELECT $1, * FROM unnest($2::text[], $3::text[], $4::text[], $5::text[], $6::text[], $7::vector[])
         ON CONFLICT (seeker_id, key) DO UPDATE SET text_hash = EXCLUDED.text_hash, question = EXCLUDED.question, value = EXCLUDED.value,
           job = EXCLUDED.job, embedding = EXCLUDED.embedding, updated_at = now()`,
        [
          seekerId,
          todo.map((e) => e.key),
          todo.map((e) => hash(text(e))),
          todo.map((e) => e.question.trim().slice(0, 300)),
          todo.map((e) => e.value.trim().slice(0, 1000)),
          todo.map((e) => (e.job ?? '').slice(0, 200)),
          vectors.map(toPgVector),
        ],
      );
      return todo.length;
    } catch (e) {
      this.logger.warn(`question bank not embedded: ${(e as Error).message}`);
      return 0;
    }
  }

  /** The bank entries closest in meaning to a form question, best first. Off or failing: [] (the caller searches by words). */
  async searchBank(seekerId: string, question: string, k = 5) {
    if (!this.ready) return null;
    try {
      const v = await this.vectorOf(question);
      if (!v) return null;
      const { rows } = await this.pool!.query<{
        key: string;
        question: string;
        value: string;
        job: string;
        sim: number;
      }>(
        `SELECT key, question, value, job, 1 - (embedding <=> $2::vector) AS sim FROM bank_vectors
         WHERE seeker_id = $1 ORDER BY embedding <=> $2::vector LIMIT $3`,
        [seekerId, toPgVector(v), k],
      );
      return rows.map((r) => ({ ...r, sim: Number(r.sim) }));
    } catch (e) {
      this.logger.warn(`question bank search failed: ${(e as Error).message}`);
      return null;
    }
  }

  // Where the backfill walk is: the last job id it looked at (ascending ids), null = from the start.
  private backfillAfter: string | null = null;

  /**
   * Open jobs (expired_at unset, any age: the job index keeps an open job whatever its age) that have no vector
   * yet, up to SEMANTIC_BACKFILL_BATCH (default 1000) per tick. Walks the open jobs by id, so every one is reached
   * in turn; at the end it starts over, which picks up jobs added meanwhile and any a run could not embed.
   */
  async backfill() {
    if (!this.ready) return 0;
    const batch = Math.max(
      1,
      Number(process.env.SEMANTIC_BACKFILL_BATCH) || 1000,
    );
    const page = 3000;
    let embedded = 0;
    // A few pages per tick at most, so one tick never reads the whole collection.
    for (let i = 0; i < 5 && embedded < batch; i++) {
      const jobs = await this.prisma.job.findMany({
        where: {
          OR: [{ expired_at: null }, { expired_at: { isSet: false } }],
          ...(this.backfillAfter && { id: { gt: this.backfillAfter } }),
        },
        select: { id: true, title: true, company: true, description: true },
        orderBy: { id: 'asc' },
        take: page,
      });
      if (!jobs.length) {
        this.backfillAfter = null;
        break;
      }
      const { rows } = await this.pool!.query<{ job_id: string }>(
        'SELECT job_id FROM job_vectors WHERE job_id = ANY($1)',
        [jobs.map((j) => j.id)],
      );
      const have = new Set(rows.map((r) => r.job_id));
      const missing = jobs.filter((j) => !have.has(j.id));
      const todo = missing.slice(0, batch - embedded);
      embedded += await this.ensureJobs(todo);
      // Resume after the last job handled: the page's end, or the last one embedded when the batch ran out.
      const last =
        todo.length < missing.length ? todo[todo.length - 1] : jobs.at(-1);
      this.backfillAfter = last?.id ?? this.backfillAfter;
      if (jobs.length < page) {
        if (todo.length === missing.length) this.backfillAfter = null;
        break;
      }
    }
    if (embedded) this.logger.log(`backfill: embedded ${embedded} jobs`);
    return embedded;
  }
}
