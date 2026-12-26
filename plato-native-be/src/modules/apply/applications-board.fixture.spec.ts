/* eslint-disable @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-call, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-argument -- a fake prisma */
import { existsSync, readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import { ApplicationsBoardService } from './applications-board.service';
import { fakePrisma, model } from '../extension/testing/fake-prisma';

// The board the Applications page and the extension panel both draw (owner, 26 Dec: the same jobs, counts and words on
// both). This spec builds one seeker's applications, reads the board as the panel does (GET /extension/v1/applications
// = board(..., each)), and holds it equal to the shared fixture the extension's panel spec renders
// (plato-extension/test/fixtures/board.json). UPDATE_BOARD_FIXTURE=1 writes it again after a deliberate change.
const FIXTURE = join(
  __dirname,
  '../../../../plato-extension/test/fixtures/board.json',
);
const AT = '2026-12-26T10:00:00.000Z';
const S = 's1';

async function seeded() {
  const prisma: any = { ...fakePrisma(), careerResume: model() };
  const batch = await prisma.applyBatch.create({
    data: { job_seeker_id: S, created_at: new Date('2026-11-01T09:00:00Z') }, // queued long ago: it still shows (and runs)
  });
  const job = (n: number, company: string, title: string) =>
    prisma.job.create({
      data: { title, company, url: `https://jobs.test/${n}` },
    });
  const item = async (
    n: number,
    company: string,
    title: string,
    state: string,
    x: object = {},
  ) => {
    const j = await job(n, company, title);
    return prisma.applyBatchItem.create({
      data: {
        job_seeker_id: S,
        batch_id: batch.id,
        job_id: j.id,
        state,
        updated_at: new Date(AT),
        ...x,
      },
    });
  };
  const app = async (
    n: number,
    company: string,
    title: string,
    status: string,
    x: object = {},
  ) => {
    const j = await job(n, company, title);
    return prisma.jobApplication.create({
      data: {
        job_seeker_id: S,
        job_id: j.id,
        status,
        updated_at: new Date(AT),
        ...x,
      },
    });
  };
  await item(1, 'Altura', 'Frontend Engineer', 'FILLING');
  await item(2, 'Henkel', 'Data Analyst', 'PENDING', {
    resume_choice: 'tailored',
    resume_state: 'ready',
  });
  await item(3, 'MigrationIT', 'Cloud Engineer', 'PENDING');
  await item(4, 'Noon', 'Product Designer', 'NEEDS_USER', {
    waiting: {
      kind: 'stop',
      text: 'Plato’s server had a problem (HTTP 500).',
      looped: true,
      at: AT,
    },
    detail: {
      stops: [
        {
          at: AT,
          reason: 'server-error',
          code: 'PL-FXT234',
          message: 'HTTP 500',
        },
      ],
    },
  });
  await item(5, 'Careem', 'QA Engineer', 'REVIEW', {
    // the model's own words: never shown (need-text.ts)
    waiting: {
      kind: 'ask',
      text: 'You told me twice to leave it empty... SUBMIT_READY',
      looped: true,
      at: AT,
      questions: [
        { id: 'n', label: 'What is your notice period?', type: 'text' },
      ],
    },
  });
  await app(6, 'Talabat', 'Backend Engineer', 'SUBMITTED', {
    submitted_at: new Date(AT),
  });
  await app(7, 'Fawry', 'Support Lead', 'FAILED', {
    failure_kind: 'closed',
    error: 'The posting is closed.',
  });
  await item(8, 'Vodafone', 'Account Manager', 'CANCELLED');
  return new ApplicationsBoardService(prisma);
}

// Dates the fake database stamps with the clock: fixed, so the fixture is stable.
const stable = (b: unknown) =>
  JSON.parse(
    JSON.stringify(b).replace(/"(at|created_at)":"[^"]+"/g, `"$1":"${AT}"`),
  ) as unknown;

it('the panel’s board equals the shared fixture the extension renders', async () => {
  const board = stable(await (await seeded()).board(S, 6, true));
  if (process.env.UPDATE_BOARD_FIXTURE || !existsSync(FIXTURE))
    writeFileSync(FIXTURE, `${JSON.stringify(board, null, 2)}\n`);
  expect(board).toEqual(JSON.parse(readFileSync(FIXTURE, 'utf8')));
});

it('the web’s board (questions asked once on top) has the very same counts and groups but the question jobs', async () => {
  const svc = await seeded();
  const [web, panel] = [await svc.board(S, 6), await svc.board(S, 6, true)];
  expect(web.counts).toEqual(panel.counts);
  for (const g of ['progress', 'sent', 'failed', 'skipped'] as const)
    expect(stable(web[g])).toEqual(stable(panel[g]));
});
