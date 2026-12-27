jest.mock('@nestjs/config', () => ({ ConfigService: class {} }));
import { AnswersService } from './answers.service';

// An answer to a missing question goes to three places (owner 27 Dec): the form (the caller), the profile field it is
// about, and the question bank with the job it was asked for, embedded for search_saved_answers. Stubs only.
describe('AnswersService.remember', () => {
  function setup() {
    const prisma = {
      jobSeeker: {
        findUniqueOrThrow: jest.fn(() =>
          Promise.resolve({
            apply_answers: { 'old question': 'old' },
            apply_facts: { gender: 'Male' },
          }),
        ),
        update: jest.fn(() => Promise.resolve({})),
      },
      jobSeekerPreference: {
        updateMany: jest.fn(() => Promise.resolve({ count: 1 })),
      },
      applyBatchItem: {
        findFirst: jest.fn(() => Promise.resolve({ id: 'it1', job_id: 'j1' })),
      },
      job: {
        findUnique: jest.fn(() =>
          Promise.resolve({ title: 'Branch Teller', company: 'Raya Holding' }),
        ),
      },
      applyAnswer: { upsert: jest.fn(() => Promise.resolve({})) },
    };
    const semantic = {
      rememberAnswers: jest.fn(() => Promise.resolve()),
      rememberBank: jest.fn(() => Promise.resolve(1)),
    };
    const svc = new AnswersService(
      prisma as never,
      {} as never,
      {} as never,
      semantic as never,
    );
    return { svc, prisma, semantic };
  }
  const P = { jobSeekerId: 's1', deviceId: 'web', scopes: [] } as never;

  it('profile fields, the bank with the job, and the vectors', async () => {
    const { svc, prisma, semantic } = setup();
    await svc.remember(
      P,
      [
        { question: 'What is your current salary?', value: '20000 EGP' },
        { question: 'Date of birth', value: '1998-05-04' },
        { question: 'Notice period', value: '1 month' },
        { question: 'How did you hear about us?', value: 'LinkedIn' },
      ],
      { itemIds: ['it1'] },
    );
    expect(prisma.jobSeeker.update).toHaveBeenCalledWith({
      where: { id: 's1' },
      data: {
        apply_answers: expect.objectContaining({
          'old question': 'old',
          'what is your current salary': '20000 EGP',
          'how did you hear about us': 'LinkedIn',
        }) as object,
        apply_facts: {
          gender: 'Male',
          current_salary: '20000 EGP',
          date_of_birth: '1998-05-04',
        },
        birth_date: new Date('1998-05-04T00:00:00Z'),
      },
    });
    expect(prisma.jobSeekerPreference.updateMany).toHaveBeenCalledWith({
      where: { job_seeker_id: 's1' },
      data: { availability: 'one_month' },
    });
    expect(prisma.applyAnswer.upsert).toHaveBeenCalledTimes(4);
    expect(prisma.applyAnswer.upsert).toHaveBeenCalledWith({
      where: {
        job_seeker_id_key: {
          job_seeker_id: 's1',
          key: 'how did you hear about us',
        },
      },
      create: {
        job_seeker_id: 's1',
        key: 'how did you hear about us',
        question: 'How did you hear about us?',
        value: 'LinkedIn',
        job_title: 'Branch Teller',
        company: 'Raya Holding',
        item_id: 'it1',
      },
      update: {
        question: 'How did you hear about us?',
        value: 'LinkedIn',
        job_title: 'Branch Teller',
        company: 'Raya Holding',
        item_id: 'it1',
      },
    });
    expect(semantic.rememberBank).toHaveBeenCalledWith(
      's1',
      expect.arrayContaining([
        {
          key: 'notice period',
          question: 'Notice period',
          value: '1 month',
          job: 'Branch Teller at Raya Holding',
        },
      ]),
    );
  });

  it('no job known: still banked, nothing written to fields the answer does not fit', async () => {
    const { svc, prisma } = setup();
    await svc.remember(P, [{ question: 'Date of Birth Day', value: '14' }]);
    expect(prisma.applyBatchItem.findFirst).not.toHaveBeenCalled();
    expect(prisma.jobSeeker.update).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.not.objectContaining({
          birth_date: expect.anything() as unknown,
        }) as object,
      }),
    );
    expect(prisma.jobSeekerPreference.updateMany).not.toHaveBeenCalled();
    expect(prisma.applyAnswer.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        create: expect.objectContaining({
          key: 'date of birth day',
          value: '14',
          job_title: null,
        }) as object,
      }),
    );
  });
});
