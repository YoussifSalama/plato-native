import { titleHas, titleWhere } from './match-text';

it("a searched title's group holds the jobs that title found, not the rest", () => {
  // The search drops the role word, so "Frontend Engineer" also found "Front-end Developer".
  expect(titleHas('Frontend Engineer', 'Senior Frontend Developer')).toBe(true);
  expect(titleHas('Front End Developer', 'Front-end Engineer (React)')).toBe(
    true,
  );
  expect(titleHas('Data Scientist', 'Senior Data Scientist')).toBe(true);
  // Unrelated jobs that came with the search stay out (owner, 30 Nov).
  expect(titleHas('Software Engineer', 'Senior Solutions Architect')).toBe(
    false,
  );
  expect(titleHas('Data Scientist', 'Data Engineer')).toBe(false);
  // The database filter asks for the same words.
  expect(titleWhere('Data Scientist')).toEqual([
    { title: { contains: 'data', mode: 'insensitive' } },
    { title: { contains: 'scientist', mode: 'insensitive' } },
  ]);
  expect(titleWhere(undefined)).toEqual([]);
});

it('titleHas: short words (HR, IT) only as whole words, like the search', () => {
  expect(titleHas('HR Specialist', 'Chrome Specialist')).toBe(false);
  expect(titleHas('HR Specialist', 'Senior HR/Admin Specialist')).toBe(true);
  expect(titleHas('IT Support', 'Italian Support Agent')).toBe(false);
  expect(titleHas('UI/UX Designer', 'UX/UI Designer')).toBe(true);
});
