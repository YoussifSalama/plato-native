import { tradeSkills } from './trade-skills';

const jobs = (n: number, skills: string[], inTrade: boolean, tag: string) =>
  Array.from({ length: n }, (_, i) => ({ id: `${tag}${i}`, skills, inTrade }));

describe('tradeSkills: a job found by a skill', () => {
  // 100 accounting jobs in an index of 1000.
  const size = { all: 1000, inTrade: 100 };
  const index = [
    ...jobs(30, ['Payroll', 'Communication'], true, 'acc'),
    ...jobs(4, ['payroll'], false, 'hr'),
    ...jobs(270, ['communication'], false, 'any'),
  ];

  it('a skill of the trade brings a job of another name, with the skill as the seeker wrote it', () => {
    const found = tradeSkills(['Payroll', 'Communication'], index, size);
    expect([...found]).toEqual([
      ['hr0', ['Payroll']],
      ['hr1', ['Payroll']],
      ['hr2', ['Payroll']],
      ['hr3', ['Payroll']],
    ]);
  });

  it('a skill every job asks for never does', () => {
    expect(tradeSkills(['Communication'], index, size).size).toBe(0);
  });

  it('a skill the trade hardly asks for never does', () => {
    const odd = [
      ...jobs(2, ['Origami'], true, 'a'),
      ...jobs(5, ['Origami'], false, 'b'),
    ];
    expect(tradeSkills(['Origami'], odd, size).size).toBe(0);
  });
});
