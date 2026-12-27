import { NotFoundException } from '@nestjs/common';
import { EmailController } from './email.controller';

jest.mock('@nestjs/jwt', () => ({ JwtService: class {}, JwtModule: class {} }));

const mine = 'a'.repeat(24);
const row = {
  id: 'm1',
  kind: 'interview',
  from_name: null,
  from_address: 'hr@acme.test',
  subject: 's',
  body: 'b',
  received_at: new Date(0),
  meeting_url: null,
};
const findMany = jest.fn<Promise<object[]>, [object]>(() =>
  Promise.resolve([row]),
);
const controller = new EmailController(
  {
    jobApplication: {
      findFirst: ({
        where,
      }: {
        where: { id: string; job_seeker_id: string };
      }) =>
        Promise.resolve(
          where.id === mine && where.job_seeker_id === 'me'
            ? { id: mine }
            : null,
        ),
    },
    applicationEmail: { count: () => Promise.resolve(11), findMany },
  } as never,
  { getByUserId: (id: string) => Promise.resolve({ id }) } as never,
  {} as never,
  {} as never,
);
const as = (userId: string) => ({ userId }) as never;

it('pages the emails of my own application only', async () => {
  const r = await controller.emails(as('me'), mine, { page: '3', limit: '5' });
  expect(r).toMatchObject({ total: 11, page: 3, limit: 5 });
  expect(findMany.mock.calls[0][0]).toMatchObject({
    skip: 10,
    take: 5,
    where: { application_id: mine, job_seeker_id: 'me' },
  });
  for (const [who, id] of [
    ['someone', mine],
    ['me', 'b'.repeat(24)],
    ['me', '{"$ne":1}'],
  ])
    await expect(controller.emails(as(who), id, {})).rejects.toThrow(
      NotFoundException,
    );
});
